import assert from "node:assert/strict";
import { test } from "node:test";
import { ChannelType, Collection, PermissionFlagsBits } from "discord.js";
import { LANGS } from "../src/config.js";
import { Giveaways, giveawayText, pick, winnersText } from "../src/rewards/giveaway.js";
import { PERK_DONE, TV_NAME, WelcomePerk } from "../src/rewards/perk.js";
import { linkCard } from "../src/verify/link-card.js";

const DAY = 86_400_000;

function store(init: Record<string, string> = {}, uids: Record<string, number> = {}) {
  const s = new Map(Object.entries(init));
  return {
    s,
    db: {
      getSetting: async (_: string, k: string) => s.get(k) ?? null,
      setSetting: async (_: string, k: string, v: string) => void s.set(k, v),
      deleteSetting: async (_: string, k: string) => void s.delete(k),
      listSettings: async (_: string, p: string) => [...s].filter(([k]) => k.startsWith(p)).map(([key, value]) => ({ key, value })),
      usersWithUids: async (_: string, before: Date) => new Set(Object.entries(uids).filter(([, at]) => at <= +before).map(([id]) => id)),
      uidsOf: async (_: string, id: string) => (id in uids ? [{}] : []),
    } as any,
  };
}

function world(state?: object) {
  const now = Date.now();
  const { s, db } = store(state ? { "giveaway:current": JSON.stringify(state) } : {}, { a: 1, b: 1, late: now + DAY, mod: 1, team: 1, gone: 1 });
  const roles = new Collection<string, any>([["t", { id: "t", name: "Team" }]]);
  const person = (id: string, perms: bigint[] = [], held: string[] = []) =>
    [id, { id, user: { bot: false }, permissions: { has: (p: bigint) => perms.includes(p) }, roles: { cache: new Collection(held.map((r) => [r, roles.get(r)])) } }] as [string, any];
  const people = new Collection<string, any>([person("a"), person("b"), person("late"), person("unlinked"), person("mod", [PermissionFlagsBits.ManageMessages]), person("team", [], ["t"])]);
  const sent: any[] = [];
  const guild: any = {
    id: "g", roles: { cache: roles },
    members: { fetch: async (id?: string) => { if (!id) return people; if (!people.has(id)) throw new Error("unknown"); return people.get(id); } },
    channels: { fetch: async (id: string) => ({ type: ChannelType.GuildText, send: async (m: any) => { sent.push({ id, ...m }); return {}; } }) },
  };
  const groups: any = { groups: [{ name: "Announcements", members: [{ lang: "en", channel_id: "en" }, { lang: "zh", channel_id: "zh" }] }] };
  return { g: new Giveaways({ guild, db, groups, roles: { langOf: (m: any) => (m.id === "b" ? "zh" : "en") } as any }), s, sent, people, state: () => JSON.parse(s.get("giveaway:current")!) };
}

test("every language's giveaway copy fills in and fits", () => {
  const g = { prize: "X".repeat(100), winners: 20, endsAt: 1_800_000_000_000, rules: "r".repeat(300) };
  const ids = Array.from({ length: 20 }, (_, k) => `1${"0".repeat(17)}${k}`);
  for (const lang of LANGS) {
    for (const t of [giveawayText(lang, g), winnersText(lang, g.prize, ids, "<#9>"), linkCard(lang, "<#9>", 30).content]) {
      assert.ok(!/[{}]/.test(t) && t.length <= 2000, `${lang}: ${t.length}`);
    }
    assert.match(giveawayText(lang, g), /<t:1800000000:F>/);
    assert.ok(linkCard(lang, "<#9>", 30).content.length > linkCard(lang, "<#9>").content.length, lang);
  }
});

test("pick returns distinct entries and never more than there are", () => {
  assert.deepEqual(pick(["a", "b", "c"], 2, () => 0), ["a", "b"]);
  assert.equal(new Set(pick(["a", "b", "c"], 9)).size, 3);
});

test("only members linked before it closed are eligible, never staff or people who left", async () => {
  assert.deepEqual((await world().g.eligible(Date.now())).map((m) => m.id), ["a", "b"]);
});

