import { api } from 'sdk';
import { TZ_OFFSET_SEC } from './config.js';
import { customEmojiEntities, loadEmoji, tg } from './emoji.js';

export { customEmojiEntities };

// Berilgan havolalar ustiga premium emoji qo'yilmaydi (Telegram bunday ichma-ichlikni rad etadi)
function withEmoji(text, links = []) {
  const overlaps = (e) => links.some((l) => e.offset < l.offset + l.length && l.offset < e.offset + e.length);
  const entities = [...links, ...customEmojiEntities(text).filter((e) => !overlaps(e))];
  return entities.length ? { entities } : {};
}

export async function send(chatId, text, extra = {}) {
  await loadEmoji();
  return tg('sendMessage', {
    chat_id: chatId,
    text,
    ...extra,
    ...withEmoji(text, extra.entities),
  });
}

// Xabarni tahrirlash; "message is not modified" xatosini yutib yuboradi.
export async function edit(chatId, messageId, text, extra = {}) {
  await loadEmoji();
  try {
    return await tg('editMessageText', {
      chat_id: chatId,
      message_id: messageId,
      text,
      ...extra,
      ...withEmoji(text, extra.entities),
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

// Matnni belgi o'rtasidan kesmay qisqartiradi. Oddiy slice() emoji yoki bezakli harfni
// (𝓐 kabi) ikkiga bo'lib qo'yadi va Telegram butun xabarni rad etadi.
export function cut(value, length) {
  return Array.from(String(value)).slice(0, length).join('');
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
