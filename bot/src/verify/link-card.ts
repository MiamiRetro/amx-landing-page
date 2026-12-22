import { ActionRowBuilder, ButtonBuilder, ButtonStyle, ChannelType, type Guild } from "discord.js";
import { LANGS, type Lang } from "../config.js";
import type { Db } from "../db/index.js";
import { errInfo, log } from "../log.js";
import type { GroupIndex } from "../mirror/groups.js";
import { fill, PERK_LINE } from "../rewards/copy.js";
import { VERIFY_BUTTON } from "./panel.js";

/**
 * The opt-in card for members who got in before UID checks existed (JT, 22 Dec). They can't see the locked channels'
 * Verify panels, so this puts the same button where they do talk: pinned in every language's general. Linking is a
 * choice with rewards; skipping it costs nobody their access. Posted by hand with `/uid link-card`, never on its own.
 */
type Copy = { title: string; body: string[]; button: string };

/** `{help}` is the language's help-desk. */
export const LINK_CARD: Record<Lang, Copy> = {
  en: {
    title: "🎁 Link your exchange UID",
    body: [
      "Already a member? Connect your exchange UID to your Discord account to enter member giveaways and have your trading count toward VIP tiers.",
      "Press the button, pick your exchange and paste your UID. It takes under a minute.",
      "-# It's optional, and you keep your channels either way. Your UID is an account number, never a password or API key. Questions? {help}",
    ],
    button: "Link my UID",
  },
  zh: {
    title: "🎁 绑定您的交易所 UID",
    body: [
      "已经是会员了？将交易所 UID 绑定到您的 Discord 账户，即可参加会员抽奖活动，您的交易也会计入 VIP 等级。",
      "点击按钮，选择交易所并粘贴您的 UID，不到一分钟即可完成。",
      "-# 绑定完全自愿，不绑定也不会影响您现有的频道。UID 是账户编号，不是密码，也不是 API 密钥。有疑问？{help}",
    ],
    button: "绑定我的 UID",
  },
  ko: {
    title: "🎁 거래소 UID를 연결하세요",
    body: [
      "이미 멤버이신가요? 거래소 UID를 디스코드 계정에 연결하면 멤버 경품 이벤트에 참여할 수 있고, 거래가 VIP 등급에 반영돼요.",
      "버튼을 누르고 거래소를 선택한 뒤 UID를 붙여 넣어 주세요. 1분도 걸리지 않아요.",
      "-# 연결은 선택 사항이며, 연결하지 않아도 지금 채널은 그대로 이용할 수 있어요. UID는 계정 번호이며 비밀번호나 API 키가 아니에요. 문의: {help}",
    ],
    button: "내 UID 연결하기",
  },
  id: {
    title: "🎁 Hubungkan UID exchange kamu",
    body: [
      "Sudah jadi member? Hubungkan UID exchange ke akun Discord kamu untuk ikut giveaway member, dan trading kamu akan dihitung untuk tingkat VIP.",
      "Tekan tombol, pilih exchange, lalu tempel UID kamu. Tidak sampai satu menit.",
      "-# Ini opsional, dan kanalmu tetap terbuka apa pun pilihanmu. UID adalah nomor akun, bukan kata sandi atau API key. Pertanyaan? {help}",
    ],
    button: "Hubungkan UID saya",
  },
  vi: {
    title: "🎁 Liên kết UID sàn của bạn",
    body: [
      "Bạn đã là thành viên? Hãy liên kết UID sàn với tài khoản Discord để tham gia các đợt tặng quà cho thành viên và để giao dịch của bạn được tính vào hạng VIP.",
      "Bấm nút, chọn sàn và dán UID của bạn. Chưa đến một phút.",
      "-# Việc này không bắt buộc, và bạn vẫn giữ nguyên các kênh của mình. UID là số tài khoản, không phải mật khẩu hay API key. Có câu hỏi? {help}",
    ],
    button: "Liên kết UID",
  },
  es: {
    title: "🎁 Vincula tu UID del exchange",
    body: [
      "¿Ya eres miembro? Conecta tu UID del exchange con tu cuenta de Discord para participar en los sorteos para miembros y que tu trading cuente para los niveles VIP.",
      "Pulsa el botón, elige tu exchange y pega tu UID. Tarda menos de un minuto.",
      "-# Es opcional, y conservas tus canales en cualquier caso. El UID es un número de cuenta, nunca una contraseña ni una API key. ¿Preguntas? {help}",
    ],
    button: "Vincular mi UID",
  },
  pt: {
    title: "🎁 Vincule seu UID da corretora",
    body: [
      "Já é membro? Conecte seu UID da corretora à sua conta do Discord para participar dos sorteios para membros e fazer seu trading contar para os níveis VIP.",
      "Toque no botão, escolha sua corretora e cole seu UID. Leva menos de um minuto.",
      "-# É opcional, e você mantém seus canais de qualquer forma. O UID é um número de conta, nunca uma senha ou API key. Dúvidas? {help}",
    ],
    button: "Vincular meu UID",
  },
  tr: {
    title: "🎁 Borsa UID'nizi bağlayın",
    body: [
      "Zaten üye misiniz? Üyelere özel çekilişlere katılmak ve işlemlerinizin VIP seviyelerine sayılması için borsa UID'nizi Discord hesabınıza bağlayın.",
      "Düğmeye basın, borsanızı seçin ve UID'nizi yapıştırın. Bir dakikadan az sürer.",
      "-# İsteğe bağlıdır; bağlamasanız da kanallarınız açık kalır. UID bir hesap numarasıdır; şifre veya API anahtarı değildir. Sorularınız mı var? {help}",
    ],
    button: "UID'mi bağla",
  },
  ru: {
    title: "🎁 Привяжите UID биржи",
    body: [
      "Уже участник? Привяжите UID биржи к своему аккаунту Discord, чтобы участвовать в розыгрышах для участников и чтобы ваша торговля учитывалась в VIP-уровнях.",
      "Нажмите кнопку, выберите биржу и вставьте свой UID. Это займёт меньше минуты.",
      "-# Это необязательно: ваши каналы останутся открыты в любом случае. UID — это номер аккаунта, а не пароль и не API-ключ. Вопросы? {help}",
    ],
    button: "Привязать мой UID",
  },
  ja: {
    title: "🎁 取引所のUIDを連携しましょう",
    body: [
      "すでにメンバーの方へ：取引所のUIDをDiscordアカウントに連携すると、メンバー限定のプレゼント企画に参加でき、あなたの取引がVIPランクの対象になります。",
      "ボタンを押し、取引所を選んでUIDを貼り付けてください。1分もかかりません。",
      "-# 連携は任意です。連携しなくても、今のチャンネルはそのまま使えます。UIDは口座番号で、パスワードやAPIキーではありません。ご質問は {help} へ。",
    ],
    button: "UIDを連携する",
  },
};

