import {
  ChannelType,
  ChatInputCommandInteraction,
  PermissionFlagsBits,
  SlashCommandBuilder,
  type Guild,
  type TextChannel,
} from "discord.js";
import { isLang, LANG_NAMES, LANGS, type Lang } from "../config.js";
import type { Db } from "../db/index.js";
import { buildReport, formatReport, type Funnel } from "../funnel.js";
import { buildOverwrites } from "../lib/layout.js";
import { log, errInfo } from "../log.js";
import type { GroupIndex } from "../mirror/groups.js";
import type { Mirror } from "../mirror/mirror.js";
import type { Giveaways } from "../rewards/giveaway.js";
import type { WelcomePerk } from "../rewards/perk.js";
import type { LanguageRoles } from "../roles.js";
import { postLinkCards } from "../verify/link-card.js";
import type { VerifyService } from "../verify/service.js";
import type { VipTracker } from "../vip/tracker.js";
import { applyFlagship, ICONS, LABELS, type FlagshipState } from "../flagship.js";
import { EXCHANGES, EXCHANGE_LABELS, isExchange, ProviderError } from "../verify/types.js";
import type { LiveAnnouncer } from "../live/announce.js";
import { PLATFORM_LABEL, PLATFORMS, platformOf, twitchConfigured, type WatchPlatform } from "../live/detect.js";

const langChoices = LANGS.map((l) => ({ name: `${LANG_NAMES[l]} (${l})`, value: l }));

