import {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, LabelBuilder, MessageFlags, ModalBuilder, PermissionFlagsBits, TextInputBuilder, TextInputStyle,
  type ButtonInteraction, type Guild, type ModalSubmitInteraction,
} from "discord.js";
import type { Db } from "../db/index.js";
import { errInfo, log } from "../log.js";

/**
 * The welcome perk (JT, 22 Dec): a member with a linked UID claims a set number of days of the AlphanumetriX
 * indicator, once. TradingView access is granted by hand, so the bot only collects the TradingView username and queues
 * it for the team in a staff channel. Off until an admin runs `/perk on`.
 */
export const PERK_CLAIM = "perk:claim";
export const PERK_MODAL = "perk:submit";
export const PERK_DONE = "perk:done:";
const FIELD = "tv";
const CONFIG = "perk:config";
const CLAIM = "perk:claim:";
export const TV_NAME = /^[A-Za-z0-9_-]{2,40}$/;

export interface PerkConfig { days: number; channelId: string }
export interface PerkClaim { tv: string; days: number; at: string; doneAt?: string }

export class WelcomePerk {
  constructor(private guild: Guild, private db: Db) {}

  async config(): Promise<PerkConfig | null> {
    const raw = await this.db.getSetting(this.guild.id, CONFIG);
    return raw ? (JSON.parse(raw) as PerkConfig) : null;
  }

  private async claimOf(userId: string): Promise<PerkClaim | null> {
    const raw = await this.db.getSetting(this.guild.id, CLAIM + userId);
    return raw ? (JSON.parse(raw) as PerkClaim) : null;
  }

  async on(days: number, channelId: string): Promise<string> {
    await this.db.setSetting(this.guild.id, CONFIG, JSON.stringify({ days, channelId } satisfies PerkConfig));
    return `Welcome perk on: ${days} days of the indicator. Claims go to <#${channelId}>. Run \`/uid link-card\` again so the pinned card mentions it.`;
  }

  async off(): Promise<string> {
    await this.db.deleteSetting(this.guild.id, CONFIG);
    return "Welcome perk off. Claims already made still need handling. Run `/uid link-card` again to take it off the pinned card.";
  }

  async pending(): Promise<string> {
    const rows = await this.db.listSettings(this.guild.id, CLAIM);
    const open = rows.map((r) => ({ id: r.key.slice(CLAIM.length), ...(JSON.parse(r.value) as PerkClaim) })).filter((c) => !c.doneAt);
    if (!open.length) return `No claims waiting. ${rows.length} handled so far.`;
    return [`**${open.length}** waiting:`, ...open.slice(0, 40).map((c) => `• <@${c.id}> · \`${c.tv}\` · ${c.days} days`)].join("\n");
  }

  /** The claim button, for a linked member who hasn't claimed. Empty when the perk is off. */
  async row(userId: string): Promise<ActionRowBuilder<ButtonBuilder>[]> {
    try {
      const c = await this.config();
      if (!c || (await this.claimOf(userId))) return [];
      return [new ActionRowBuilder<ButtonBuilder>().addComponents(new ButtonBuilder().setCustomId(PERK_CLAIM).setStyle(ButtonStyle.Success).setLabel(`Claim ${c.days} days of the indicator`).setEmoji("🎁"))];
    } catch (e) {
      log.warn("perk row failed", errInfo(e)); // never in the way of the reply it decorates
      return [];
    }
  }

  async onClaim(i: ButtonInteraction) {
    await i.showModal(
      new ModalBuilder().setCustomId(PERK_MODAL).setTitle("Claim your indicator access").addLabelComponents(
        new LabelBuilder().setLabel("TradingView username").setDescription("The name on your TradingView profile, not your email or password")
          .setTextInputComponent(new TextInputBuilder().setCustomId(FIELD).setStyle(TextInputStyle.Short).setMinLength(2).setMaxLength(41).setRequired(true)),
      ),
    );
  }

  async onSubmit(i: ModalSubmitInteraction) {
    await i.deferReply({ flags: MessageFlags.Ephemeral });
    const c = await this.config();
    if (!c) return void (await i.editReply("This offer has ended."));
    if (!(await this.db.uidsOf(this.guild.id, i.user.id)).length) return void (await i.editReply("Link your exchange UID first with `/link`, then claim this."));
    if (await this.claimOf(i.user.id)) return void (await i.editReply("You've already claimed this. Ask in help-desk if the indicator hasn't shown up."));
    const tv = i.fields.getTextInputValue(FIELD).trim().replace(/^@/, "");
    if (!TV_NAME.test(tv)) return void (await i.editReply("That doesn't look like a TradingView username. Copy it from your TradingView profile and try again."));

    const ch = await this.guild.channels.fetch(c.channelId).catch(() => null);
    if (!ch?.isTextBased() || !("send" in ch)) throw new Error("perk claims channel is missing");
    const claim: PerkClaim = { tv, days: c.days, at: new Date().toISOString() };
    await this.db.setSetting(this.guild.id, CLAIM + i.user.id, JSON.stringify(claim));
    try {
      await ch.send({
        content: `🎁 **Indicator access to grant**\n<@${i.user.id}> · TradingView \`${tv}\` · ${c.days} days`,
        components: [new ActionRowBuilder<ButtonBuilder>().addComponents(new ButtonBuilder().setCustomId(PERK_DONE + i.user.id).setStyle(ButtonStyle.Success).setLabel("Access given"))],
        allowedMentions: { parse: [] },
      });
    } catch (e) {
      // The team never saw it, so let the member claim again.
      await this.db.deleteSetting(this.guild.id, CLAIM + i.user.id).catch(() => {});
      throw e;
    }
    await i.editReply(`## Claimed\nThe team will add **${tv}** by hand. Once they do, you'll find AlphanumetriX on TradingView under Indicators, in your invite-only scripts, for ${c.days} days.`);
  }

  async onDone(i: ButtonInteraction) {
    if (!i.memberPermissions?.has(PermissionFlagsBits.ManageMessages)) return void (await i.reply({ content: "Only the team can mark this.", flags: MessageFlags.Ephemeral }));
    await i.deferUpdate();
    const userId = i.customId.slice(PERK_DONE.length);
    const claim = await this.claimOf(userId);
    if (!claim) return;
    const now = Date.now();
    if (!claim.doneAt) await this.db.setSetting(this.guild.id, CLAIM + userId, JSON.stringify({ ...claim, doneAt: new Date(now).toISOString() }));
    const end = Math.floor((now + claim.days * 86_400_000) / 1000);
    await i.editReply({ content: `✅ <@${userId}> · TradingView \`${claim.tv}\` · given by <@${i.user.id}>, ends <t:${end}:D>`, components: [], allowedMentions: { parse: [] } });
  }
}
