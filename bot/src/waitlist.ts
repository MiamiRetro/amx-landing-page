import {
  ButtonBuilder,
  ButtonStyle,
  LabelBuilder,
  MessageFlags,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  type ButtonInteraction,
  type ModalSubmitInteraction,
} from "discord.js";
import type { Funnel } from "./funnel.js";

/**
 * Region waitlist: members whose country none of our partner exchanges accept
 * tell us where they are and what they'd use. Each answer is one
 * `region_waitlist` row in funnel_events, so demand per country can be counted
 * before we pick a partner for it. Nothing here suggests a way around an
 * exchange's own country rules.
 */
export const WAITLIST_BUTTON = "waitlist:open";
export const WAITLIST_MODAL = "waitlist:submit";
const FIELD_COUNTRY = "country";
const FIELD_WANTS = "wants";

export const waitlistButton = (label = "My country isn't listed") =>
  new ButtonBuilder().setCustomId(WAITLIST_BUTTON).setStyle(ButtonStyle.Secondary).setLabel(label).setEmoji("🌍");

export function waitlistModal() {
  return new ModalBuilder()
    .setCustomId(WAITLIST_MODAL)
    .setTitle("Join the region waitlist")
    .addLabelComponents(
      new LabelBuilder()
        .setLabel("Country you live in")
        .setTextInputComponent(new TextInputBuilder().setCustomId(FIELD_COUNTRY).setStyle(TextInputStyle.Short).setMinLength(2).setMaxLength(56).setPlaceholder("e.g. United States").setRequired(true)),
      new LabelBuilder()
        .setLabel("What would you use?")
        .setDescription("Optional: futures, spot, copy trading, signals only...")
        .setTextInputComponent(new TextInputBuilder().setCustomId(FIELD_WANTS).setStyle(TextInputStyle.Short).setMaxLength(100).setRequired(false)),
    );
}

/** Trims and collapses whitespace so "  united   states " and "United States" count together. */
export function cleanCountry(raw: string) {
  return raw.trim().replace(/\s+/g, " ").slice(0, 56);
}

export async function handleWaitlistButton(i: ButtonInteraction) {
  await i.showModal(waitlistModal());
}

export async function handleWaitlistSubmit(i: ModalSubmitInteraction, deps: { funnel: Funnel }) {
  const country = cleanCountry(i.fields.getTextInputValue(FIELD_COUNTRY));
  const wants = i.fields.getTextInputValue(FIELD_WANTS)?.trim().slice(0, 100) || null;
  deps.funnel.record(i.user.id, "region_waitlist", { detail: { country, wants } });
  await i.reply({
    content: [
      "## You're on the list",
      `Thanks. We've noted **${country}**. We're lining up options for regions our partner exchanges don't serve yet, and we'll announce here as soon as there's one for you.`,
      "",
      "Until then, the public channels, YouTube and X are all open to you.",
    ].join("\n"),
    flags: MessageFlags.Ephemeral,
    allowedMentions: { parse: [] },
  });
}