export const commandDefinitions = [
  new SlashCommandBuilder()
    .setName("mirror")
    .setDescription("Manage mirrored language channels")
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .setDMPermission(false)
    .addSubcommand((s) =>
      s
        .setName("create")
        .setDescription("Create language twins for a channel and start mirroring")
        .addChannelOption((o) => o.setName("source").setDescription("Existing English channel").addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement).setRequired(true))
        .addStringOption((o) => o.setName("name").setDescription("Base name for the twins, e.g. general → general-zh").setRequired(true))
        .addBooleanOption((o) => o.setName("readonly").setDescription("Twins are read-only (alerts, announcements)")),
    )
    .addSubcommand((s) =>
      s
        .setName("link")
        .setDescription("Add an existing channel to a group")
        .addChannelOption((o) => o.setName("channel").setDescription("Channel").addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement).setRequired(true))
        .addStringOption((o) => o.setName("lang").setDescription("Language of this channel").addChoices(...langChoices).setRequired(true))
        .addStringOption((o) => o.setName("group").setDescription("Group name (created if new)").setRequired(true)),
    )
    .addSubcommand((s) =>
      s
        .setName("unlink")
        .setDescription("Stop mirroring a channel (channel stays)")
        .addChannelOption((o) => o.setName("channel").setDescription("Channel").setRequired(true)),
    )
    .addSubcommand((s) =>
      s
        .setName("category")
        .setDescription("Set the category where twins for a language are created")
        .addStringOption((o) => o.setName("lang").setDescription("Language").addChoices(...langChoices).setRequired(true))
        .addChannelOption((o) => o.setName("category").setDescription("Category").addChannelTypes(ChannelType.GuildCategory).setRequired(true))
        .addRoleOption((o) => o.setName("role").setDescription("Role that may view this language's channels")),
    )
    .addSubcommand((s) => s.setName("status").setDescription("Groups, queue, usage"))
    .addSubcommand((s) => s.setName("pause").setDescription("Pause all mirroring"))
    .addSubcommand((s) => s.setName("resume").setDescription("Resume mirroring")),
  new SlashCommandBuilder()
    .setName("glossary")
    .setDescription("Terms the translator must never translate")
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .setDMPermission(false)
    .addSubcommand((s) =>
      s
        .setName("add")
        .setDescription("Add a term")
        .addStringOption((o) => o.setName("term").setDescription("Term, e.g. AMX").setRequired(true))
        .addStringOption((o) => o.setName("note").setDescription("Hint for the translator, e.g. product name")),
    )
    .addSubcommand((s) => s.setName("remove").setDescription("Remove a term").addStringOption((o) => o.setName("term").setDescription("Term").setRequired(true)))
    .addSubcommand((s) => s.setName("list").setDescription("List terms")),
  new SlashCommandBuilder()
    .setName("uid")
    .setDescription("Look up an exchange UID (moderators)")
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .setDMPermission(false)
    .addSubcommand((s) =>
      s
        .setName("check")
        .setDescription("Ask the exchange whether a UID is one of our referrals. Grants nothing.")
        .addStringOption((o) => o.setName("exchange").setDescription("Exchange").addChoices(...EXCHANGES.map((e) => ({ name: EXCHANGE_LABELS[e], value: e }))).setRequired(true))
        .addStringOption((o) => o.setName("uid").setDescription("The UID to look up").setRequired(true)),
    )
    .addSubcommand((s) => s.setName("status").setDescription("Which exchanges are verifying for real"))
    .addSubcommand((s) =>
      s.setName("member").setDescription("Every exchange UID a member has linked")
        .addUserOption((o) => o.setName("member").setDescription("Member").setRequired(true)),
    )
    .addSubcommand((s) => s.setName("missing").setDescription("Verified members with no exchange UID on file (their trading counts for nothing)"))
    .addSubcommand((s) => s.setName("link-card").setDescription("Post and pin the opt-in Link my UID card in every language's general")),
  // Handled in index.ts: it answers with a popup, which can't follow the deferred reply every other command starts with.
  new SlashCommandBuilder()
    .setName("link")
    .setDescription("Link your exchange UID to your Discord account")
    .setDMPermission(false),
  new SlashCommandBuilder()
    .setName("language")
    .setDescription("Move a member to another language (members pick once, in the picker)")
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageRoles)
    .setDMPermission(false)
    .addUserOption((o) => o.setName("member").setDescription("Who to move").setRequired(true))
    .addStringOption((o) => o.setName("lang").setDescription("Language").addChoices(...langChoices).setRequired(true)),
  new SlashCommandBuilder()
    .setName("vip")
    .setDescription("VIP tiers from commission earned per member")
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .setDMPermission(false)
    .addSubcommand((s) => s.setName("status").setDescription("A member's commission over 30 days and their tier").addUserOption((o) => o.setName("member").setDescription("Member").setRequired(true)))
    .addSubcommand((s) => s.setName("run").setDescription("Run this week's check now: store snapshots, set VIP roles, post the report"))
    .addSubcommand((s) => s.setName("preview").setDescription("Work out tiers without storing anything or changing roles"))
    .addSubcommand((s) =>
      s.setName("tiers").setDescription("Set the 30-day commission (USD) each VIP tier needs, lowest first")
        .addStringOption((o) => o.setName("usd").setDescription("e.g. 1000,2500,5000,10000").setRequired(true)),
    )
    .addSubcommand((s) =>
      s.setName("report-channel").setDescription("Where the weekly VIP report is posted")
        .addChannelOption((o) => o.setName("channel").setDescription("Staff-only channel").addChannelTypes(ChannelType.GuildText).setRequired(true)),
    ),
  new SlashCommandBuilder()
    .setName("giveaway")
    .setDescription("Giveaways for members with a linked exchange UID")
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .setDMPermission(false)
    .addSubcommand((s) =>
      s.setName("start").setDescription("Post a giveaway in every language's announcements")
        .addStringOption((o) => o.setName("prize").setDescription("Shown as typed, e.g. AirPods Pro").setMaxLength(100).setRequired(true))
        .addIntegerOption((o) => o.setName("days").setDescription("Days until it closes").setMinValue(1).setMaxValue(60).setRequired(true))
        .addIntegerOption((o) => o.setName("winners").setDescription("How many winners").setMinValue(1).setMaxValue(20).setRequired(true))
        .addStringOption((o) => o.setName("rules").setDescription("Small print or a link to the rules, shown as typed").setMaxLength(300)),
    )
    .addSubcommand((s) => s.setName("status").setDescription("What's running and how many members are eligible"))
    .addSubcommand((s) => s.setName("draw").setDescription("After it closes: pick the winners. Only you see them"))
    .addSubcommand((s) => s.setName("redraw").setDescription("Swap out one winner").addUserOption((o) => o.setName("member").setDescription("The winner to replace").setRequired(true)))
    .addSubcommand((s) => s.setName("publish").setDescription("Announce the winners in every language"))
    .addSubcommand((s) => s.setName("cancel").setDescription("Drop the running giveaway")),
  new SlashCommandBuilder()
    .setName("perk")
    .setDescription("Welcome perk: indicator access for members who link a UID")
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .setDMPermission(false)
    .addSubcommand((s) =>
      s.setName("on").setDescription("Turn it on, or change it")
        .addIntegerOption((o) => o.setName("days").setDescription("Days of indicator access").setMinValue(1).setMaxValue(365).setRequired(true))
        .addChannelOption((o) => o.setName("channel").setDescription("Staff-only channel for claims").addChannelTypes(ChannelType.GuildText).setRequired(true)),
    )
    .addSubcommand((s) => s.setName("off").setDescription("Stop new claims"))
    .addSubcommand((s) => s.setName("pending").setDescription("Claims still waiting for access")),
  new SlashCommandBuilder()
    .setName("funnel")
    .setDescription("Onboarding funnel: joined → picked a language → opened verify → verified")
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .setDMPermission(false)
    .addSubcommand((s) =>
      s
        .setName("report")
        .setDescription("Counts and conversion per step, by language, plus top invites")
        .addIntegerOption((o) => o.setName("days").setDescription("Window in days (default 30)").setMinValue(1).setMaxValue(365))
        .addStringOption((o) => o.setName("lang").setDescription("Only this language").addChoices(...langChoices)),
    ),
  new SlashCommandBuilder()
    .setName("flagship")
    .setDescription("Set the AlphanumetriX indicator state shown on its channel in every language")
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageChannels)
    .setDMPermission(false)
    .addStringOption((o) =>
      o.setName("state").setDescription("What the indicator says").setRequired(true).addChoices(
        { name: "🟢🟢 Strong Bull Trend", value: "strong-bull" },
        { name: "🟡🟢 Leaning Bullish", value: "lean-bull" },
        { name: "🔴🟡 Leaning Bearish", value: "lean-bear" },
        { name: "🔴🔴 Strong Bear Trend", value: "strong-bear" },
      ),
    ),
  new SlashCommandBuilder()
    .setName("live")
    .setDescription("Go-live alerts: ping 🔔 Videos & Streams in every language's announcements")
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageMessages)
    .setDMPermission(false)
    .addSubcommand((s) =>
      s.setName("now").setDescription("Post a go-live alert right now, for any platform")
        .addStringOption((o) => o.setName("link").setDescription("The stream link").setRequired(true))
        .addStringOption((o) => o.setName("who").setDescription("Who is live, e.g. Tone, Matt, or Tone & Matt").setRequired(true).setMaxLength(60))
        .addStringOption((o) => o.setName("title").setDescription("What the stream is about (optional)").setMaxLength(200)),
    )
    .addSubcommand((s) =>
      s.setName("watch").setDescription("Post automatically when this channel goes live (YouTube: new full-length videos too)")
        .addStringOption((o) => o.setName("who").setDescription("Name shown in the alert, e.g. Tone").setRequired(true).setMaxLength(60))
        .addStringOption((o) => o.setName("platform").setDescription("Platform").setRequired(true).addChoices(...PLATFORMS.map((p) => ({ name: PLATFORM_LABEL[p], value: p }))))
        .addStringOption((o) => o.setName("channel").setDescription("YouTube @handle or channel link, or Twitch name").setRequired(true)),
    )
    .addSubcommand((s) =>
      s.setName("unwatch").setDescription("Stop watching someone's channel")
        .addStringOption((o) => o.setName("who").setDescription("Name used with /live watch").setRequired(true))
        .addStringOption((o) => o.setName("platform").setDescription("Platform").setRequired(true).addChoices(...PLATFORMS.map((p) => ({ name: PLATFORM_LABEL[p], value: p })))),
    )
    .addSubcommand((s) => s.setName("list").setDescription("Channels the bot watches for go-live")),
].map((c) => c.toJSON());

