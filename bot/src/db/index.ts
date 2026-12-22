import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { config, type Lang } from "../config.js";
import type { ExchangeId } from "../verify/types.js";

export interface GroupMember {
  channel_id: string;
  group_id: string;
  lang: Lang;
  webhook_id: string | null;
  webhook_token: string | null;
  last_seen_message_id: string | null;
}

export interface Group {
  id: string;
  guild_id: string;
  name: string;
  paused: boolean;
  members: GroupMember[];
}

export interface Verification {
  guild_id: string;
  discord_user_id: string;
  exchange: ExchangeId;
  uid: string;
  detail: Record<string, unknown> | null;
  verified_at: string;
}

/** One linked exchange UID. A member can hold several, across and within exchanges. */
export interface MemberUid {
  guild_id: string;
  discord_user_id: string;
  exchange: ExchangeId;
  uid: string;
  detail: Record<string, unknown> | null;
  added_at: string;
}

export interface MapRow {
  source_message_id: string;
  source_channel_id: string;
  target_channel_id: string;
  mirror_message_id: string;
  lang: Lang;
  /** Forum mirrors only: the thread holding the original, and the thread holding this copy. */
  source_thread_id?: string | null;
  target_thread_id?: string | null;
}

function unwrap<T>(r: { data: T | null; error: { message: string } | null }, what: string): T {
  if (r.error) throw new Error(`${what}: ${r.error.message}`);
  return r.data as T;
}

export class Db {
  readonly sb: SupabaseClient;

  constructor(sb?: SupabaseClient) {
    this.sb = sb ?? createClient(config.supabaseUrl(), config.supabaseServiceKey(), { auth: { persistSession: false } });
  }

  async loadGroups(guildId: string): Promise<Group[]> {
    const groups = unwrap(await this.sb.from("channel_groups").select("*").eq("guild_id", guildId), "load groups") as Omit<Group, "members">[];
    if (groups.length === 0) return [];
    const members = unwrap(
      await this.sb.from("channel_group_members").select("*").in("group_id", groups.map((g) => g.id)),
      "load group members",
    ) as GroupMember[];
    return groups.map((g) => ({ ...g, members: members.filter((m) => m.group_id === g.id) }));
  }

  async createGroup(guildId: string, name: string): Promise<string> {
    const row = unwrap(await this.sb.from("channel_groups").insert({ guild_id: guildId, name }).select("id").single(), "create group") as { id: string };
    return row.id;
  }

  async findGroupByName(guildId: string, name: string): Promise<string | null> {
    const r = await this.sb.from("channel_groups").select("id").eq("guild_id", guildId).eq("name", name).maybeSingle();
    if (r.error) throw new Error(`find group: ${r.error.message}`);
    return r.data?.id ?? null;
  }

  async upsertMember(m: Omit<GroupMember, "last_seen_message_id"> & { last_seen_message_id?: string | null }) {
    unwrap(await this.sb.from("channel_group_members").upsert(m, { onConflict: "channel_id" }), "upsert member");
  }

  async removeMember(channelId: string) {
    unwrap(await this.sb.from("channel_group_members").delete().eq("channel_id", channelId), "remove member");
  }

  async setPaused(groupId: string | null, guildId: string, paused: boolean) {
    const q = this.sb.from("channel_groups").update({ paused }).eq("guild_id", guildId);
    unwrap(await (groupId ? q.eq("id", groupId) : q), "set paused");
  }

  async setLastSeen(channelId: string, messageId: string) {
    unwrap(await this.sb.from("channel_group_members").update({ last_seen_message_id: messageId }).eq("channel_id", channelId), "set last seen");
  }

  async insertMap(rows: MapRow[]) {
    if (rows.length === 0) return;
    unwrap(await this.sb.from("message_map").upsert(rows, { onConflict: "source_message_id,target_channel_id" }), "insert map");
  }

  /** All mirrors of a source message. */
  async mirrorsOf(sourceMessageId: string): Promise<MapRow[]> {
    return unwrap(await this.sb.from("message_map").select("*").eq("source_message_id", sourceMessageId), "mirrors of") as MapRow[];
  }

  /** The source row for a mirror message, if the id is a mirror. */
  async sourceOf(mirrorMessageId: string): Promise<MapRow | null> {
    const r = await this.sb.from("message_map").select("*").eq("mirror_message_id", mirrorMessageId).maybeSingle();
    if (r.error) throw new Error(`source of: ${r.error.message}`);
    return (r.data as MapRow | null) ?? null;
  }

