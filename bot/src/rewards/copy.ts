import type { Lang } from "../config.js";

/**
 * Public copy for the linked-member rewards. Placeholders: `{prize}` as typed by the admin, `{date}` a Discord
 * timestamp in each reader's own time zone, `{n}` a count, `{days}` the perk's length, `{winners}` mentions.
 */
export const GIVEAWAY: Record<Lang, { title: string; body: string[]; winners: string; thanks: string; button: string }> = {
  en: {
    title: "🎁 Member giveaway: {prize}",
    body: [
      "Every member with a linked exchange UID is entered automatically, one entry each.",
      "Not linked yet? Press the button, pick your exchange and paste your UID before {date}.",
      "Winners drawn: {n}",
    ],
    winners: "🎉 Giveaway winners: {prize}",
    thanks: "Congratulations {winners}! Open a thread in {help} to claim your prize. We never DM you first.",
    button: "Link my UID",
  },
  zh: {
    title: "🎁 会员抽奖：{prize}",
    body: [
      "所有已绑定交易所 UID 的会员都会自动参加，每人一次机会。",
      "还没有绑定？请在 {date} 前点击按钮，选择交易所并粘贴您的 UID。",
      "中奖名额：{n}",
    ],
    winners: "🎉 抽奖结果：{prize}",
    thanks: "恭喜 {winners}！请在 {help} 开启帖子领取奖品。我们绝不会主动私信您。",
    button: "绑定我的 UID",
  },
  ko: {
    title: "🎁 멤버 경품 이벤트: {prize}",
    body: [
      "거래소 UID를 연결한 멤버는 모두 자동으로 응모되며, 한 분당 한 번씩이에요.",
      "아직 연결하지 않으셨나요? {date} 전에 버튼을 누르고 거래소를 선택한 뒤 UID를 붙여 넣어 주세요.",
      "당첨 인원: {n}",
    ],
    winners: "🎉 경품 당첨자: {prize}",
    thanks: "{winners}님, 축하드려요! {help}에서 스레드를 열어 경품을 받아 가세요. 저희는 절대 먼저 DM을 보내지 않아요.",
    button: "내 UID 연결하기",
  },
  id: {
    title: "🎁 Giveaway member: {prize}",
    body: [
      "Semua member dengan UID exchange yang terhubung otomatis ikut, satu kesempatan per orang.",
      "Belum terhubung? Tekan tombol, pilih exchange, lalu tempel UID kamu sebelum {date}.",
      "Jumlah pemenang: {n}",
    ],
    winners: "🎉 Pemenang giveaway: {prize}",
    thanks: "Selamat {winners}! Buka thread di {help} untuk mengambil hadiahmu. Kami tidak pernah mengirim DM lebih dulu.",
    button: "Hubungkan UID saya",
  },
  vi: {
    title: "🎁 Tặng quà cho thành viên: {prize}",
    body: [
      "Mọi thành viên đã liên kết UID sàn đều được tự động tham gia, mỗi người một lượt.",
      "Chưa liên kết? Hãy bấm nút, chọn sàn và dán UID của bạn trước {date}.",
      "Số người trúng: {n}",
    ],
    winners: "🎉 Người trúng thưởng: {prize}",
    thanks: "Chúc mừng {winners}! Hãy mở một chủ đề trong {help} để nhận quà. Chúng tôi không bao giờ nhắn tin riêng cho bạn trước.",
    button: "Liên kết UID",
  },
  es: {
    title: "🎁 Sorteo para miembros: {prize}",
    body: [
      "Todos los miembros con un UID del exchange vinculado participan automáticamente, con una participación por persona.",
      "¿Aún no lo vinculaste? Pulsa el botón, elige tu exchange y pega tu UID antes del {date}.",
      "Número de ganadores: {n}",
    ],
    winners: "🎉 Ganadores del sorteo: {prize}",
    thanks: "¡Felicidades {winners}! Abre un hilo en {help} para reclamar tu premio. Nunca te escribimos primero por privado.",
    button: "Vincular mi UID",
  },
  pt: {
    title: "🎁 Sorteio para membros: {prize}",
    body: [
      "Todos os membros com um UID da corretora vinculado participam automaticamente, com uma chance por pessoa.",
      "Ainda não vinculou? Toque no botão, escolha sua corretora e cole seu UID antes de {date}.",
      "Número de ganhadores: {n}",
    ],
    winners: "🎉 Ganhadores do sorteio: {prize}",
    thanks: "Parabéns {winners}! Abra um tópico em {help} para resgatar seu prêmio. Nunca mandamos a primeira mensagem no privado.",
    button: "Vincular meu UID",
  },
  tr: {
    title: "🎁 Üyelere özel çekiliş: {prize}",
    body: [
      "Borsa UID'sini bağlamış tüm üyeler otomatik olarak katılır; herkesin tek katılım hakkı vardır.",
      "Henüz bağlamadınız mı? Düğmeye basın, borsanızı seçin ve UID'nizi yapıştırın. Son tarih: {date}",
      "Kazanan sayısı: {n}",
    ],
    winners: "🎉 Çekilişi kazananlar: {prize}",
    thanks: "Tebrikler {winners}! Ödülünüzü almak için {help} kanalında bir konu açın. Size asla ilk biz DM göndermeyiz.",
    button: "UID'mi bağla",
  },
  ru: {
    title: "🎁 Розыгрыш для участников: {prize}",
    body: [
      "Все участники с привязанным UID биржи участвуют автоматически, у каждого один шанс.",
      "Ещё не привязали? Нажмите кнопку, выберите биржу и вставьте свой UID до {date}.",
      "Число победителей: {n}",
    ],
    winners: "🎉 Победители розыгрыша: {prize}",
    thanks: "Поздравляем, {winners}! Чтобы получить приз, откройте ветку в {help}. Мы никогда не пишем в личные сообщения первыми.",
    button: "Привязать мой UID",
  },
  ja: {
    title: "🎁 メンバー限定プレゼント企画：{prize}",
    body: [
      "取引所のUIDを連携しているメンバーは、全員自動で応募されます（お一人様1口）。",
      "まだ連携していない方は、{date} までにボタンを押し、取引所を選んでUIDを貼り付けてください。",
      "当選者数：{n}",
    ],
    winners: "🎉 当選者発表：{prize}",
    thanks: "{winners} さん、おめでとうございます！{help} でスレッドを開いて、賞品をお受け取りください。こちらから先にDMを送ることはありません。",
    button: "UIDを連携する",
  },
};

