import { randomInt } from "node:crypto";
import { ActionRowBuilder, ButtonBuilder, ButtonStyle, ChannelType, PermissionFlagsBits, type Guild, type GuildMember } from "discord.js";
import { LANGS, type Lang } from "../config.js";
import type { Db } from "../db/index.js";
import { errInfo, log } from "../log.js";
import type { GroupIndex } from "../mirror/groups.js";
import type { LanguageRoles } from "../roles.js";
import { VERIFY_BUTTON } from "../verify/panel.js";
import { fill, GIVEAWAY } from "./copy.js";

/**
 * Giveaways for members with a linked exchange UID (JT, 22 Dec). Everyone linked before the closing time is entered,
 * once each: trading more, or linking more UIDs, never adds a chance. Admins run every step by hand:
 *
 *   /giveaway start    posts it in every language's announcements
 *   /giveaway draw     after it closes, picks winners and shows them to the admin only
 *   /giveaway redraw   swaps out a winner who can't take the prize
 *   /giveaway publish  announces the winners and closes the giveaway
 *
 * One giveaway runs at a time. Staff can't win.
 */
const CURRENT = "giveaway:current";
const PAST = "giveaway:past:";
const ROLES_KEY = "giveaway:exclude_roles";
export const DEFAULT_EXCLUDED = "Team,Admin,Moderators,Partner";

export interface GiveawayState {
  prize: string;
  winners: number;
  endsAt: number;
  rules?: string;
  /** Picked and not yet announced. */
  drawn?: string[];
  /** Winners swapped out by redraw: never picked again for this giveaway. */
  skipped?: string[];
}

/** `n` distinct entries, each equally likely. */
export function pick<T>(from: T[], n: number, rand: (max: number) => number = randomInt): T[] {
  const pool = [...from];
  const out: T[] = [];
  while (out.length < n && pool.length) out.push(pool.splice(rand(pool.length), 1)[0]);
  return out;
}

const stamp = (at: number, style = "F") => `<t:${Math.floor(at / 1000)}:${style}>`;

export function giveawayText(lang: Lang, g: GiveawayState): string {
  const t = GIVEAWAY[lang];
  const body = [`## ${t.title}`, ...t.body, ...(g.rules ? [`-# ${g.rules}`] : [])].join("\n\n");
  return fill(body, { date: stamp(g.endsAt), n: String(g.winners), prize: g.prize });
}

export function winnersText(lang: Lang, prize: string, ids: string[], help: string): string {
  const t = GIVEAWAY[lang];
  return fill([`## ${t.winners}`, t.thanks].join("\n\n"), { winners: ids.map((id) => `<@${id}>`).join(", "), help, prize });
}

export class Giveaways {
  constructor(private o: { guild: Guild; db: Db; groups: GroupIndex; roles: LanguageRoles }) {}

  private get id() { return this.o.guild.id; }

  private async current(): Promise<GiveawayState | null> {
    const raw = await this.o.db.getSetting(this.id, CURRENT);
    return raw ? (JSON.parse(raw) as GiveawayState) : null;
  }

  private save(g: GiveawayState) {
    return this.o.db.setSetting(this.id, CURRENT, JSON.stringify(g));
  }

  private async excludedRoles(): Promise<Set<string>> {
    const names = ((await this.o.db.getSetting(this.id, ROLES_KEY)) ?? DEFAULT_EXCLUDED).split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
    return new Set(this.o.guild.roles.cache.filter((r) => names.includes(r.name.toLowerCase())).map((r) => r.id));
  }

  /** Members in the server whose first UID was linked by `before`, without bots and staff. */
  async eligible(before: number): Promise<GuildMember[]> {
    const [linked, members, excluded] = await Promise.all([this.o.db.usersWithUids(this.id, new Date(before)), this.o.guild.members.fetch(), this.excludedRoles()]);
    return [...members.values()].filter(
      (m) => !m.user.bot && linked.has(m.id) && !m.permissions.has(PermissionFlagsBits.Administrator) && !m.permissions.has(PermissionFlagsBits.ManageMessages) && !m.roles.cache.some((r) => excluded.has(r.id)),
    );
  }

  private async postAll(build: (lang: Lang, help: string) => { content: string; users?: string[]; button?: boolean }): Promise<Lang[]> {
    const g = this.o.groups.groups.find((x) => x.name.toLowerCase() === "announcements");
    if (!g) throw new Error("no announcements channels are linked");
    const fallback = await this.o.db.getSetting(this.id, "support_channel:en");
    const posted: Lang[] = [];
    for (const lang of LANGS) {
      const chId = g.members.find((m) => m.lang === lang)?.channel_id;
      const ch = chId ? await this.o.guild.channels.fetch(chId).catch(() => null) : null;
      if (ch?.type !== ChannelType.GuildText && ch?.type !== ChannelType.GuildAnnouncement) continue;
      const helpId = (await this.o.db.getSetting(this.id, `support_channel:${lang}`)) ?? fallback;
      const { content, users = [], button } = build(lang, helpId ? `<#${helpId}>` : "help-desk");
      const components = button
        ? [new ActionRowBuilder<ButtonBuilder>().addComponents(new ButtonBuilder().setCustomId(VERIFY_BUTTON).setStyle(ButtonStyle.Primary).setLabel(GIVEAWAY[lang].button).setEmoji("🔑"))]
        : [];
      const sent = await ch.send({ content, components, allowedMentions: { users } }).catch((e) => { log.warn("giveaway post failed", { lang, ...errInfo(e) }); return null; });
      if (sent) posted.push(lang);
    }
    return posted;
  }