export interface CommandDeps {
  guild: Guild;
  db: Db;
  groups: GroupIndex;
  mirror: Mirror;
  providerId: string;
  roles: LanguageRoles;
  verify: VerifyService;
  vip: VipTracker;
  funnel: Funnel;
  live: LiveAnnouncer | null;
  giveaways: Giveaways | null;
  perk: WelcomePerk | null;
}

export async function handleCommand(i: ChatInputCommandInteraction, d: CommandDeps) {
  if (!i.inGuild() || i.guildId !== d.guild.id) return;
  await i.deferReply({ ephemeral: true });
  try {
    const text =
      i.commandName === "mirror" ? await mirrorCommand(i, d)
      : i.commandName === "uid" ? await uidCommand(i, d)
      : i.commandName === "language" ? await languageCommand(i, d)
      : i.commandName === "vip" ? await vipCommand(i, d)
      : i.commandName === "flagship" ? await flagshipCommand(i, d)
      : i.commandName === "funnel" ? await funnelCommand(i, d)
      : i.commandName === "live" ? await liveCommand(i, d)
      : i.commandName === "giveaway" ? await giveawayCommand(i, d)
      : i.commandName === "perk" ? await perkCommand(i, d)
      : await glossaryCommand(i, d);
    await i.editReply(text.slice(0, 1900));
  } catch (e) {
    log.error("command failed", { command: i.commandName, sub: i.options.getSubcommand(false), ...errInfo(e) });
    await i.editReply(`Failed: ${e instanceof Error ? e.message : String(e)}`);
  }
}

