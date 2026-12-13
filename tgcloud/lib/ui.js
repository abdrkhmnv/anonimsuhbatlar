import { api } from 'sdk';
import { TZ_OFFSET_SEC } from './config.js';

// Premium (custom) emoji: oddiy emoji -> custom_emoji_id
const PREMIUM_EMOJI = {
  '🔗': '5375129357373165375',
  '💬': '5443038326535759644',
  '❌️': '5974083768233760323',
  '❌': '5974083768233760323',
  '📨': '5406631276042002796',
  '✉️': '5253742260054409879',
  '↩️': '6024042230820378229',
  '👉': '5471978009449731768',
};

const EMOJI_KEYS = Object.keys(PREMIUM_EMOJI).sort((a, b) => b.length - a.length);

export function customEmojiEntities(text, shift = 0) {
  const entities = [];
  for (let offset = 0; offset < text.length;) {
    const emoji = EMOJI_KEYS.find((key) => text.startsWith(key, offset));
    if (emoji) {
      entities.push({
        type: 'custom_emoji',
        offset: offset + shift,
        length: emoji.length,
        custom_emoji_id: PREMIUM_EMOJI[emoji],
      });
      offset += emoji.length;
    } else {
      offset++;
    }
  }
  return entities;
}

export async function send(chatId, text, extra = {}) {
  const entities = customEmojiEntities(text);
  return api.sendMessage({
    chat_id: chatId,
    text,
    ...extra,
    ...(entities.length ? { entities } : {}),
  });
}

// Xabarni tahrirlash; "message is not modified" xatosini yutib yuboradi.
export async function edit(chatId, messageId, text, extra = {}) {
  const entities = customEmojiEntities(text);
  try {
    return await api.editMessageText({
      chat_id: chatId,
      message_id: messageId,
      text,
      ...extra,
      ...(entities.length ? { entities } : {}),
    });
  } catch (e) {
    if (String(e?.description || '').includes('message is not modified')) return null;
    throw e;
  }
}

export async function removeMessage(chatId, messageId) {
  if (!chatId || !messageId) return;
  try {
    await api.deleteMessage({ chat_id: chatId, message_id: messageId });
  } catch (_) {}
}

let cachedUsername = null;
export async function botUsername() {
  if (!cachedUsername) cachedUsername = (await api.getMe()).username;
  return cachedUsername;
}

// Foydalanuvchi botni bloklagan yoki akkauntini o'chirgan bo'lsa — true
export function isUnreachableError(e) {
  const d = String(e?.description || '').toLowerCase();
  if (e?.code === 403) return true;
  return e?.code === 400 && (d.includes('chat not found') || d.includes('user not found'));
}

export function sleep(ms) {
  if (typeof setTimeout !== 'function') return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function nowSec() {
  return Math.floor(Date.now() / 1000);
}

// 1234567 -> "1 234 567"
export function fmt(n) {
  return String(Number(n) || 0).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
}

const pad = (n) => String(n).padStart(2, '0');

// unix soniya -> "13.12.2026 15:41" (Toshkent)
export function fmtDate(sec, withSeconds = false) {
  if (!sec) return '—';
  const d = new Date((Number(sec) + TZ_OFFSET_SEC) * 1000);
  const base = `${pad(d.getUTCDate())}.${pad(d.getUTCMonth() + 1)}.${d.getUTCFullYear()} ` +
    `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
  return withSeconds ? `${base}:${pad(d.getUTCSeconds())}` : base;
}

// Date | soniya | millisoniya -> unix soniya
export function toSec(value) {
  if (value == null) return 0;
  if (value instanceof Date) return Math.floor(value.getTime() / 1000);
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  return n > 1e11 ? Math.floor(n / 1000) : n;
}