  /** Every forum mirror row, for the daily edit/delete sync. */
  async forumRows(): Promise<MapRow[]> {
    const out: MapRow[] = [];
    for (let from = 0; ; from += 1000) {
      const page = unwrap(await this.sb.from("message_map").select("*").not("source_thread_id", "is", null).range(from, from + 999), "forum rows") as MapRow[];
      out.push(...page);
      if (page.length < 1000) return out;
    }
  }

  async deleteMap(sourceMessageId: string) {
    unwrap(await this.sb.from("message_map").delete().eq("source_message_id", sourceMessageId), "delete map");
  }

  async cacheGet(hashes: string[], lang: Lang): Promise<Map<string, string>> {
    if (hashes.length === 0) return new Map();
    const rows = unwrap(await this.sb.from("translation_cache").select("hash,text").eq("lang", lang).in("hash", hashes), "cache get") as { hash: string; text: string }[];
    return new Map(rows.map((r) => [r.hash, r.text]));
  }

  async cachePut(rows: { hash: string; lang: Lang; text: string; provider: string }[]) {
    if (rows.length === 0) return;
    unwrap(await this.sb.from("translation_cache").upsert(rows, { onConflict: "hash,lang" }), "cache put");
  }

  async glossary(guildId: string): Promise<{ term: string; note: string | null }[]> {
    return unwrap(await this.sb.from("glossary").select("term,note").eq("guild_id", guildId).order("term"), "glossary") as { term: string; note: string | null }[];
  }

  async glossaryAdd(guildId: string, term: string, note: string | null) {
    unwrap(await this.sb.from("glossary").upsert({ guild_id: guildId, term, note }, { onConflict: "guild_id,term" }), "glossary add");
  }

  async glossaryRemove(guildId: string, term: string) {
    unwrap(await this.sb.from("glossary").delete().eq("guild_id", guildId).eq("term", term), "glossary remove");
  }

  async getSetting(guildId: string, key: string): Promise<string | null> {
    const r = await this.sb.from("settings").select("value").eq("guild_id", guildId).eq("key", key).maybeSingle();
    if (r.error) throw new Error(`get setting: ${r.error.message}`);
    return r.data?.value ?? null;
  }

  async setSetting(guildId: string, key: string, value: string) {
    unwrap(await this.sb.from("settings").upsert({ guild_id: guildId, key, value }, { onConflict: "guild_id,key" }), "set setting");
  }

  /** Every setting whose key starts with `prefix`, e.g. all learned FAQ entries. */
  async listSettings(guildId: string, prefix: string): Promise<{ key: string; value: string }[]> {
    const r = await this.sb.from("settings").select("key, value").eq("guild_id", guildId).like("key", `${prefix}%`);
    if (r.error) throw new Error(`list settings: ${r.error.message}`);
    return (r.data ?? []) as { key: string; value: string }[];
  }

  async deleteSetting(guildId: string, key: string) {
    unwrap(await this.sb.from("settings").delete().eq("guild_id", guildId).eq("key", key), "delete setting");
  }

  async getLangPref(guildId: string, userId: string): Promise<Lang | null> {
    const r = await this.sb.from("language_prefs").select("lang").eq("guild_id", guildId).eq("user_id", userId).maybeSingle();
    if (r.error) throw new Error(`get lang pref: ${r.error.message}`);
    return (r.data?.lang as Lang | undefined) ?? null;
  }

  async setLangPref(guildId: string, userId: string, lang: Lang) {
    unwrap(await this.sb.from("language_prefs").upsert({ guild_id: guildId, user_id: userId, lang, updated_at: new Date().toISOString() }, { onConflict: "guild_id,user_id" }), "set lang pref");
  }

  // Verification ------------------------------------------------------------

  async getVerification(guildId: string, userId: string): Promise<Verification | null> {
    const r = await this.sb.from("verifications").select("*").eq("guild_id", guildId).eq("discord_user_id", userId).maybeSingle();
    if (r.error) throw new Error(`get verification: ${r.error.message}`);
    return (r.data as Verification | null) ?? null;
  }

  /**
   * Who, if anyone, already holds this UID. Used to refuse shared UIDs. Looks at
   * every linked UID, not only the one each member verified with.
   */
  async verificationByUid(exchange: ExchangeId, uid: string): Promise<Verification | null> {
    const r = await this.sb.from("member_uids").select("*").eq("exchange", exchange).eq("uid", uid).maybeSingle();
    if (r.error) throw new Error(`verification by uid: ${r.error.message}`);
    const row = r.data as MemberUid | null;
    return row ? { guild_id: row.guild_id, discord_user_id: row.discord_user_id, exchange: row.exchange, uid: row.uid, detail: row.detail, verified_at: row.added_at } : null;
  }