async function mirrorCommand(i: ChatInputCommandInteraction, d: CommandDeps): Promise<string> {
  const sub = i.options.getSubcommand();
  const guildId = d.guild.id;

  if (sub === "status") {
    await d.groups.reload();
    const usage = await d.db.usageToday();
    const lines = [`Provider: \`${d.providerId}\` · ${d.mirror.paused ? "**PAUSED**" : "running"} · queue: ${d.mirror.queue.pending}`];
    lines.push(`Last 24h: ${usage.requests} translation calls · ${usage.input + usage.cached + usage.cacheCreation} in (${usage.cached} cache read, ${usage.cacheCreation} cache write) · ${usage.output} out tokens`);
    if (d.groups.groups.length === 0) lines.push("No groups yet. Use `/mirror create` or `/mirror link`.");
    for (const g of d.groups.groups) {
      const members = g.members.map((m) => `${m.lang}: <#${m.channel_id}>${m.webhook_id ? "" : " (no webhook yet)"}`).join(" · ");
      lines.push(`• **${g.name}**${g.paused ? " (paused)" : ""} — ${members}`);
    }
    return lines.join("\n");
  }
  if (sub === "pause" || sub === "resume") {
    await d.db.setPaused(null, guildId, sub === "pause");
    d.mirror.paused = sub === "pause";
    await d.groups.reload();
    return sub === "pause" ? "Mirroring paused." : "Mirroring resumed.";
  }
  if (sub === "category") {
    const lang = i.options.getString("lang", true);
    const cat = i.options.getChannel("category", true);
    const role = i.options.getRole("role");
    await d.db.setSetting(guildId, `category:${lang}`, cat.id);
    if (role) await d.db.setSetting(guildId, `role:${lang}`, role.id);
    return `Twins for ${LANG_NAMES[lang as Lang]} will be created in **${cat.name}**${role ? `, visible to @${role.name}` : ""}.`;
  }
  if (sub === "link") {
    const channel = i.options.getChannel("channel", true);
    const lang = i.options.getString("lang", true);
    const name = i.options.getString("group", true).toLowerCase();
    if (!isLang(lang)) throw new Error("unknown language");
    const existing = d.groups.lookup(channel.id);
    if (existing) throw new Error(`<#${channel.id}> is already in group "${existing.group.name}"`);
    const groupId = (await d.db.findGroupByName(guildId, name)) ?? (await d.db.createGroup(guildId, name));
    await d.db.upsertMember({ channel_id: channel.id, group_id: groupId, lang, webhook_id: null, webhook_token: null });
    await d.groups.reload();
    return `Linked <#${channel.id}> as **${lang}** in group **${name}**.`;
  }
  if (sub === "unlink") {
    const channel = i.options.getChannel("channel", true);
    const hit = d.groups.lookup(channel.id);
    if (!hit) return `<#${channel.id}> is not mirrored.`;
    await d.db.removeMember(channel.id);
    await d.groups.reload();
    return `Unlinked <#${channel.id}> from **${hit.group.name}**. The channel and its messages are untouched.`;
  }
  if (sub === "create") {
    const source = i.options.getChannel("source", true) as TextChannel;
    const name = i.options.getString("name", true).toLowerCase().replace(/[^a-z0-9-]+/g, "-");
    const readOnly = i.options.getBoolean("readonly") ?? false;
    if (d.groups.lookup(source.id)) throw new Error(`<#${source.id}> is already mirrored`);
    const groupId = (await d.db.findGroupByName(guildId, name)) ?? (await d.db.createGroup(guildId, name));
    await d.db.upsertMember({ channel_id: source.id, group_id: groupId, lang: "en", webhook_id: null, webhook_token: null });

    const created: string[] = [];
    const skipped: string[] = [];
    for (const lang of LANGS) {
      if (lang === "en") continue;
      const categoryId = await d.db.getSetting(guildId, `category:${lang}`);
      if (!categoryId) {
        skipped.push(`${lang} (run \`/mirror category lang:${lang}\` first)`);
        continue;
      }
      const roleId = await d.db.getSetting(guildId, `role:${lang}`);
      const roleName = roleId ? d.guild.roles.cache.get(roleId)?.name : undefined;
      const twinName = `${name}-${lang}`;
      const existing = d.guild.channels.cache.find((c) => c.type === ChannelType.GuildText && c.name === twinName && c.parentId === categoryId);
      const channel =
        (existing as TextChannel | undefined) ??
        (await d.guild.channels.create({
          name: twinName,
          type: ChannelType.GuildText,
          parent: categoryId,
          topic: source.topic ?? undefined,
          permissionOverwrites: roleName ? buildOverwrites(d.guild, [roleName], readOnly) : undefined,
          reason: `mirror twin of #${source.name}`,
        }));
      await d.db.upsertMember({ channel_id: channel.id, group_id: groupId, lang, webhook_id: null, webhook_token: null });
      created.push(`${lang}: <#${channel.id}>`);
    }
    await d.groups.reload();
    const out = [`Group **${name}** created from <#${source.id}>.`];
    if (created.length) out.push(`Twins: ${created.join(" · ")}`);
    if (skipped.length) out.push(`Skipped: ${skipped.join(", ")}`);
    return out.join("\n");
  }
  throw new Error(`unknown subcommand ${sub}`);
}