test("draw waits for closing, keeps its result, and redraw never brings someone back", async () => {
  const early = world({ prize: "P", winners: 1, endsAt: Date.now() + DAY });
  assert.match(await early.g.draw(), /Draw after that/);
  assert.equal(early.state().drawn, undefined);
  const w = world({ prize: "P", winners: 1, endsAt: Date.now() - 1000 });
  await w.g.draw();
  const [first] = w.state().drawn;
  assert.match(await w.g.draw(), /Already drawn/);
  assert.deepEqual(w.state().drawn, [first]);
  await w.g.redraw(first);
  const [second] = w.state().drawn;
  assert.notEqual(second, first);
  assert.match(await w.g.redraw(second), /Nobody else/);
});

test("publish pings each winner once, in their own language, then closes the giveaway", async () => {
  const w = world({ prize: "P", winners: 2, endsAt: 1, drawn: ["a", "b"] });
  await w.g.publish();
  assert.deepEqual(w.sent.map((m) => [m.id, m.allowedMentions.users]), [["en", ["a"]], ["zh", ["b"]]]);
  assert.ok(!w.s.has("giveaway:current") && [...w.s.keys()].some((k) => k.startsWith("giveaway:past:")));
});

test("publish refuses when a winner has left, and a second start is refused", async () => {
  const w = world({ prize: "P", winners: 1, endsAt: 1, drawn: ["gone"] });
  assert.match(await w.g.publish(), /left the server/);
  assert.match(await w.g.start({ prize: "Q", winners: 1, days: 7 }), /still open/);
  assert.equal(w.sent.length, 0);
});

function perkWorld(send: () => Promise<unknown> = async () => ({})) {
  const { s, db } = store({ "perk:config": JSON.stringify({ days: 30, channelId: "staff" }) }, { linked: 1 });
  const said: string[] = [];
  const submit = (id: string, tv: string): any => ({ user: { id }, deferReply: async () => {}, editReply: async (t: any) => void said.push(t.content ?? t), fields: { getTextInputValue: () => tv } });
  const guild: any = { id: "g", channels: { fetch: async () => ({ isTextBased: () => true, send }) } };
  return { p: new WelcomePerk(guild, db), s, said, submit };
}

test("the perk is claimed once, only with a linked UID and a plausible TradingView name", async () => {
  const w = perkWorld();
  await w.p.onSubmit(w.submit("stranger", "trader1"));
  await w.p.onSubmit(w.submit("linked", "me@mail.com"));
  assert.ok(![...w.s.keys()].some((k) => k.startsWith("perk:claim:")));
  assert.equal((await w.p.row("linked")).length, 1);
  await w.p.onSubmit(w.submit("linked", "@trader_1"));
  assert.equal(JSON.parse(w.s.get("perk:claim:linked")!).tv, "trader_1");
  assert.equal((await w.p.row("linked")).length, 0);
  await w.p.onSubmit(w.submit("linked", "other"));
  assert.match(w.said.at(-1)!, /already claimed/);
  assert.ok(!TV_NAME.test("a`b"));
});

test("a claim the team never received can be made again", async () => {
  const w = perkWorld(async () => { throw new Error("no access"); });
  await assert.rejects(w.p.onSubmit(w.submit("linked", "trader1")));
  assert.equal((await w.p.row("linked")).length, 1);
});

test("only staff can mark a claim as given", async () => {
  const w = perkWorld();
  await w.p.onSubmit(w.submit("linked", "trader1"));
  const press = (staff: boolean): any => ({ customId: `${PERK_DONE}linked`, user: { id: "x" }, memberPermissions: { has: () => staff }, reply: async () => {}, deferUpdate: async () => {}, editReply: async () => {} });
  await w.p.onDone(press(false));
  assert.equal(JSON.parse(w.s.get("perk:claim:linked")!).doneAt, undefined);
  await w.p.onDone(press(true));
  assert.ok(JSON.parse(w.s.get("perk:claim:linked")!).doneAt);
  assert.match(await w.p.pending(), /No claims waiting/);
});