  async start(a: { prize: string; winners: number; days: number; rules?: string | null }): Promise<string> {
    const running = await this.current();
    if (running) return `**${running.prize}** is still open. Publish or cancel it first.`;
    const g: GiveawayState = { prize: a.prize.trim(), winners: a.winners, endsAt: Date.now() + a.days * 86_400_000, ...(a.rules ? { rules: a.rules.trim() } : {}) };
    // Saved first: a second /giveaway start while this one is posting is refused rather than posted twice.
    await this.save(g);
    const posted = await this.postAll((lang) => ({ content: giveawayText(lang, g), button: true })).catch(async (e) => { await this.o.db.deleteSetting(this.id, CURRENT); throw e; });
    if (!posted.length) {
      await this.o.db.deleteSetting(this.id, CURRENT);
      return "Nothing could be posted, so no giveaway was started.";
    }
    const missed = LANGS.filter((l) => !posted.includes(l));
    return `Started **${g.prize}**. It closes ${stamp(g.endsAt)}. Posted in ${posted.length} languages${missed.length ? ` (not ${missed.join(", ")})` : ""}. Run \`/giveaway draw\` after it closes.`;
  }

  async status(): Promise<string> {
    const g = await this.current();
    const n = (await this.eligible(Math.min(Date.now(), g?.endsAt ?? Date.now()))).length;
    const roles = [...(await this.excludedRoles())].map((r) => this.o.guild.roles.cache.get(r)?.name).join(", ");
    return [
      g ? `**${g.prize}** · ${g.winners} winner${g.winners === 1 ? "" : "s"} · closes ${stamp(g.endsAt)}` : "No giveaway is running.",
      g?.drawn ? `Drawn, not announced: ${g.drawn.map((id) => `<@${id}>`).join(", ")}` : "",
      `**${n}** linked members are eligible right now.`,
      `-# Can't win: anyone with Administrator or Manage Messages${roles ? `, and these roles: ${roles}` : ""}.`,
    ].filter(Boolean).join("\n");
  }

  async draw(): Promise<string> {
    const g = await this.current();
    if (!g) return "No giveaway is running.";
    if (g.drawn) return `Already drawn: ${g.drawn.map((id) => `<@${id}>`).join(", ")}. Use \`/giveaway redraw\` to swap one, or \`/giveaway publish\` to announce them.`;
    if (Date.now() < g.endsAt) return `It closes ${stamp(g.endsAt)}. Draw after that.`;
    const pool = await this.eligible(g.endsAt);
    if (!pool.length) return "Nobody is eligible, so there is nothing to draw.";
    g.drawn = pick(pool.map((m) => m.id), g.winners);
    await this.save(g);
    log.info("giveaway drawn", { prize: g.prize, entries: pool.length, winners: g.drawn });
    return [`**${g.prize}**: ${g.drawn.map((id) => `<@${id}>`).join(", ")}`, `-# From ${pool.length} entries. Only you can see this. \`/giveaway publish\` announces it.`].join("\n");
  }

  async redraw(userId: string): Promise<string> {
    const g = await this.current();
    if (!g?.drawn) return "Nothing has been drawn yet.";
    if (!g.drawn.includes(userId)) return `<@${userId}> isn't one of the winners.`;
    const out = new Set([...g.drawn, ...(g.skipped ?? [])]);
    const [next] = pick((await this.eligible(g.endsAt)).map((m) => m.id).filter((id) => !out.has(id)), 1);
    if (!next) return "Nobody else is eligible, so the winners stay as they are.";
    g.drawn = g.drawn.map((id) => (id === userId ? next : id));
    g.skipped = [...(g.skipped ?? []), userId];
    await this.save(g);
    log.info("giveaway redrawn", { prize: g.prize, out: userId, in: next });
    return `<@${next}> replaces <@${userId}>.`;
  }

  async publish(): Promise<string> {
    const g = await this.current();
    if (!g?.drawn) return "Draw the winners first with `/giveaway draw`.";
    const drawn = g.drawn;
    const lang = new Map<string, Lang>();
    for (const id of drawn) {
      const m = await this.o.guild.members.fetch(id).catch(() => null);
      if (!m) return `<@${id}> has left the server. Run \`/giveaway redraw\` for them first.`;
      lang.set(id, this.o.roles.langOf(m) ?? "en");
    }
    // Every language names all the winners, but each winner is pinged once, in their own language.
    const posted = await this.postAll((l, help) => ({ content: winnersText(l, g.prize, drawn, help), users: drawn.filter((id) => lang.get(id) === l) }));
    if (!posted.length) return "Nothing could be posted. The winners are saved, so try again.";
    await this.o.db.setSetting(this.id, PAST + Date.now(), JSON.stringify(g));
    await this.o.db.deleteSetting(this.id, CURRENT);
    return `Announced in ${posted.length} languages.`;
  }

  async cancel(): Promise<string> {
    const g = await this.current();
    if (!g) return "No giveaway is running.";
    await this.o.db.deleteSetting(this.id, CURRENT);
    return `Cancelled **${g.prize}**. Its posts stay up until you delete them.`;
  }
}