/**
 * Moderator lookup. Answers the question a member's ticket actually asks:
 * does this UID sit under our affiliate? It never stores anything and never
 * grants a role, so it is safe to run on anyone's UID.
 */
async function uidCommand(i: ChatInputCommandInteraction, d: CommandDeps): Promise<string> {
  if (i.options.getSubcommand() === "status") {
    const lines = EXCHANGES.map((e) => {
      const p = d.verify.provider(e);
      return `${EXCHANGE_LABELS[e]}: ${!p ? "not offered" : p.live ? "live" : "stand-in, not checking"}`;
    });
    return ["**Verification status**", ...lines].join("\n");
  }
  if (i.options.getSubcommand() === "member") {
    const user = i.options.getUser("member", true);
    const uids = await d.db.uidsOf(d.guild.id, user.id);
    if (!uids.length) return `<@${user.id}> has no exchange UID on file.`;
    return [
      `**UIDs linked to <@${user.id}>** (${uids.length})`,
      ...uids.map((u) => `• ${EXCHANGE_LABELS[u.exchange]} \u0060${u.uid}\u0060 · added ${u.added_at.slice(0, 10)}`),
    ].join("\n");
  }
  if (i.options.getSubcommand() === "missing") {
    const [members, linked] = await Promise.all([d.guild.members.fetch(), d.db.usersWithUids(d.guild.id)]);
    const verified = [...members.values()].filter((m) => !m.user.bot && d.roles.isVerified(m));
    const missing = verified.filter((m) => !linked.has(m.id));
    const shown = missing.slice(0, 60);
    return [
      `**${verified.length - missing.length} of ${verified.length}** verified members have a UID on file. **${missing.length}** have none.`,
      "-# They are asked to add one when they press Verify. Until then their commission counts for nothing in VIP or competitions.",
      "",
      shown.map((m) => `<@${m.id}>`).join(" "),
      missing.length > shown.length ? `-# …and ${missing.length - shown.length} more` : "",
    ].join("\n");
  }

  if (i.options.getSubcommand() === "link-card") {
    const { posted, unpinned } = await postLinkCards({ ...d, perkDays: (await d.perk?.config())?.days });
    const missed = LANGS.filter((l) => !posted.includes(l));
    return [
      `Posted the link card in ${posted.length} languages.`,
      missed.length ? `Not posted: ${missed.join(", ")}.` : "",
      unpinned.length ? `Posted but not pinned: ${unpinned.join(", ")}. The bot may need the Pin Messages permission there.` : "",
    ].filter(Boolean).join("\n");
  }

  const exchange = i.options.getString("exchange", true);
  const uid = i.options.getString("uid", true).trim().replace(/\s+/g, "");
  if (!isExchange(exchange)) return "Unknown exchange.";
  const provider = d.verify.provider(exchange);
  if (!provider) return `${EXCHANGE_LABELS[exchange]} is not offered right now.`;
  if (!provider.live) return `${EXCHANGE_LABELS[exchange]} is a stand-in, so it cannot check anything yet.`;

  const started = Date.now();
  try {
    const res = await provider.lookup(uid);
    const detail = res.detail && Object.keys(res.detail).length ? `\n\u0060\u0060\u0060json\n${JSON.stringify(res.detail, null, 2).slice(0, 1200)}\n\u0060\u0060\u0060` : "";
    return [
      res.referred ? `\u2705 **${uid}** is one of our ${EXCHANGE_LABELS[exchange]} referrals.` : `\u274c **${uid}** is not under our ${EXCHANGE_LABELS[exchange]} affiliate.`,
      `-# answered in ${Date.now() - started}ms`,
      detail,
    ].join("\n");
  } catch (e) {
    const body = e instanceof ProviderError && e.body ? `\n-# ${e.body.slice(0, 300)}` : "";
    return `\u26a0\ufe0f ${EXCHANGE_LABELS[exchange]} could not answer: ${e instanceof Error ? e.message : String(e)}${body}`;
  }
}