/** One extra line on the link card while the welcome perk is on. */
export const PERK_LINE: Record<Lang, string> = {
  en: "🎁 **Welcome perk:** link your UID and claim {days} days of the AlphanumetriX indicator on TradingView.",
  zh: "🎁 **欢迎礼：**绑定 UID，即可领取 {days} 天的 TradingView AlphanumetriX 指标使用权。",
  ko: "🎁 **웰컴 혜택:** UID를 연결하고 TradingView용 AlphanumetriX 지표 {days}일 이용권을 받으세요.",
  id: "🎁 **Hadiah sambutan:** hubungkan UID kamu dan klaim akses indikator AlphanumetriX di TradingView selama {days} hari.",
  vi: "🎁 **Quà chào mừng:** liên kết UID và nhận {days} ngày sử dụng chỉ báo AlphanumetriX trên TradingView.",
  es: "🎁 **Regalo de bienvenida:** vincula tu UID y consigue {days} días del indicador AlphanumetriX en TradingView.",
  pt: "🎁 **Presente de boas-vindas:** vincule seu UID e ganhe {days} dias do indicador AlphanumetriX no TradingView.",
  tr: "🎁 **Hoş geldin hediyesi:** UID'nizi bağlayın, TradingView'da {days} günlük AlphanumetriX göstergesi erişimi alın.",
  ru: "🎁 **Приветственный бонус:** привяжите UID и получите индикатор AlphanumetriX в TradingView на {days} дн.",
  ja: "🎁 **ウェルカム特典：**UIDを連携すると、TradingViewのAlphanumetriXインジケーターを{days}日間ご利用いただけます。",
};

export const fill = (s: string, vars: Record<string, string>) => Object.entries(vars).reduce((t, [k, v]) => t.replaceAll(`{${k}}`, v), s);
