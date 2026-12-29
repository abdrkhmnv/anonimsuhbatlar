// Barcha sozlamalar shu yerda — admin ID faqat bitta joyda.

export const ADMIN_IDS = [5375243478];

export function isAdmin(id) {
  return ADMIN_IDS.includes(Number(id));
}

// Toshkent vaqti: UTC+5
export const TZ_OFFSET_SEC = 5 * 60 * 60;

// Xabar yuborilgandan keyin yozilganlar shuncha vaqt ichida o'sha odamga boradi.
export const SESSION_MINUTES = 10;

// Bir foydalanuvchi bir daqiqada ko'pi bilan shuncha anonim xabar yubora oladi.
export const RATE_LIMIT_PER_MIN = 20;

// Ommaviy e'lon / tekshiruv bitta bosishda qancha vaqt ishlaydi (ms).
// Vaqt tugasa, "▶️ Davom ettirish" tugmasi chiqadi.
export const RUN_BUDGET_MS = 12000;

// Bir martada nechta foydalanuvchiga parallel yuboriladi
// (Telegram limiti: ~30 xabar/soniya).
export const BATCH_SIZE = 25;

// Havola va username: reklama va firibgarlikning asosiy yo‘li
export const CONTACT = /(https?:\/\/|t\.me\/|telegram\.me\/|www\.|@\w{4,})/i;

// Anketadan yozilgan xabar faqat oddiy matn bo‘ladi: rasm, havola, username va raqamsiz
const RICH = new Set(['url', 'text_link', 'mention', 'text_mention', 'email', 'phone_number']);
export const plainText = (m) => !!m.text && !CONTACT.test(m.text) && !(m.entities || []).some((e) => RICH.has(e.type));
