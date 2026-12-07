import { ChannelType, type Guild } from "discord.js";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { LANGS, type Lang } from "./config.js";
import type { Db } from "./db/index.js";
import type { GroupIndex } from "./mirror/groups.js";
import { errInfo, log } from "./log.js";

/**
 * The weekly reminder in every language's general (JT, 7 Dec): switch on "Show All Channels" (Discord sometimes
 * shows only suggested channels), and a calm aside that the team never DMs first, so a DM from "staff" is most likely
 * an impersonator. Text and infographic per language in assets/announce/weekly.json and weekly-<lang>.png
 * (render.mjs draws them). Each week's post replaces the last one, so general never collects old copies.
 *
 * General, not announcements: it is where members are, it's the first channel even with only suggested channels
 * showing, and announcements is followed by notification roles we'd rather not spend on a reminder. No ping.
 *
 * Due every Monday 13:00 UTC (20:00 Bangkok); WEEKLY_TIP_AT=<weekday 0-6>@<HH:MM> in UTC moves it, WEEKLY_TIP=off stops it.
 * A missed slot (bot down, or the first start) posts as soon as the bot is up. State: settings weekly_tip:*.
 */
// assets/ sits one level above both src and dist, so dev and the built bot read the same files.
const ANNOUNCE = join(dirname(fileURLToPath(import.meta.url)), "..", "assets", "announce");
const TEXT = JSON.parse(readFileSync(join(ANNOUNCE, "weekly.json"), "utf8")) as Record<Lang, { text: string[] }>;
/** Help-desk name in bold, when no help-desk is known for the language. */
const HELP_NAME: Record<Lang, string> = {
  en: "help-desk", zh: "帮助台", ko: "도움말", id: "bantuan", vi: "hỗ-trợ", es: "ayuda", pt: "ajuda", tr: "yardım", ru: "помощь", ja: "ヘルプ",
};
const LAST_KEY = "weekly_tip:last";
const msgKey = (lang: Lang) => `weekly_tip:msg:${lang}`;

/** Parses WEEKLY_TIP_AT ("1@13:00" = Monday 13:00 UTC). */
export function parseSlot(raw: string | undefined): { day: number; minute: number } {
  const m = raw?.trim().match(/^([0-6])@(\d{1,2}):(\d{2})$/);
  if (!m || Number(m[2]) > 23 || Number(m[3]) > 59) return { day: 1, minute: 13 * 60 };
  return { day: Number(m[1]), minute: Number(m[2]) * 60 + Number(m[3]) };
}

/** The latest weekly slot at or before `now` (ms, UTC). */
export function lastSlot(now: number, slot: { day: number; minute: number }): number {
  const d = new Date(now);
  const midnight = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
  let at = midnight + ((slot.day - d.getUTCDay() + 7) % 7) * 86_400_000 + slot.minute * 60_000;
  while (at > now) at -= 7 * 86_400_000;
  return at;
}

export function tipText(lang: Lang, help: string): string {
  return TEXT[lang].text.join("\n\n").replaceAll("{help}", help);
}

export class WeeklyTip {
  private slot = parseSlot(process.env.WEEKLY_TIP_AT);
  private busy = false;

  constructor(private guild: Guild, private db: Db, private groups: GroupIndex) {}

  start() {
    const tick = () => void this.tick().catch((e) => log.warn("weekly tip failed", errInfo(e)));
    tick();
    setInterval(tick, 10 * 60_000).unref();
  }

  private async tick() {
    if (this.busy) return;
    const due = lastSlot(Date.now(), this.slot);
    const last = Number((await this.db.getSetting(this.guild.id, LAST_KEY)) ?? 0);
    if (last >= due) return;
    this.busy = true;
    try {
      // Saved first, so a crash halfway never posts the week twice.
      await this.db.setSetting(this.guild.id, LAST_KEY, String(Date.now()));
      await this.post();
    } finally {
      this.busy = false;
    }
  }

  /** Posts this week's reminder in every language's general and removes last week's. */
  async post() {
    const general = this.groups.groups.find((g) => g.name.toLowerCase() === "general");
    if (!general) return log.warn("weekly tip: no general group");
    const posted: string[] = [];
    for (const lang of LANGS) {
      const id = general.members.find((m) => m.lang === lang)?.channel_id;
      const ch = id ? await this.guild.channels.fetch(id).catch(() => null) : null;
      if (ch?.type !== ChannelType.GuildText) continue;
      const helpId = (await this.db.getSetting(this.guild.id, `support_channel:${lang}`)) ?? (await this.db.getSetting(this.guild.id, "support_channel:en"));
      const content = tipText(lang, helpId ? `<#${helpId}>` : `**${HELP_NAME[lang]}**`);
      const file = { attachment: join(ANNOUNCE, `weekly-${lang}.png`), name: `weekly-${lang}.png` };
      const sent = await ch.send({ content, files: [file], allowedMentions: { parse: [] } })
        .catch(() => ch.send({ content, allowedMentions: { parse: [] } }))
        .catch((e) => { log.warn("weekly tip send failed", { lang, ...errInfo(e) }); return null; });
      if (!sent) continue;
      const prev = await this.db.getSetting(this.guild.id, msgKey(lang));
      if (prev) {
        const [chId, msgId] = prev.split(":");
        const old = await this.guild.channels.fetch(chId).catch(() => null);
        if (old?.isTextBased()) await old.messages.delete(msgId).catch(() => {});
      }
      await this.db.setSetting(this.guild.id, msgKey(lang), `${ch.id}:${sent.id}`);
      posted.push(lang);
    }
    log.info("weekly tip posted", { langs: posted });
  }
}
