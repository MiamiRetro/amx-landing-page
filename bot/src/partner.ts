import { PermissionFlagsBits, type Guild, type GuildMember, type Message } from "discord.js";
import type { Db } from "./db/index.js";
import type { GroupIndex } from "./mirror/groups.js";
import { errInfo, log } from "./log.js";

/**
 * Partner reps (exchange and prop-firm partners) wear their own hoisted role so members can tell they are the real
 * thing. They have what a verified member has, plus they may post in 📢 announcements, in any language's copy, once
 * every 7 days (JT, 7 Dec). Discord has no weekly limit, so the bot keeps it: a second post inside the week is removed
 * before it is mirrored, and the rep gets a DM saying when the next one opens. The mirror translates an accepted post
 * into the other nine languages, like any announcement.
 */
export const PARTNER_ROLE = process.env.PARTNER_ROLE?.trim() || "🤝 Partner";
/** The mirror group whose channels are the 10 announcements channels. */
export const PARTNER_GROUP = "announcements";
export const PARTNER_EVERY_MS = 7 * 24 * 60 * 60_000;
const key = (userId: string) => `partner_post:${userId}`;

/** When the next post opens, or null if a post at `at` is allowed. */
export function nextAllowed(last: number | undefined, at: number, every = PARTNER_EVERY_MS): number | null {
  if (last === undefined || !Number.isFinite(last)) return null;
  return at - last >= every ? null : last + every;
}

export function limitText(next: number, channelId: string): string {
  const t = Math.floor(next / 1000);
  return [
    `Hi! Partner posts in <#${channelId}> are limited to **one per week**, and this week's is already up, so I removed the new one.`,
    `You can post again <t:${t}:R> (<t:${t}:F>). Edits to your current post are fine any time.`,
    "Need something posted sooner? Message the BLKBöX team.",
  ].join("\n");
}

export class PartnerLimit {
  private last = new Map<string, number>();
  /** Messages already decided: the message event and the mirror's hold both ask about the same message. */
  private decided = new Map<string, boolean>();

  constructor(private guild: Guild, private db: Db, private groups: GroupIndex) {}

  /** Reads every rep's last post; run again each minute so a reset from scripts/partner-role.ts takes hold. */
  async load() {
    const last = new Map<string, number>();
    for (const r of await this.db.listSettings(this.guild.id, "partner_post:")) {
      const n = Number(r.value);
      if (Number.isFinite(n)) last.set(r.key.slice("partner_post:".length), n);
    }
    // A post accepted while this ran is kept even if its save hasn't landed yet.
    for (const [id, at] of this.last) if ((last.get(id) ?? 0) < at && Date.now() - at < 60_000) last.set(id, at);
    this.last = last;
  }

  private inAnnouncements(channelId: string) {
    const hit = this.groups.lookup(channelId);
    return !!hit && hit.group.name.toLowerCase() === PARTNER_GROUP;
  }

  /** Holds the partner role and isn't staff: staff post in announcements as often as they like. */
  private isLimited(member: GuildMember) {
    if (member.user.bot) return false;
    if (member.permissions.has(PermissionFlagsBits.ManageMessages) || member.permissions.has(PermissionFlagsBits.Administrator)) return false;
    return member.roles.cache.some((r) => r.name === PARTNER_ROLE);
  }

  /**
   * True when the message is a partner's second post inside the week: it is removed, and the caller must not mirror it.
   * An accepted post starts the rep's week.
   */
  take(m: Message): boolean {
    if (!m.inGuild() || m.guildId !== this.guild.id || m.author.bot || m.webhookId || m.channel.isThread()) return false;
    const seen = this.decided.get(m.id);
    if (seen !== undefined) return seen;
    if (!this.inAnnouncements(m.channelId)) return false;
    const member = m.member ?? this.guild.members.cache.get(m.author.id);
    if (!member || !this.isLimited(member)) return false;
    const next = nextAllowed(this.last.get(m.author.id), m.createdTimestamp);
    const blocked = next !== null;
    this.decided.set(m.id, blocked);
    if (this.decided.size > 500) this.decided.delete(this.decided.keys().next().value!);
    if (blocked) void this.block(m, next);
    else {
      this.last.set(m.author.id, m.createdTimestamp);
      void this.db.setSetting(this.guild.id, key(m.author.id), String(m.createdTimestamp)).catch((e) => log.warn("partner post save failed", errInfo(e)));
      log.info("partner post", { user: m.author.id, channel: m.channelId });
    }
    return blocked;
  }

  private async block(m: Message, next: number) {
    await m.delete().catch((e) => log.warn("partner post delete failed", { id: m.id, ...errInfo(e) }));
    // The removed text goes back to them, so nothing they wrote is lost.
    const copy = m.content ? `\n\nYour message, so you have it:\n>>> ${m.content.slice(0, 1500)}` : "";
    await m.author.send(limitText(next, m.channelId) + copy).catch(() => log.warn("partner limit DM failed", { user: m.author.id }));
    log.info("partner post removed (weekly limit)", { user: m.author.id, channel: m.channelId, next: new Date(next).toISOString() });
  }

  /** Clears a rep's week, e.g. when the team lets them post again early. */
  async reset(userId: string) {
    this.last.delete(userId);
    await this.db.deleteSetting(this.guild.id, key(userId));
  }
}
