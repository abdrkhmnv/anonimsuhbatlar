// “Menga savol bering”: savol tanlanadi, rasmli kartochka va havola beriladi.
// Havolani ochgan odam savolni ko‘radi va anonim javob yozadi.
import { db, api } from 'sdk';
import { eq } from 'sdk/db';
import { settings } from '../schema.js';
import { send, botUsername, nowSec } from './ui.js';
import { tg, loadEmoji, customEmojiEntities } from './emoji.js';
import { getUser, clearPending } from './users.js';
import { setInput } from './premium.js';
import { CONTACT } from './config.js';

// Tartib raqami havolalarda ishlatiladi (-q<n>): yangi savol faqat oxiriga qo‘shiladi.
// Rasmlar scripts/questions/gen.py bilan shu ro‘yxatdan yasaladi.
export const QUESTIONS = [
  'Men haqimda birinchi taassurotingiz?',
  'Meni uch so‘z bilan ta’riflang',
  'Mendagi eng yaxshi narsa nima?',
  'Nimamni o‘zgartirishim kerak?',
  'Menga nima demoqchi edingiz?',
  'Qaysi odatim sizga yoqadi?',
  'Qaysi odatim jahlingizni chiqaradi?',
  '10 yildan keyin meni kim bo‘lib ko‘rasiz?',
  'Menga aytolmagan gapingiz bormi?',
  'Mendan yashirayotgan siringiz bormi?',
  'Sizni qachondir xafa qilganmanmi?',
  'Menga qanday maslahat berasiz?',
  'Men sizga yoqamanmi?',
  'Siz uchun men kimman?',
  'Do‘st sifatida menga nechchi ball berasiz?',
  'Birga eng yaxshi xotiramiz qaysi?',
  'Meni sog‘inasizmi?',
  'Men qaysi hayvonga o‘xshayman?',
  'Menga qanday laqab qo‘yardingiz?',
  'Men qaysi kasbga mosman?',
  'Bir kunga men bo‘lsangiz nima qilasiz?',
  'Menga qaysi qo‘shiqni tavsiya qilasiz?',
  'Meni bitta emoji bilan tasvirlang',
  'Mening eng kulgili odatim qaysi?',
];
export const GROUPS = [
  ['👤 Men haqimda', [1, 2, 3, 4, 6, 7, 8]],
  ['🙈 Sirli savollar', [5, 9, 10, 11, 12]],
  ['💞 Sevgi va do‘stlik', [13, 14, 15, 16, 17]],
  ['🎉 Qiziqarli', [18, 19, 20, 21, 22, 23, 24]],
];
// Rasmlar o‘zgarsa oshiriladi (Telegram eski rasmni ishlatmasligi uchun)
const CARDS_VERSION = 2;
const QUESTION_MAX = 120;

// /start qiymati: <havola kodi>-q<raqam> (tayyor savol) yoki -c<raqam> (o‘z savoli).
// Havola kodlarida chiziqcha bo‘lmaydi, shuning uchun adashmaydi.
export function splitStart(payload) {
  const m = /^(.+)-([qc]\d{1,9})$/.exec(payload || '');
  return m ? { code: m[1], ref: m[2] } : { code: payload, ref: null };
}

export async function questionText(ref, ownerId) {
  if (!ref) return null;
  const n = Number(ref.slice(1));
  if (ref[0] === 'q') return QUESTIONS[n - 1] || null;
  const row = await db.get('SELECT text FROM questions WHERE id = :id AND user_id = :u', { ':id': n, ':u': ownerId });
  return row?.text || null;
}

export const showQuestions = (chatId) => send(chatId,
  '✉️ Savol turini tanlang yoki o‘zingiznikini yozing. Savol rasmga joylanadi, do‘stlaringiz anonim javob yozadi.',
  { reply_markup: { inline_keyboard: [
    ...GROUPS.map(([title], i) => [{ text: title, callback_data: `q:g${i + 1}` }]),
    [{ text: '✍️ O‘z savolim', callback_data: 'q:own', style: 'success' }],
  ] } });

const showGroup = (chatId, [title, numbers]) => send(chatId, `${title}: savolni tanlang.`, {
  reply_markup: { inline_keyboard: [
    ...numbers.map((n) => [{ text: QUESTIONS[n - 1], callback_data: `q:${n}` }]),
    [{ text: '⬅️ Orqaga', callback_data: 'q:list' }],
  ] },
});

