// “Menga savol bering”: savol tanlanadi, rasmli kartochka va havola beriladi.
// Havolani ochgan odam savolni ko‘radi va anonim javob yozadi.
import { db, InputFile } from 'sdk';
import { eq } from 'sdk/db';
import { settings } from '../schema.js';
import { send, botUsername, nowSec } from './ui.js';
import { tg, loadEmoji, customEmojiEntities } from './emoji.js';
import { getUser, clearPending } from './users.js';
import { setInput } from './premium.js';
import { CONTACT } from './config.js';
import { CARDS } from './question_assets.js';

// Tartib scripts/questions/gen.py dagi rasmlar bilan bir xil (1-rasmdan boshlab)
export const QUESTIONS = [
  'Men haqimda birinchi taassurotingiz?',
  'Meni uch so‘z bilan ta’riflang',
  'Mendagi eng yaxshi narsa nima?',
  'Nimamni o‘zgartirishim kerak?',
  'Menga nima demoqchi edingiz?',
];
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
  '✉️ Savolni tanlang. U rasmga joylanadi, do‘stlaringiz anonim javob yozadi.',
  { reply_markup: { inline_keyboard: [
    ...QUESTIONS.map((q, i) => [{ text: q, callback_data: `q:${i + 1}` }]),
    [{ text: '✍️ O‘z savolim', callback_data: 'q:own', style: 'success' }],
  ] } });

function decode(b64) {
  const bin = atob(b64);
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

// Rasm bir marta yuklanadi, keyin file_id bilan yuboriladi
async function sendPhotoCard(chatId, index, params) {
  const key = `qcard${index}`;
  const saved = (await db.select().from(settings).where(eq(settings.key, key)).get())?.value;
  if (saved) {
    try {
      return await tg('sendPhoto', { chat_id: chatId, photo: saved, ...params });
    } catch (e) {
      console.error('savol rasmi', e?.description || e?.message || e);
    }
  }
  const sent = await tg('sendPhoto', {
    chat_id: chatId, photo: new InputFile(decode(CARDS[index]), 'savol.jpg', { type: 'image/jpeg' }), ...params,
  });
  const value = sent?.photo?.[sent.photo.length - 1]?.file_id;
  if (value) {
    await db.insert(settings).values({ key, value }).onConflictDoUpdate({ target: settings.key, set: { value } }).run();
  }
  return sent;
}

// index: 0 — o‘z savoli, 1… — tayyor savol
async function sendQuestion(chatId, userId, ref, index, question) {
  const user = await getUser(userId);
  const link = `https://t.me/${await botUsername()}?start=${user.publicCode}-${ref}`;
  const caption = (index === 0 ? `💬 ${question}\n\n` : '') +
    `Havolangiz:\n👉 ${link}\n\nRasmni Stories’ga joylang yoki do‘stlaringizga yuboring. Javoblar anonim keladi.`;
  const share = `https://t.me/share/url?url=${encodeURIComponent(link)}&text=${encodeURIComponent(`${question} 💬`)}`;
  await loadEmoji();
  return sendPhotoCard(chatId, index, {
    caption,
    caption_entities: customEmojiEntities(caption),
    reply_markup: { inline_keyboard: [
      [{ text: '🔗 Ulashish', url: share, style: 'success' }],
      [{ text: '📨 Boshqa savol', callback_data: 'q:list' }],
    ] },
  });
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
