import { createServer } from "node:http";
import { Client, Events, GatewayIntentBits, Partials } from "discord.js";
import { config, type Lang } from "./config.js";
import { commandDefinitions, handleCommand } from "./commands/index.js";
import { Db } from "./db/index.js";
import { log, setLogLevel, errInfo } from "./log.js";
import { GroupIndex } from "./mirror/groups.js";
import { Mirror } from "./mirror/mirror.js";
import { remapForTarget } from "./mirror/render.js";
import { Semaphore } from "./mirror/queue.js";
import { Funnel, InviteTracker } from "./funnel.js";
import { handleWaitlistButton, handleWaitlistSubmit, WAITLIST_BUTTON, WAITLIST_MODAL } from "./waitlist.js";
import { Giveaways } from "./rewards/giveaway.js";
import { PERK_CLAIM, PERK_DONE, PERK_MODAL, WelcomePerk } from "./rewards/perk.js";
import { LanguageRoles } from "./roles.js";
import { parseHosts, VerifyNudge } from "./nudge.js";
import { ImageGate } from "./image-gate.js";
import { WeeklyTip } from "./weekly-tip.js";
import { PartnerLimit } from "./partner.js";
import { handlePickerButton, PICKER_PREFIX } from "./picker.js";
import { providerFromSpec, Translator } from "./translate/index.js";
import { InfographicLocalizer, infographicsEnabled } from "./infographic/index.js";
import { buildProviders } from "./verify/providers/index.js";
import { buildBackendVerifiers } from "./verify/providers/backend.js";
import { VerifyService } from "./verify/service.js";
import { handleAddUidButton, handleAddUidSubmit, handleVerifyButton, handleVerifySubmit, VERIFY_ADD_BUTTON, VERIFY_ADD_MODAL, VERIFY_BUTTON, VERIFY_MODAL } from "./verify/panel.js";
import { checkProviders, HealthWatch } from "./verify/health.js";
import { VipTracker } from "./vip/tracker.js";
import { FlagshipWatch } from "./flagship.js";
import { SignalFeed } from "./signals/feed.js";
import { LiveAnnouncer } from "./live/announce.js";
import { SupportAssistant } from "./support/assistant.js";
import { handleCalendarHttp } from "./calendar/google.js";
import { Butler } from "./support/butler.js";
import { Concierge, CONCIERGE_PREFIX } from "./support/concierge.js";
import { SupportDesk, SUPPORT_PREFIX } from "./support/desk.js";
import { SupportReview } from "./support/review.js";
import { NotifyCenter, NOTIFY_OPEN, NOTIFY_SET } from "./notify.js";
import { anthropicPicker, parseUsers, TelegramBridge } from "./telegram/bridge.js";
import { StoryWatcher, storiesConfig } from "./telegram/stories.js";