async function giveawayCommand(i: ChatInputCommandInteraction, d: CommandDeps): Promise<string> {
  const g = d.giveaways;
  if (!g) return "Still starting up. Try again in a minute.";
  const o = i.options;
  switch (o.getSubcommand()) {
    case "start": return g.start({ prize: o.getString("prize", true), days: o.getInteger("days", true), winners: o.getInteger("winners", true), rules: o.getString("rules") });
    case "draw": return g.draw();
    case "redraw": return g.redraw(o.getUser("member", true).id);
    case "publish": return g.publish();
    case "cancel": return g.cancel();
    default: return g.status();
  }
}

async function perkCommand(i: ChatInputCommandInteraction, d: CommandDeps): Promise<string> {
  if (!d.perk) return "Still starting up. Try again in a minute.";
  switch (i.options.getSubcommand()) {
    case "on": return d.perk.on(i.options.getInteger("days", true), i.options.getChannel("channel", true).id);
    case "off": return d.perk.off();
    default: return d.perk.pending();
  }
}

async function languageCommand(i: ChatInputCommandInteraction, d: CommandDeps): Promise<string> {
  const lang = i.options.getString("lang", true);
  if (!isLang(lang)) throw new Error("unknown language");
  const member = await d.guild.members.fetch(i.options.getUser("member", true).id);
  return d.roles.assign(member, lang);
}