/** `perkDays` adds the welcome perk line while that offer is on. */
export function linkCard(lang: Lang, help: string, perkDays?: number) {
  const t = LINK_CARD[lang];
  const [why, how, note] = t.body;
  const perk = perkDays ? [fill(PERK_LINE[lang], { days: String(perkDays) })] : [];
  return {
    content: [`## ${t.title}`, why, ...perk, how, note].join("\n\n").replaceAll("{help}", help),
    // The same button as every Verify panel: members get the link form, anyone not verified yet gets the first-time one.
    components: [new ActionRowBuilder<ButtonBuilder>().addComponents(new ButtonBuilder().setCustomId(VERIFY_BUTTON).setStyle(ButtonStyle.Primary).setLabel(t.button).setEmoji("🔑"))],
  };
}

const msgKey = (lang: Lang) => `link_card:msg:${lang}`;

/** Posts and pins the card in every language's general, replacing the last one. Pings nobody. */
export async function postLinkCards(o: { guild: Guild; db: Db; groups: GroupIndex; perkDays?: number }): Promise<{ posted: Lang[]; unpinned: Lang[] }> {
  const general = o.groups.groups.find((g) => g.name.toLowerCase() === "general");
  if (!general) throw new Error("no general channels are linked");
  const posted: Lang[] = [];
  const unpinned: Lang[] = [];
  for (const lang of LANGS) {
    const id = general.members.find((m) => m.lang === lang)?.channel_id;
    const ch = id ? await o.guild.channels.fetch(id).catch(() => null) : null;
    if (ch?.type !== ChannelType.GuildText) continue;
    const helpId = (await o.db.getSetting(o.guild.id, `support_channel:${lang}`)) ?? (await o.db.getSetting(o.guild.id, "support_channel:en"));
    const sent = await ch.send({ ...linkCard(lang, helpId ? `<#${helpId}>` : "help-desk", o.perkDays), allowedMentions: { parse: [] } })
      .catch((e) => { log.warn("link card send failed", { lang, ...errInfo(e) }); return null; });
    if (!sent) continue;
    await sent.pin().catch((e) => { unpinned.push(lang); log.warn("link card pin failed", { lang, ...errInfo(e) }); });
    const [chId, msgId] = (await o.db.getSetting(o.guild.id, msgKey(lang)))?.split(":") ?? [];
    if (chId && msgId) {
      const old = await o.guild.channels.fetch(chId).catch(() => null);
      if (old?.isTextBased()) await old.messages.delete(msgId).catch(() => {});
    }
    await o.db.setSetting(o.guild.id, msgKey(lang), `${ch.id}:${sent.id}`);
    posted.push(lang);
  }
  log.info("link card posted", { langs: posted, unpinned });
  return { posted, unpinned };
}