  /** Every UID a member has linked, oldest first. */
  async uidsOf(guildId: string, userId: string): Promise<MemberUid[]> {
    const r = await this.sb.from("member_uids").select("*").eq("guild_id", guildId).eq("discord_user_id", userId).order("added_at");
    if (r.error) throw new Error(`uids of member: ${r.error.message}`);
    return (r.data as MemberUid[] | null) ?? [];
  }

  /** Everyone in this guild with at least one UID on file, or on file by `before`. */
  async usersWithUids(guildId: string, before = new Date()): Promise<Set<string>> {
    const out = new Set<string>();
    for (let from = 0; ; from += 1000) {
      const r = await this.sb.from("member_uids").select("discord_user_id").eq("guild_id", guildId).lte("added_at", before.toISOString()).order("exchange").order("uid").range(from, from + 999);
      if (r.error) throw new Error(`users with uids: ${r.error.message}`);
      for (const row of r.data ?? []) out.add((row as { discord_user_id: string }).discord_user_id);
      if ((r.data ?? []).length < 1000) return out;
    }
  }

  /**
   * Links one more UID to a member. A member with no verification row yet (let
   * in before the bot, or by hand) gets this one as their verification; the
   * trigger copies it into member_uids.
   */
  async addUid(v: Omit<MemberUid, "added_at">) {
    const primary = await this.getVerification(v.guild_id, v.discord_user_id);
    if (!primary) return this.saveVerification({ guild_id: v.guild_id, discord_user_id: v.discord_user_id, exchange: v.exchange, uid: v.uid, detail: v.detail });
    unwrap(await this.sb.from("member_uids").upsert({ ...v, added_at: new Date().toISOString() }, { onConflict: "exchange,uid" }), "add uid");
  }

  /** Takes a UID off whoever holds it, so the app's say-so can move it to someone else. */
  async releaseUid(exchange: ExchangeId, uid: string) {
    unwrap(await this.sb.from("verifications").delete().eq("exchange", exchange).eq("uid", uid), "release uid");
    unwrap(await this.sb.from("member_uids").delete().eq("exchange", exchange).eq("uid", uid), "release uid");
  }

  async saveVerification(v: Omit<Verification, "verified_at">) {
    unwrap(await this.sb.from("verifications").upsert({ ...v, verified_at: new Date().toISOString() }, { onConflict: "guild_id,discord_user_id" }), "save verification");
  }

  async removeVerification(guildId: string, userId: string) {
    unwrap(await this.sb.from("verifications").delete().eq("guild_id", guildId).eq("discord_user_id", userId), "remove verification");
  }

  async logAttempt(row: { guild_id: string; discord_user_id: string; exchange: string; uid: string; outcome: string; ms: number; error?: string }) {
    const r = await this.sb.from("verification_attempts").insert(row);
    if (r.error) console.error("verification attempt log failed:", r.error.message);
  }

  /** Attempts by this member since `since`, for the rate limit. */
  async attemptsSince(guildId: string, userId: string, since: Date): Promise<number> {
    const r = await this.sb
      .from("verification_attempts")
      .select("id", { count: "exact", head: true })
      .eq("guild_id", guildId)
      .eq("discord_user_id", userId)
      .gte("at", since.toISOString());
    if (r.error) throw new Error(`attempts since: ${r.error.message}`);
    return r.count ?? 0;
  }

  async logUsage(row: { provider: string; input_tokens: number; cached_tokens: number; cache_creation_tokens: number; output_tokens: number; segments: number; ms: number; ok: boolean }) {
    const r = await this.sb.from("usage_log").insert(row);
    if (r.error) console.error("usage log failed:", r.error.message);
  }

  /** `cacheCreation` bills at 1.25x base input and `cached` at 0.1x, so they stay separate. */
  async usageToday(): Promise<{ requests: number; input: number; cached: number; cacheCreation: number; output: number }> {
    const since = new Date(Date.now() - 86_400_000).toISOString();
    const rows = unwrap(await this.sb.from("usage_log").select("input_tokens,cached_tokens,cache_creation_tokens,output_tokens").gte("at", since), "usage today") as { input_tokens: number; cached_tokens: number; cache_creation_tokens: number; output_tokens: number }[];
    return rows.reduce(
      (a, r) => ({
        requests: a.requests + 1,
        input: a.input + r.input_tokens,
        cached: a.cached + r.cached_tokens,
        cacheCreation: a.cacheCreation + r.cache_creation_tokens,
        output: a.output + r.output_tokens,
      }),
      { requests: 0, input: 0, cached: 0, cacheCreation: 0, output: 0 },
    );
  }
}