async function funnelCommand(i: ChatInputCommandInteraction, d: CommandDeps): Promise<string> {
  const days = i.options.getInteger("days") ?? 30;
  const lang = i.options.getString("lang");
  const rows = await d.funnel.rows(new Date(Date.now() - days * 86_400_000));
  return formatReport(buildReport(rows, { lang }), days, lang);
}

/** A moderator's override; the dashboard watch takes over again when the signals next change. */
async function flagshipCommand(i: ChatInputCommandInteraction, d: CommandDeps): Promise<string> {
  const state = i.options.getString("state", true) as FlagshipState;
  const r = await applyFlagship(d.guild, state, `AlphanumetriX set to ${LABELS[state]} by ${i.user.tag}`);
  if (r.total === 0) return "No AlphanumetriX channel found (named like `🟢🟢・alphanumetrix`).";
  await d.db.setSetting(d.guild.id, "flagship:state", state);
  log.info("flagship state", { state, changed: r.changed, failed: r.failed.length, by: i.user.id });
  return [
    `${ICONS[state]} AlphanumetriX set to **${LABELS[state]}**: ${r.changed} of ${r.total} channels renamed.`,
    ...(r.failed.length ? [`-# ${r.failed.length} could not be renamed yet (Discord allows two renames per channel every 10 minutes).`] : []),
  ].join("\n");
}

const usd = (n: number) => `$${Math.round(n).toLocaleString("en-US")}`;

async function vipCommand(i: ChatInputCommandInteraction, d: CommandDeps): Promise<string> {
  const sub = i.options.getSubcommand();
  if (sub === "tiers") {
    const t = i.options.getString("usd", true).split(",").map((x) => Number(x.trim().replace(/[$,_]/g, "")));
    if (t.length === 0 || t.some((n) => !Number.isFinite(n) || n <= 0)) throw new Error("give USD amounts separated by commas, e.g. 1000,2500,5000,10000");
    t.sort((a, b) => a - b);
    await d.db.setSetting(d.guild.id, "vip_tiers", JSON.stringify(t));
    return `VIP tiers set: ${t.map((n, k) => `VIP ${k + 1} ≥ ${usd(n)}`).join(" · ")} commission per 30 days. Roles change at the next weekly check.`;
  }
  if (sub === "report-channel") {
    const ch = i.options.getChannel("channel", true);
    await d.db.setSetting(d.guild.id, "vip_report_channel", ch.id);
    return `The weekly VIP report will post in <#${ch.id}>.`;
  }
  if (sub === "status") {
    const user = i.options.getUser("member", true);
    const { data } = await d.db.sb.from("commission_snapshots").select("exchange, commission_30d_usd, method, taken_at").eq("guild_id", d.guild.id).eq("discord_user_id", user.id).order("taken_at", { ascending: false }).limit(12);
    if (!data?.length) return `No commission recorded for <@${user.id}> yet. They need a linked exchange UID, and the weekly check has to have run.`;
    const latest = data.filter((r) => r.taken_at.slice(0, 10) === data[0].taken_at.slice(0, 10));
    const total = latest.reduce((a, r) => a + Number(r.commission_30d_usd), 0);
    const t = await d.vip.thresholds();
    const tierOf = (n: number) => t.filter((x) => n >= x).length;
    return [
      `<@${user.id}>: **${usd(total)}** in the 30 days to ${data[0].taken_at.slice(0, 10)}${tierOf(total) ? ` · **VIP ${tierOf(total)}**` : " · no VIP tier"}`,
      ...latest.map((r) => `-# ${r.exchange}: ${usd(Number(r.commission_30d_usd))}${r.method === "volume_estimate" ? " (estimated from volume)" : ""}`),
    ].join("\n");
  }
  const rows = await d.vip.run({ apply: sub === "run" });
  const total = rows.reduce((a, r) => a + r.usd, 0);
  const vips = rows.filter((r) => r.tier);
  return [
    `${sub === "run" ? "Weekly check done." : "Preview, nothing stored or changed."} ${rows.length} linked members, ${usd(total)} commission in 30 days, ${vips.length} in a VIP tier.`,
    ...rows.slice(0, 10).map((r, k) => `${k + 1}. <@${r.userId}> ${usd(r.usd)}${r.tier ? ` · VIP ${r.tier}` : ""}${r.errors.length ? " ⚠️" : ""}`),
  ].join("\n");
}

