// Animatsiyali premium emojilar: matndagi va tugmalardagi oddiy emoji o'rniga qo'yiladi.
// Ro'yxat settings jadvalida turadi (admin panel → "Logo va emojilar").
// Bot egasida Telegram Premium bo'lishi shart; Telegram rad etsa, oddiy emoji bilan yuboriladi.
import { api, db } from 'sdk';
import { eq } from 'sdk/db';
import { settings } from '../schema.js';

const CACHE_MS = 30000;
let map = {}; // emoji (FE0F siz) -> custom_emoji_id
let pattern = null;
let loadedAt = 0;

const bare = (s) => s.replace(/\uFE0F/g, '');

export function useEmojiMap(value) {
  map = Object.fromEntries(Object.entries(value || {}).map(([k, v]) => [bare(k), v]));
  const keys = Object.keys(map).sort((a, b) => b.length - a.length);
  // ZWJ bilan birikkan murakkab emojilarning bir bo'lagi almashtirilmaydi
  pattern = keys.length
    ? new RegExp(`(?<!\\u200D)(?:${keys.join('|')})\\uFE0F?(?!\\u200D)`, 'gu')
    : null;
  loadedAt = Date.now();
}

export async function loadEmoji(fresh = false) {
  if (!fresh && loadedAt && Date.now() - loadedAt < CACHE_MS) return;
  try {
    const row = await db.select().from(settings).where(eq(settings.key, 'emoji')).get();
    useEmojiMap(row?.value ? JSON.parse(row.value) : {});
  } catch (e) {
    console.error('emoji load:', e?.message || e);
  }
}

export function customEmojiEntities(text, shift = 0) {
  if (!pattern) return [];
  return [...String(text).matchAll(pattern)].map((m) => ({
    type: 'custom_emoji',
    offset: m.index + shift,
    length: m[0].length,
    custom_emoji_id: map[bare(m[0])],
  }));
}

// Tugmada belgi faqat matn boshida tura oladi: boshidagi (yoki oxiridagi) emoji belgiga o'tadi
function decorateButton(button) {
  if (!pattern || button.icon_custom_emoji_id) return button;
  const found = [...button.text.matchAll(pattern)];
  if (!found.length) return button;
  const first = found[0];
  const last = found[found.length - 1];
  let hit = null;
  if (first.index === 0) hit = first;
  else if (last.index + last[0].length === button.text.length) hit = last;
  if (!hit) return button;
  const rest = (button.text.slice(0, hit.index) + button.text.slice(hit.index + hit[0].length)).trim();
  if (!rest) return button; // tugma matnsiz bo'lolmaydi
  return { ...button, text: rest, icon_custom_emoji_id: map[bare(hit[0])] };
}

function decorateMarkup(markup) {
  if (!markup?.inline_keyboard) return markup;
  return { ...markup, inline_keyboard: markup.inline_keyboard.map((row) => row.map(decorateButton)) };
}

const hasCustom = (p) =>
  [...(p.entities || []), ...(p.caption_entities || [])].some((e) => e.type === 'custom_emoji') ||
  (p.reply_markup?.inline_keyboard || []).flat().some((b) => b.icon_custom_emoji_id);

const plainEntities = (list) => (list || []).filter((e) => e.type !== 'custom_emoji');

// Telegram'ga chiquvchi xabarlar shu yerdan o'tadi
export async function tg(method, params) {
  await loadEmoji();
  const fancy = params.reply_markup
    ? { ...params, reply_markup: decorateMarkup(params.reply_markup) }
    : params;
  try {
    return await api[method](fancy);
  } catch (e) {
    if (e?.code !== 400 || !hasCustom(fancy) || String(e?.description).includes('not modified')) throw e;
    console.warn('premium emojisiz qayta yuborildi:', e?.description);
    const plain = { ...params };
    if (plain.entities) plain.entities = plainEntities(plain.entities);
    if (plain.caption_entities) plain.caption_entities = plainEntities(plain.caption_entities);
    return api[method](plain);
  }
}
