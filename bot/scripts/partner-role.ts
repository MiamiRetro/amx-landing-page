/**
 * Sets up the partner rep role (JT, 7 Dec): a hoisted, coloured role that adds posting in every 📢 announcements
 * channel to what the rep's verified member roles already give. The bot keeps the once-a-week limit (src/partner.ts).
 *
 *   railway run -e test npx tsx scripts/partner-role.ts              # dry run
 *   railway run -e test npx tsx scripts/partner-role.ts --apply      # create/update the role and the 10 overwrites
 *   ... --apply --user <discord id>                                   # also give someone the role
 *   ... --apply --reset <discord id>                                  # let a rep post again now
 *
 * PARTNER_ROLE names the role (default "🤝 Partner"); --rename "<old name>" renames an existing one to it.
 */
import { OverwriteType, type Role } from "discord.js";
import { connect } from "../src/lib/client.js";
import { Db } from "../src/db/index.js";
import { PARTNER_GROUP, PARTNER_ROLE } from "../src/partner.js";

const COLOR = 0xe879f9; // fuchsia: apart from the VIP metals, the cyan bot role and staff colours

const arg = (name: string) => {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
};

async function main() {
  const apply = process.argv.includes("--apply");
  const { client, guild } = await connect();
  const db = new Db();
  try {
    const me = guild.members.me!;
    let role: Role | undefined = guild.roles.cache.find((r) => r.name === PARTNER_ROLE) ?? guild.roles.cache.find((r) => r.name === arg("--rename"));
    // Just under the bot roles, above the VIP tiers and Members, so the rep shows in their own section in the partner colour.
    const anchor = guild.roles.cache.find((r) => r.name === "Bots" && r.position < me.roles.highest.position) ?? me.roles.highest;
    if (!role) {
      console.log(`create role ${PARTNER_ROLE} (hoisted, #${COLOR.toString(16)}, no server permissions) under ${anchor.name}`);
      if (apply) role = await guild.roles.create({ name: PARTNER_ROLE, color: COLOR, hoist: true, mentionable: false, permissions: [], reason: "Partner reps (JT)" });
    } else {
      console.log(`role ${role.name} exists (position ${role.position}, hoist ${role.hoist}, colour #${role.color.toString(16)})`);
      if (apply) role = await role.edit({ name: PARTNER_ROLE, color: COLOR, hoist: true, mentionable: false, permissions: [], reason: "Partner reps (JT)" });
    }
    if (role && apply && role.position !== anchor.position - 1) {
      await role.setPosition(anchor.position - 1, { reason: "Partner reps sit under the bot roles" });
      console.log(`  moved under ${anchor.name}`);
    }

    const groups = await db.loadGroups(guild.id);
    const group = groups.find((g) => g.name.toLowerCase() === PARTNER_GROUP);
    if (!group) throw new Error(`no "${PARTNER_GROUP}" mirror group on this server`);
    for (const m of group.members) {
      const ch = guild.channels.cache.get(m.channel_id);
      if (!ch || !("permissionOverwrites" in ch)) { console.log(`  ! missing channel ${m.channel_id} (${m.lang})`); continue; }
      // Post only, no View: like Certified Analysts, a rep sees the announcements of their own language through their
      // language and member roles, and the mirror carries the post into the other nine. No @everyone pings, no threads.
      console.log(`  #${ch.name} (${m.lang}): ${PARTNER_ROLE} + send, embed, attach`);
      if (apply && role) await ch.permissionOverwrites.create(role, { ViewChannel: null, ReadMessageHistory: true, SendMessages: true, EmbedLinks: true, AttachFiles: true }, { type: OverwriteType.Role, reason: "Partner reps post announcements once a week" });
    }

    const user = arg("--user");
    if (user) {
      const member = await guild.members.fetch(user).catch(() => null);
      if (!member) console.log(`  ! no member ${user}`);
      else {
        console.log(`give ${member.user.tag} ${PARTNER_ROLE}${member.roles.cache.some((r) => r.name.endsWith(" Member")) ? "" : " (note: not verified yet, so only announcements opens to them)"}`);
        if (apply && role) await member.roles.add(role, "Partner rep (JT)");
      }
    }
    const reset = arg("--reset");
    if (reset) {
      console.log(`reset weekly limit for ${reset} (the bot picks it up within a minute)`);
      if (apply) await db.deleteSetting(guild.id, `partner_post:${reset}`);
    }
    if (!apply) console.log("\nDry run. Add --apply to make these changes.");
  } finally {
    await client.destroy();
  }
}
main().catch((e) => { console.error(e); process.exit(1); });