// Rasmlar va istoriya sahifasi botning Mini App manzilida turadi (miniapp/ papkasi)
let cachedSite = null;
async function siteUrl() {
  if (!cachedSite) cachedSite = `https://app${(await api.getMe()).id}.tgcloud.ai`;
  return cachedSite;
}

// Rasm manzildan bir marta olinadi, keyin file_id bilan yuboriladi.
// Rasm yuborilmasa null qaytadi.
async function sendPhotoCard(chatId, index, params) {
  const key = `qc${CARDS_VERSION}_${index}`;
  const saved = (await db.select().from(settings).where(eq(settings.key, key)).get())?.value;
  const url = `${await siteUrl()}/c/${index}.jpg?v=${CARDS_VERSION}`;
  for (const photo of saved ? [saved, url] : [url]) {
    try {
      const sent = await tg('sendPhoto', { chat_id: chatId, photo, ...params });
      const value = sent?.photo?.[sent.photo.length - 1]?.file_id;
      if (value && photo === url) {
        await db.insert(settings).values({ key, value })
          .onConflictDoUpdate({ target: settings.key, set: { value } }).run();
      }
      return sent;
    } catch (e) {
      console.error('savol rasmi', e?.description || e?.message || e);
    }
  }
  return null;
}

// index: 0 — o‘z savoli, 1… — tayyor savol
async function sendQuestion(chatId, userId, ref, index, question) {
  const user = await getUser(userId);
  const link = `https://t.me/${await botUsername()}?start=${user.publicCode}-${ref}`;
  const caption = `💬 ${question}\n\nHavolangiz:\n👉 ${link}\n\n` +
    '📤 «Istoriyaga joylash»ni bosing yoki do‘stlaringizga yuboring. Javoblar anonim keladi.';
  const share = `https://t.me/share/url?url=${encodeURIComponent(link)}&text=${encodeURIComponent(`${question} 💬`)}`;
  const story = `${await siteUrl()}/?n=${index}&s=${user.publicCode}-${ref}` +
    (index === 0 ? `&q=${encodeURIComponent(question)}` : '');
  const bottom = [
    [{ text: '🔗 Ulashish', url: share, style: 'success' }],
    [{ text: '📨 Boshqa savol', callback_data: 'q:list' }],
  ];
  await loadEmoji();
  const sent = await sendPhotoCard(chatId, index, {
    caption,
    caption_entities: customEmojiEntities(caption),
    reply_markup: { inline_keyboard: [
      [{ text: '📤 Istoriyaga joylash', web_app: { url: story }, style: 'primary' }],
      ...bottom,
    ] },
  });
  // Rasm chiqmasa ham havola albatta beriladi
  return sent || send(chatId, `💬 ${question}\n\nHavolangiz:\n👉 ${link}`, { reply_markup: { inline_keyboard: bottom } });
}

export async function questionButton({ chatId, userId, sub, answer }) {
  await answer();
  if (sub === 'list') {
    await clearPending(userId);
    return showQuestions(chatId);
  }
  if (sub === 'own') {
    await setInput(userId, 'q:own');
    return send(chatId, `✍️ Savolingizni yozing (${QUESTION_MAX} belgigacha).\n\nBekor qilish: /cancel`);
  }
  const group = /^g\d$/.test(sub) ? GROUPS[Number(sub.slice(1)) - 1] : null;
  if (group) return showGroup(chatId, group);
  const n = Number(sub);
  if (!QUESTIONS[n - 1]) return null;
  await clearPending(userId);
  return sendQuestion(chatId, userId, `q${n}`, n, QUESTIONS[n - 1]);
}

export async function questionInput(message, user) {
  const chatId = message.chat.id;
  const question = (message.text || '').replace(/\s+/g, ' ').trim();
  const size = Array.from(question).length;
  if (size < 5 || size > QUESTION_MAX) {
    return send(chatId, `⚠️ Savol 5–${QUESTION_MAX} belgili matn bo‘lsin yoki /cancel ni bosing.`);
  }
  if (CONTACT.test(question)) return send(chatId, '⚠️ Savolga havola yoki username yozib bo‘lmaydi.');
  await db.run('INSERT INTO questions (user_id, text, created_at) VALUES (:u, :t, :now)',
    { ':u': user.tgId, ':t': question, ':now': nowSec() });
  const row = await db.get('SELECT max(id) AS id FROM questions WHERE user_id = :u', { ':u': user.tgId });
  await clearPending(user.tgId);
  return sendQuestion(chatId, user.tgId, `c${row.id}`, 0, question);
}