async function glossaryCommand(i: ChatInputCommandInteraction, d: CommandDeps): Promise<string> {
  const sub = i.options.getSubcommand();
  if (sub === "add") {
    const term = i.options.getString("term", true).trim();
    await d.db.glossaryAdd(d.guild.id, term, i.options.getString("note"));
    d.mirror.invalidateGlossary();
    return `Added **${term}** to the glossary.`;
  }
  if (sub === "remove") {
    const term = i.options.getString("term", true).trim();
    await d.db.glossaryRemove(d.guild.id, term);
    d.mirror.invalidateGlossary();
    return `Removed **${term}**.`;
  }
  const rows = await d.db.glossary(d.guild.id);
  if (rows.length === 0) return "Glossary is empty.";
  return rows.map((r) => `• **${r.term}**${r.note ? ` — ${r.note}` : ""}`).join("\n");
}

async function liveCommand(i: ChatInputCommandInteraction, d: CommandDeps): Promise<string> {
  if (!d.live) return "Go-live alerts aren't running.";
  const sub = i.options.getSubcommand();
  if (sub === "now") {
    const url = i.options.getString("link", true).trim();
    if (!/^https?:\/\/\S+$/.test(url)) return "That doesn't look like a link. Paste the full stream URL, starting with https://";
    const who = i.options.getString("who", true).trim();
    const channels = await d.live.announce({ who, platform: platformOf(url), url, title: i.options.getString("title") ?? undefined });
    return channels.length ? `Posted in ${channels.length} channels: <#${channels[0]}>` : "Nothing was posted. Check the bot's log.";
  }
  if (sub === "watch") {
    const w = { who: i.options.getString("who", true).trim(), platform: i.options.getString("platform", true) as WatchPlatform, channel: i.options.getString("channel", true).trim() };
    await d.live.watch(w);
    const note = w.platform === "twitch" && !twitchConfigured() ? "\n⚠️ Twitch checks need TWITCH_CLIENT_ID and TWITCH_CLIENT_SECRET in the bot's variables; until then this watch does nothing." : "";
    return `Watching ${w.who} on ${PLATFORM_LABEL[w.platform]} (\`${w.channel}\`). The bot checks every 30 seconds and posts once per stream${w.platform === "youtube" ? ", plus each new full-length video (never shorts)" : ""}.${note}`;
  }
  if (sub === "unwatch") {
    const ok = await d.live.unwatch(i.options.getString("who", true).trim(), i.options.getString("platform", true) as WatchPlatform);
    return ok ? "Stopped watching." : "Nothing matched that name and platform. See `/live list`.";
  }
  const ws = await d.live.watches();
  return ws.length ? ws.map((w) => `• **${w.who}** · ${PLATFORM_LABEL[w.platform]} · \`${w.channel}\``).join("\n") : "Not watching anyone yet. Add a channel with `/live watch`.";
}