async function main() {
  setLogLevel(config.logLevel());
  const startedAt = Date.now();
  const db = new Db();
  const guildId = config.guildId();

  const primary = providerFromSpec(config.translationProvider(), { sb: db.sb });
  const fallbacks = config.translationFallbacks().map((s) => providerFromSpec(s, { sb: db.sb }));
  if (primary.id.startsWith("queued:") && fallbacks.length === 0) {
    log.warn("queued translation provider has no TRANSLATION_FALLBACKS; messages stay untranslated whenever the local worker is down or over budget");
  }
  const limiter = new Semaphore(config.translationConcurrency());
  const translator = new Translator({
    primary,
    fallbacks,
    db,
    limiter: (fn) => limiter.run(fn),
    timeoutMs: config.translationTimeoutSec() * 1000,
  });

  const infographics = infographicsEnabled() ? new InfographicLocalizer({ translator }) : undefined;
  if (infographics) log.info("infographic translation enabled");

  const client = new Client({
    intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages, GatewayIntentBits.MessageContent, GatewayIntentBits.GuildMembers, GatewayIntentBits.GuildInvites, GatewayIntentBits.GuildMessageReactions],
    partials: [Partials.Message, Partials.Channel, Partials.Reaction, Partials.User],
  });

  let mirror: Mirror | null = null;
  let groups: GroupIndex | null = null;
  let roles: LanguageRoles | null = null;
  let nudge: VerifyNudge | null = null;
  let gate: ImageGate | null = null;
  let giveaways: Giveaways | null = null;
  let perk: WelcomePerk | null = null;
  let partner: PartnerLimit | null = null;
  let verify: VerifyService | null = null;
  let vip: VipTracker | null = null;
  let invites: InviteTracker | null = null;
  let support: SupportDesk | null = null;
  let concierge: Concierge | null = null;
  let review: SupportReview | null = null;
  let notify: NotifyCenter | null = null;
  let telegram: TelegramBridge | null = null;
  let stories: StoryWatcher | null = null;
  let live: LiveAnnouncer | null = null;
  const funnel = new Funnel(db, guildId);

  client.once(Events.ClientReady, async (c) => {
    try {
      const guild = await c.guilds.fetch(guildId);
      await guild.channels.fetch();
      await guild.roles.fetch();
      groups = new GroupIndex(db, guildId);
      await groups.reload();
      mirror = new Mirror({ guild, db, groups, translator, botUserId: c.user.id, applicationId: c.application.id, infographics, hold: (m) => (partner?.take(m) ?? false) || (gate?.take(m) ?? false) });
      mirror.paused = groups.groups.length > 0 && groups.groups.every((g) => g.paused);

      roles = new LanguageRoles(guild, db, funnel);
      await roles.load();
      // Partner reps post in announcements once a week; a second post inside the week is removed (JT, 7 Dec).
      partner = new PartnerLimit(guild, db, groups);
      await partner.load().catch((e) => log.warn("partner posts load failed", errInfo(e)));
      const pl = partner;
      setInterval(() => void pl.load().catch((e) => log.warn("partner posts load failed", errInfo(e))), 60_000).unref();
      // Every Monday 20:00 Bangkok: "Show All Channels" + "we never DM first" in each general, replacing last week's (JT, 7 Dec).
      if (process.env.WEEKLY_TIP?.trim() !== "off") new WeeklyTip(guild, db, groups).start();
      // Unverified members get steered to the Verify button in general (JT, 5 Nov). VERIFY_NUDGE=off turns it off.
      if (process.env.VERIFY_NUDGE?.trim() !== "off") nudge = new VerifyNudge({ guild, db, groups, roles, funnel, hosts: parseHosts(process.env.VERIFY_NUDGE_HOSTS) });
      // Rewards for members with a linked UID. Both idle until an admin starts them (JT, 22 Dec).
      giveaways = new Giveaways({ guild, db, groups, roles });
      perk = new WelcomePerk(guild, db);
      // Unverified members' pictures in general: trading charts stay, the rest goes; both get a Verify card (JT, 8 Nov).
      if (process.env.ANTHROPIC_API_KEY && process.env.IMAGE_GATE?.trim() !== "off") {
        const mm = mirror;
        gate = new ImageGate({ guild, groups, roles, funnel, release: (m) => { mm.onCreate(m, true); telegram?.onDiscordCreate(m); } });
      }

      // Help-desk threads. Without an Anthropic key every thread goes straight to a moderator.
      const assistant = process.env.ANTHROPIC_API_KEY && process.env.SUPPORT_ASSISTANT !== "off" ? new SupportAssistant() : null;
      notify = new NotifyCenter(guild, db, roles);
      // Help and concierge translations point channel tags at the reader's language twin, like the mirror does.
      const mirrorGroups = groups;
      const localize = (text: string, lang: Lang) => remapForTarget(text, db, mirrorGroups, guild.id, lang);
      support = new SupportDesk(guild, db, roles, c.user.id, assistant, translator, localize);
      log.info("support desk ready", { assistant: assistant?.model ?? "off" });
      concierge = new Concierge(guild, db, c.user.id, process.env.ANTHROPIC_API_KEY && process.env.CONCIERGE_BUTLER !== "off" ? new Butler() : null, roles, translator, localize);
      if (SupportReview.enabled()) {
        const desk = support;
        review = new SupportReview(guild, db, c.user.id, assistant, (m) => desk.isMod(m));
        const learned = await review.loadLearned().catch((e) => { log.warn("learned faq load failed", errInfo(e)); return 0; });
        review.schedule();
        log.info("support review scheduled", { learned });
      }

      // Invite use counts, so a join can be traced to the link it came through.
      // Without Manage Server this stays empty and joins go unattributed.
      invites = new InviteTracker(guild);
      await invites.refresh().catch((e) => log.warn("invite cache failed", errInfo(e)));

      const affiliates = buildProviders();
      // UID checks go through the BLKBöX app API when it's configured; the exchange keys stay for health checks and VIP tiers.
      const backend = buildBackendVerifiers([...affiliates.keys()]);
      verify = new VerifyService(db, guildId, backend ?? affiliates, !!backend);
      if (backend) log.info("uid checks via BLKBöX API", { url: process.env.VERIFY_BACKEND_URL, keySet: [...backend.values()].every((p) => p.configured()) });
      vip = new VipTracker(guild, db, affiliates);
      // The weekly check needs Bybit, which blocks some hosting regions. It runs
      // from the Mac Studio (scripts/vip-run.ts under launchd) unless VIP_SCHEDULE=1.
      if (process.env.VIP_SCHEDULE === "1") vip.schedule();
      const flagship = new FlagshipWatch(guild, db);
      if (flagship.enabled) { flagship.start(); log.info("flagship follows the AlphanumetriX dashboard"); }
      // New signals become cards in every language's AlphanumetriX channel, and the pinned board follows.
      // Opt-in per environment, since the live server has no such channels yet.
      if (flagship.signals && process.env.SIGNAL_FEED === "1") { new SignalFeed(guild, db, translator, flagship.signals).start(); log.info("signal feed on"); }
      // Go-live alerts: /live now posts by hand; watched YouTube/Twitch channels post by themselves.
      live = new LiveAnnouncer(guild, db);
      if (process.env.LIVE_WATCH !== "off") live.start();
      log.info("uid verification ready", { exchanges: [...affiliates.values()].map((p) => `${p.id}:${p.live ? "live" : "stand-in"}`) });

      // Affiliate keys die quietly: Bybit expires an unbound key after 90 days,
      // and a revoked permission looks the same. Probing a UID that cannot
      // exist tells us the key still works before a member has to report it.
      const watch = new HealthWatch();
      const alertChannelId = process.env.VERIFY_ALERT_CHANNEL_ID?.trim();
      const runHealth = async () => {
        const results = await checkProviders(affiliates.values());
        for (const c of watch.diff(results)) {
          const text = c.ok
            ? `✅ ${c.exchange} affiliate checks are working again.`
            : `⚠️ ${c.exchange} affiliate checks are failing: ${c.error}\nUID verification for ${c.exchange} is down until the API key is fixed.`;
          c.ok ? log.info("affiliate credentials recovered", { exchange: c.exchange }) : log.error("affiliate credentials failing", { exchange: c.exchange, error: c.error });
          if (!alertChannelId) continue;
          const ch = await guild.channels.fetch(alertChannelId).catch(() => null);
          if (ch?.isTextBased() && "send" in ch) await ch.send(text).catch((e) => log.warn("health alert send failed", errInfo(e)));
        }
      };
      void runHealth().catch((e) => log.warn("affiliate health check failed", errInfo(e)));
      const healthHours = Number(process.env.VERIFY_HEALTH_HOURS ?? 12);
      setInterval(() => void runHealth().catch((e) => log.warn("affiliate health check failed", errInfo(e))), healthHours * 3_600_000).unref();

      // The Daily High: one Telegram group <-> the English general, bitcoin, stocks and crypto channels.
      const tgToken = process.env.TELEGRAM_BRIDGE_TOKEN?.trim();
      if (tgToken) {
        const chat = process.env.TELEGRAM_BRIDGE_CHAT_ID?.trim();
        telegram = new TelegramBridge({
          guild, db, groups, token: tgToken,
          users: parseUsers(process.env.TELEGRAM_BRIDGE_USERS),
          chatId: chat ? Number(chat) : undefined,
          model: process.env.ANTHROPIC_API_KEY && process.env.TELEGRAM_CLASSIFIER !== "off" ? anthropicPicker() : undefined,
          onHostReply: (member, host, channel) => void nudge?.onHostReply(member, host, channel).catch((e) => log.warn("verify nudge failed", errInfo(e))),
        });
        await telegram.start().catch((e) => { log.error("telegram bridge failed to start", errInfo(e)); telegram = null; });
        // Tone's Telegram stories into general, through a plain Telegram account (bots can't see stories).
        const sc = storiesConfig(process.env);
        if (telegram && sc) {
          stories = new StoryWatcher({ ...sc, bridge: telegram, db, guildId: guild.id });
          await stories.start().catch((e) => { log.error("telegram stories failed to start", errInfo(e)); stories?.stop(); stories = null; });
        }
      }

      await guild.commands.set(commandDefinitions);
      log.info("ready", { guild: guild.name, groups: groups.groups.length, provider: primary.id, fallbacks: fallbacks.map((f) => f.id) });
      await mirror.backfill(config.backfillLimit());

      // Pick up groups linked outside the bot (scripts, another admin) and keep language roles honest.
      const g = groups, r = roles;
      setInterval(() => void g.reload().catch((e) => log.warn("group reload failed", errInfo(e))), 60_000).unref();
      setInterval(() => void r.sweep().catch((e) => log.warn("role sweep failed", errInfo(e))), 10 * 60_000).unref();

      // Forum edits and deletes reach the translated copies once a day.
      const m = mirror;
      const forumSync = async () => {
        const last = Number((await db.getSetting(guildId, "forum_sync:last_run")) ?? 0);
        if (Date.now() - last < 86_400_000) return;
        const started = Date.now();
        await m.syncForums(last || started - 86_400_000);
        await db.setSetting(guildId, "forum_sync:last_run", String(started));
      };
      void forumSync().catch((e) => log.warn("forum sync failed", errInfo(e)));
      setInterval(() => void forumSync().catch((e) => log.warn("forum sync failed", errInfo(e))), 3_600_000).unref();
    } catch (e) {
      log.error("startup failed", errInfo(e));
      process.exit(1);
    }
  });

  client.on(Events.MessageCreate, (m) => {
    // An unverified member's picture waits for review before it is mirrored or bridged; the gate sends its own card.
    if (gate?.take(m)) return;
    // A partner rep's second announcement inside the week is removed before anything copies it.
    if (partner?.take(m)) return;
    mirror?.onCreate(m);
    telegram?.onDiscordCreate(m);
    void support?.onMessage(m).catch((e) => log.error("support message failed", errInfo(e)));
    void concierge?.onMessage(m).catch((e) => log.error("concierge message failed", errInfo(e)));
    void review?.onMessage(m).catch((e) => log.error("support review reply failed", errInfo(e)));
    void nudge?.onMessage(m).catch((e) => log.warn("verify nudge failed", errInfo(e)));
  });
  client.on(Events.MessageReactionAdd, (r, u) => telegram?.onDiscordReaction(r, u));
  client.on(Events.MessageReactionRemove, (r, u) => telegram?.onDiscordReaction(r, u));
  client.on(Events.MessageUpdate, (_old, m) => { mirror?.onUpdate(m); telegram?.onDiscordUpdate(m); });
  client.on(Events.MessageDelete, (m) => { mirror?.onDelete(m); telegram?.onDiscordDelete(m); });
  client.on(Events.MessageBulkDelete, (ms) => ms.forEach((m) => { mirror?.onDelete(m); telegram?.onDiscordDelete(m); }));
  client.on(Events.InteractionCreate, (i) => {
    // The bot sits in more than one server (a test server too); each running copy serves only its own.
    if (i.guildId !== guildId) return;
    if (!mirror || !groups || !roles || !verify) return;
    if (i.isButton() && i.customId.startsWith(PICKER_PREFIX)) return void handlePickerButton(i, roles);
    if (i.isButton() && i.customId === NOTIFY_OPEN && i.inCachedGuild() && notify) {
      return void notify.onButton(i).catch((e) => log.error("notify button failed", errInfo(e)));
    }
    if (i.isStringSelectMenu() && i.customId === NOTIFY_SET && i.inCachedGuild() && notify) {
      return void notify.onSelect(i).catch((e) => log.error("notify select failed", errInfo(e)));
    }
    if (i.isButton() && i.customId.startsWith(CONCIERGE_PREFIX) && i.inCachedGuild() && concierge) {
      return void concierge.onButton(i).catch((e) => log.error("concierge button failed", errInfo(e)));
    }
    if (i.isButton() && i.customId.startsWith(SUPPORT_PREFIX) && i.inCachedGuild() && support) {
      return void support.onButton(i).catch((e) => log.error("support button failed", errInfo(e)));
    }
    if (i.isButton() && i.customId === WAITLIST_BUTTON) {
      return void handleWaitlistButton(i).catch((e) => log.error("waitlist button failed", errInfo(e)));
    }
    if (i.isModalSubmit() && i.customId === WAITLIST_MODAL) {
      return void handleWaitlistSubmit(i, { funnel }).catch((e) => log.error("waitlist submit failed", errInfo(e)));
    }
    if (perk && i.isButton() && (i.customId === PERK_CLAIM || i.customId.startsWith(PERK_DONE))) {
      return void (i.customId === PERK_CLAIM ? perk.onClaim(i) : perk.onDone(i)).catch((e) => log.error("perk button failed", errInfo(e)));
    }
    if (perk && i.isModalSubmit() && i.customId === PERK_MODAL) {
      return void perk.onSubmit(i).catch((e) => {
        log.error("perk claim failed", errInfo(e));
        void i.editReply("Something broke on our side. Try again in a minute, and tell us in help-desk if it keeps happening.").catch(() => {});
      });
    }
    if (verify) {
      const v = verify, r = roles;
      const uidsOf = (userId: string) => db.uidsOf(guildId, userId);
      const rewardRow = async (userId: string) => (await perk?.row(userId)) ?? [];
      if ((i.isButton() && i.customId === VERIFY_BUTTON) || (i.isChatInputCommand() && i.commandName === "link")) {
        return void handleVerifyButton(i, { verify: v, roles: r, funnel, uidsOf, rewardRow }).catch((e) => log.error("verify button failed", errInfo(e)));
      }
      if (i.isButton() && i.customId === VERIFY_ADD_BUTTON) {
        return void handleAddUidButton(i, { verify: v, roles: r }).catch((e) => log.error("add uid button failed", errInfo(e)));
      }
      if (i.isModalSubmit() && i.customId === VERIFY_ADD_MODAL) {
        return void handleAddUidSubmit(i, { verify: v, roles: r, memberRoleId: r.memberRoleId(), funnel, rewardRow, uidsOf, helpDeskId: (lang) => db.getSetting(guildId, `support_channel:${lang}`) }).catch((e) => log.error("add uid modal failed", errInfo(e)));
      }
      if (i.isModalSubmit() && i.customId === VERIFY_MODAL) {
        return void handleVerifySubmit(i, { verify: v, roles: r, memberRoleId: r.memberRoleId(), funnel, rewardRow, helpDeskId: (lang) => db.getSetting(guildId, `support_channel:${lang}`) }).catch((e) => log.error("verify modal failed", errInfo(e)));
      }
    }
    if (!i.isChatInputCommand()) return;
    void handleCommand(i, { guild: mirror.guild, db, groups, mirror, providerId: primary.id, roles, verify, vip: vip!, funnel, live, giveaways, perk });
  });
  client.on(Events.GuildMemberUpdate, (before, after) => {
    if (after.guild.id !== guildId) return;
    if (!roles || before.roles.cache.size === after.roles.cache.size) return;
    void roles.sync(after).catch((e) => log.warn("language tier sync failed", errInfo(e)));
  });
  client.on(Events.GuildMemberAdd, (m) => {
    if (m.guild.id !== guildId || m.user.bot) return;
    const inv = invites;
    void (inv ? inv.attribute() : Promise.resolve(null)).then((inviteCode) => funnel.record(m.id, "join", { inviteCode }));
  });
  client.on(Events.GuildMemberRemove, (m) => {
    if (m.guild.id !== guildId || m.user?.bot) return;
    funnel.record(m.id, "leave", { lang: roles && !m.partial ? roles.langOf(m) : null });
  });
  client.on(Events.InviteCreate, (inv) => {
    if (inv.guild?.id === guildId) invites?.onCreate(inv.code, inv.uses);
  });
  client.on(Events.InviteDelete, (inv) => {
    if (inv.guild?.id === guildId) invites?.onDelete(inv.code);
  });
  client.on(Events.Error, (e) => log.error("client error", errInfo(e)));
  client.on(Events.Warn, (w) => log.warn("client warning", { warning: w }));

  // Railway health check
  createServer(async (req, res) => {
    if (await handleCalendarHttp(req, res, db, guildId).catch((e) => { log.error("calendar http failed", errInfo(e)); return false; })) return;
    if (req.url === "/health") {
      const body = { ok: client.isReady(), uptimeSec: Math.round((Date.now() - startedAt) / 1000), queue: mirror?.queue.pending ?? 0, paused: mirror?.paused ?? null };
      res.writeHead(client.isReady() ? 200 : 503, { "content-type": "application/json" });
      res.end(JSON.stringify(body));
    } else {
      res.writeHead(404);
      res.end();
    }
  }).listen(config.port(), () => log.info("health server listening", { port: config.port() }));

  // Dead-man's switch for an outside monitor (e.g. healthchecks.io): ping while
  // connected, and the monitor alerts when the pings stop. A crash loop, a lost
  // gateway or a Railway outage are all things the bot cannot report itself.
  const heartbeatUrl = process.env.HEARTBEAT_URL?.trim();
  if (heartbeatUrl) {
    const beat = () => {
      if (!client.isReady()) return;
      fetch(heartbeatUrl, { signal: AbortSignal.timeout(10_000) }).catch((e) => log.warn("heartbeat failed", errInfo(e)));
    };
    setInterval(beat, Number(process.env.HEARTBEAT_MIN ?? 5) * 60_000).unref();
  }

  const shutdown = async (signal: string) => {
    log.info("shutting down", { signal });
    stories?.stop();
    await client.destroy();
    process.exit(0);
  };
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
  process.on("SIGINT", () => void shutdown("SIGINT"));

  await client.login(config.discordToken());
}

main().catch((e) => {
  log.error("fatal", errInfo(e));
  process.exit(1);
});
