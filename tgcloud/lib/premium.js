import { api, db } from 'sdk';
import { eq, and } from 'sdk/db';
import { users, payments, aliases, links } from '../schema.js';
import { BACKGROUNDS, SYMBOLS, giftTitle } from './giftCatalog.js';
import { ADMIN_IDS } from './config.js';
import { PLANS, LIFETIME, MAX_LINKS, GREETING_MAX, isPremium } from './plans.js';
import { send, edit, fmt, fmtDate, botUsername, cut } from './ui.js';
import { getUser, getUserByCode, clearPending } from './users.js';

const DAY = 86400;
const cancelRow = [{ text: '❌ Bekor qilish', callback_data: 'pm:home' }];
const backRow = [{ text: '⬅️ Premium', callback_data: 'pm:home' }];

const odds = (table) => Object.values(table).map((x) => `${x.name} ${x.weight}%`).join(', ');

export const TERMS =
  '📄 PREMIUM SHARTLARI\n\n' +
  '1. To‘lov faqat Telegram Stars bilan, bir martalik. Pul avtomatik yechilmaydi.\n' +
  '2. Premium to‘lovdan keyin darhol yoqiladi. Qayta olinsa, muddat qo‘shiladi.\n' +
  '3. Premium yoqilgandan keyin to‘lov qaytarilmaydi. Istisno: to‘lov o‘tgan, lekin Premium ' +
  'yoqilmagan yoki bir xarid uchun ikki marta yechilgan bo‘lsa.\n' +
  '4. «Cheksiz» — bot ishlab turgan muddat davomida.\n' +
  '5. Qoidabuzarlik uchun ban qilinganlarga to‘lov qaytarilmaydi.\n' +
  '6. Premium yuboruvchining kimligini ko‘rsatmaydi.\n' +
  '7. Muddat tugagach, avto javob yuborilmaydi va qo‘shimcha havolalar ishlamaydi. ' +
  'Qayta olsangiz, tiklanadi.\n' +
  '8. Narxlar o‘zgarishi mumkin, olingan Premium muddati o‘zgarmaydi.\n\n' +
  '🎁 SOVG‘A SHARTLARI\n\n' +
  '1. Sovg‘a Stars bilan olinadi va xabaringizni olgan odamga anonim boradi.\n' +
  '2. Yetkazilgan sovg‘a uchun to‘lov qaytarilmaydi. Yetkazib bo‘lmasa, Stars avtomatik qaytadi.\n' +
  '3. Sovg‘a faqat bot ichida turadi: Telegram profilida ko‘rinmaydi, NFT emas, pulga sotilmaydi ' +
  'va almashtirilmaydi. Boshqa odamga bepul o‘tkazish mumkin.\n' +
  '4. Fon va belgi tasodifiy tanlanadi. Fon: ' + odds(BACKGROUNDS) + '. Belgi: ' + odds(SYMBOLS) + '.\n' +
  '5. To‘plam bot ishlab turgan muddat davomida saqlanadi.\n\n' +
  'To‘lov bo‘yicha muammo: /paysupport. Telegram yordam xizmati bu xaridlar bo‘yicha yordam bermaydi.';

const FEATURES =
  '💬 Avto javob — sizga xabar yozgan odamga matningiz darhol javob bo‘lib boradi\n' +
  '🔗 O‘zingiz nom beradigan 3 tagacha havola va ularning statistikasi\n' +
  '📣 Majburiy obunasiz va reklamasiz foydalanish';

async function homeView(userId) {
  const user = await getUser(userId);
  const until = Number(user?.premiumUntil);
  const active = isPremium(user);
  const status = !active ? 'Sizda Premium yo‘q.'
    : until >= LIFETIME ? '✅ Premium: cheksiz' : `✅ Premium: ${fmtDate(until)} gacha`;

  const rows = [];
  if (active) {
    rows.push([
      { text: '💬 Avto javob', callback_data: 'pm:greet' },
      { text: '🔗 Havolalarim', callback_data: 'pm:links' },
    ]);
  }
  if (until < LIFETIME) {
    const buttons = await planButtons(userId);
    for (let i = 0; i < buttons.length; i += 2) rows.push(buttons.slice(i, i + 2));
  }

  const consent = until < LIFETIME
    ? '\n\nTo‘lov qilsangiz, shartlarga (/terms) rozi bo‘lasiz. Premium yoqilgach, to‘lov qaytarilmaydi.' : '';
  return { text: `💎 PREMIUM\n\n${status}\n\n${FEATURES}${consent}`, reply_markup: { inline_keyboard: rows } };
}

export async function sendPremium(chatId, userId) {
  const v = await homeView(userId);
  return send(chatId, v.text, { reply_markup: v.reply_markup });
}

export async function editPremium(chatId, messageId, userId) {
  const v = await homeView(userId);
  return edit(chatId, messageId, v.text, { reply_markup: v.reply_markup });
}

const invoice = (userId, planId) => {
  const plan = PLANS[planId];
  return {
    title: `Premium — ${plan.label}`,
    description: 'Avto javob, qo‘shimcha havolalar, majburiy obunasiz. Yoqilgach, to‘lov qaytarilmaydi: /terms',
    payload: `prem:${planId}:${userId}`,
    provider_token: '',
    currency: 'XTR',
    prices: [{ label: `Premium ${plan.label}`, amount: plan.stars }],
  };
};

// Tarif tugmasi to'lov oynasini darhol ochadi. Havola yaratilmasa, tugma chatga hisob-faktura yuboradi.
async function planButtons(userId) {
  return Promise.all(Object.entries(PLANS).map(async ([id, p]) => {
    const text = `${p.stars} ⭐ ${p.label}`;
    try {
      return { text, url: await api.createInvoiceLink(invoice(userId, id)) };
    } catch (e) {
      console.error('invoice link', e?.description || e?.message || e);
      return { text, callback_data: `buy:${id}` };
    }
  }));
}

export async function sendPlanInvoice(chatId, userId, planId) {
  if (!PLANS[planId]) return null;
  return api.sendInvoice({ chat_id: chatId, ...invoice(userId, planId) });
}

// To'lovdan oldingi tekshiruv. null — to'lashga ruxsat, aks holda sabab.
export async function checkoutError(query) {
  const [kind, planId, owner] = String(query.invoice_payload).split(':');
  const plan = PLANS[planId];
  if (kind !== 'prem' || !plan || query.currency !== 'XTR' || query.total_amount !== plan.stars) {
    return 'Tarif o‘zgargan. /premium orqali qaytadan tanlang.';
  }
  if (Number(owner) !== query.from.id) return 'Bu to‘lov boshqa foydalanuvchi uchun. /premium ni bosing.';
  const user = await getUser(query.from.id);
  if (!user) return 'Avval /start ni bosing.';
  if (Number(user.banned) === 1) return 'Hisobingiz cheklangan, Premium sotib olib bo‘lmaydi.';
  if (Number(user.premiumUntil) >= LIFETIME) return 'Sizda cheksiz Premium bor.';
  return null;
}

// Muddatni qaytarilmagan to'lovlardan hisoblaydi — takror yangilanish kelsa ham to'g'ri qoladi.
async function recompute(userId) {
  const rows = await db.all(
    'SELECT plan, paid_at FROM payments WHERE user_id = :u AND refunded = 0 ORDER BY paid_at, id',
    { ':u': userId },
  );
  let until = 0;
  for (const r of rows) {
    const days = PLANS[r.plan]?.days;
    until = days === null ? LIFETIME : Math.max(until, r.paid_at) + (days || 0) * DAY;
  }
  until = Math.min(until, LIFETIME);
  await db.update(users).set({ premiumUntil: until }).where(eq(users.tgId, userId)).run();
  return until;
}

export async function activatePayment(message) {
  const pay = message.successful_payment;
  const [, planId] = String(pay.invoice_payload).split(':');
  const userId = message.from.id;
  const res = await db.insert(payments).values({
    userId,
    chargeId: pay.telegram_payment_charge_id,
    plan: planId,
    stars: pay.total_amount,
    paidAt: message.date || Math.floor(Date.now() / 1000),
    refunded: 0,
  }).onConflictDoNothing({ target: payments.chargeId }).run();
  const until = await recompute(userId);
  if (!(Number(res?.rowsAffected) > 0)) return;

  await send(message.chat.id,
    '🎉 Premium yoqildi! ' + (until >= LIFETIME ? 'Muddati cheksiz.' : `${fmtDate(until)} gacha.`));
  await sendPremium(message.chat.id, userId);
  for (const adminId of ADMIN_IDS) {
    try {
      await send(adminId, `💎 Yangi xarid: ${PLANS[planId]?.label || planId} — ${pay.total_amount} ⭐`);
    } catch (_) {}
  }
}

// ---------- Avto javob ----------

export async function setInput(userId, mode) {
  await clearPending(userId);
  await db.update(users).set({ inputMode: mode }).where(eq(users.tgId, userId)).run();
}

export async function editGreeting(chatId, messageId, userId) {
  const user = await getUser(userId);
  await setInput(userId, 'greeting');
  const rows = user.greeting ? [[{ text: '🗑 O‘chirish', callback_data: 'pm:greetoff' }], backRow] : [backRow];
  return edit(chatId, messageId,
    '💬 AVTO JAVOB\n\nKimdir sizga anonim xabar yuborsa, shu matn unga o‘zi javob bo‘lib boradi ' +
    '(bir suhbatda bir marta).\n\n' + (user.greeting ? `Hozirgi matn:\n${user.greeting}\n\n` : '') +
    `Yangi matnni yuboring (${GREETING_MAX} belgigacha).`,
    { reply_markup: { inline_keyboard: rows } });
}

export async function clearGreeting(userId) {
  await db.update(users).set({ greeting: null, inputMode: null }).where(eq(users.tgId, userId)).run();
}

// ---------- Qo'shimcha havolalar ----------

async function userLinks(userId) {
  return db.select().from(aliases).where(eq(aliases.userId, userId)).all();
}

export async function editLinks(chatId, messageId, userId) {
  const list = await userLinks(userId);
  const name = await botUsername();
  const text = '🔗 HAVOLALARIM\n\n' + (list.length
    ? list.map((l) => `https://t.me/${name}?start=${l.code}\n👁 ${fmt(l.visits)} marta ochilgan · 💬 ${fmt(l.messages)} ta xabar`).join('\n\n')
    : 'Hozircha qo‘shimcha havola yo‘q. Masalan, Instagram va TikTok uchun alohida havola oching.');
  const rows = list.map((l) => [{ text: `🗑 ${l.code}`, callback_data: `pm:del:${l.code}` }]);
  if (list.length < MAX_LINKS) rows.push([{ text: '➕ Havola qo‘shish', callback_data: 'pm:add' }]);
  rows.push(backRow);
  return edit(chatId, messageId, text, { reply_markup: { inline_keyboard: rows } });
}

export async function deleteLink(userId, code) {
  await db.delete(aliases).where(and(eq(aliases.code, code), eq(aliases.userId, userId))).run();
}

async function addAlias(userId, input) {
  const code = String(input).trim().toLowerCase();
  if (!/^[a-z0-9_]{4,32}$/.test(code)) {
    return { ok: false, text: '⚠️ 4–32 ta lotin harfi, raqam yoki _ bo‘lsin. Masalan: ayubxon_insta' };
  }
  if ((await userLinks(userId)).length >= MAX_LINKS) {
    return { ok: true, text: `⚠️ ${MAX_LINKS} tadan ortiq havola ochib bo‘lmaydi.` };
  }
  if (await getUserByCode(code)) return { ok: false, text: '⚠️ Bu nom band, boshqasini yozing.' };
  const res = await db.insert(aliases).values({ code, userId, visits: 0, messages: 0 })
    .onConflictDoNothing({ target: aliases.code }).run();
  if (!(Number(res?.rowsAffected) > 0)) return { ok: false, text: '⚠️ Bu nom band, boshqasini yozing.' };
  return { ok: true, text: `✅ Yangi havola:\nhttps://t.me/${await botUsername()}?start=${code}` };
}

// Matn kutilayotgan holat (avto javob yoki havola nomi)
export async function handleInput(message, user) {
  const chatId = message.chat.id;
  const text = message.text?.trim();
  if (!isPremium(user)) {
    await clearPending(user.tgId);
    return sendPremium(chatId, user.tgId);
  }
  if (!text) return send(chatId, '✍️ Matn yuboring yoki /cancel ni bosing.');

  if (user.inputMode === 'greeting') {
    if (text.length > GREETING_MAX) {
      return send(chatId, `⚠️ Matn ${GREETING_MAX} belgidan oshmasin (hozir ${text.length}).`);
    }
    await db.update(users).set({ greeting: text, inputMode: null }).where(eq(users.tgId, user.tgId)).run();
    await send(chatId, '✅ Avto javob saqlandi. Endi sizga xabar yozgan odamga shu matn boradi.');
    return sendPremium(chatId, user.tgId);
  }

  const result = await addAlias(user.tgId, text);
  if (result.ok) await clearPending(user.tgId);
  return send(chatId, result.text, result.ok ? { reply_markup: { inline_keyboard: [backRow] } } : {});
}

// /start <kod>: asosiy kod yoki premium egasining qo'shimcha havolasi
export async function resolveCode(code) {
  const user = await getUserByCode(code);
  if (user) return { user, via: null };
  const alias = await db.select().from(aliases).where(eq(aliases.code, String(code).toLowerCase())).get();
  if (!alias) return { user: null, via: null };
  const owner = await getUser(alias.userId);
  return isPremium(owner) ? { user: owner, via: alias.code } : { user: null, via: null };
}

export async function countVisit(code) {
  await db.run('UPDATE aliases SET visits = visits + 1 WHERE code = :c', { ':c': code });
}

export async function countMessage(code) {
  await db.run('UPDATE aliases SET messages = messages + 1 WHERE code = :c', { ':c': code });
}

// ---------- /paysupport ----------

export async function paySupport(message, text) {
  const chatId = message.chat.id;
  if (!text) {
    return send(chatId,
      '🧾 TO‘LOV BO‘YICHA YORDAM\n\n' +
      'Muammoni buyruq bilan birga yozing, masalan:\n/paysupport to‘ladim, lekin Premium yoqilmadi\n\n' +
      'Admin javobi shu chatga keladi. Shartlar: /terms');
  }
  const last = await db.get(
    'SELECT plan, stars, paid_at, refunded FROM payments WHERE user_id = :u ORDER BY id DESC LIMIT 1',
    { ':u': message.from.id },
  );
  const gift = await db.get(
    'SELECT type, serial, stars, created_at, refunded FROM gifts WHERE buyer_id = :u ORDER BY id DESC LIMIT 1',
    { ':u': message.from.id },
  );
  for (const adminId of ADMIN_IDS) {
    const card = await send(adminId,
      `🧾 TO‘LOV MUROJAATI\n${message.from.first_name || ''} (ID ${message.from.id})\n` +
      (last ? `Oxirgi xarid: ${PLANS[last.plan]?.label}, ${last.stars} ⭐, ${fmtDate(last.paid_at)}${last.refunded ? ' (qaytarilgan)' : ''}`
        : 'Premium xaridi topilmadi') +
      (gift ? `\nOxirgi sovg‘a: ${giftTitle(gift.type, gift.serial)}, ${gift.stars} ⭐, ${fmtDate(gift.created_at)}` +
        `${gift.refunded ? ' (qaytarilgan)' : ''}` : '') +
      `\n\n${cut(text, 3000)}\n\nJavob berish uchun shu xabarni surib yozing.`,
      adminId === ADMIN_IDS[0]
        ? { reply_markup: { inline_keyboard: [[{ text: '👤 To‘lov tarixini ko‘rish', callback_data: `hp:user:${message.from.id}` }]] } }
        : {});
    await db.insert(links).values({ key: `sup:${adminId}:${card.message_id}`, msgId: message.from.id })
      .onConflictDoNothing({ target: links.key }).run();
  }
  return send(chatId, '✅ Murojaatingiz adminga yuborildi.');
}

// Admin murojaat kartasini surib javob yozsa — foydalanuvchiga boradi
export async function supportReply(message) {
  const row = await db.select().from(links)
    .where(eq(links.key, `sup:${message.chat.id}:${message.reply_to_message.message_id}`)).get();
  if (!row) return false;
  try {
    await send(row.msgId, '🧾 To‘lov bo‘yicha javob:');
    await api.copyMessage({ chat_id: row.msgId, from_chat_id: message.chat.id, message_id: message.message_id });
    await send(message.chat.id, '✅ Javob yuborildi.');
  } catch (_) {
    await send(message.chat.id, '⚠️ Yuborilmadi: foydalanuvchi botni bloklagan bo‘lishi mumkin.');
  }
  return true;
}

// ---------- Admin ----------

export async function editSales(chatId, messageId) {
  const s = await db.get(
    `SELECT count(*) AS n, sum(CASE WHEN refunded = 0 THEN stars ELSE 0 END) AS stars,
     sum(refunded) AS refunded FROM payments`,
  );
  const active = await db.get('SELECT count(*) AS n FROM users WHERE premium_until > :now',
    { ':now': Math.floor(Date.now() / 1000) });
  const last = await db.all('SELECT id, plan, stars, paid_at, refunded FROM payments ORDER BY id DESC LIMIT 8');
  const rows = last.filter((p) => !p.refunded).map((p) => [{
    text: `↩️ #${p.id}: ${p.stars} ⭐ qaytarish`, callback_data: `adm:rfask:${p.id}`,
  }]);
  rows.push([{ text: '⬅️ Admin panelga qaytish', callback_data: 'adm:home' }]);
  return edit(chatId, messageId,
    '💎 PREMIUM SOTUVLAR\n\n' +
    `Faol Premium: ${fmt(active?.n)}\nXaridlar: ${fmt(s?.n)}\nTushum: ${fmt(s?.stars)} ⭐\n` +
    `Qaytarilgan: ${fmt(s?.refunded)}` +
    (last.length ? '\n\nOxirgi xaridlar:\n' + last.map((p) =>
      `#${p.id} · ${PLANS[p.plan]?.label} · ${p.stars} ⭐ · ${fmtDate(p.paid_at)}${p.refunded ? ' · qaytarilgan' : ''}`).join('\n') : ''),
    { reply_markup: { inline_keyboard: rows } });
}

export async function confirmRefund(chatId, messageId, id) {
  return edit(chatId, messageId,
    `↩️ #${id} xarid uchun Stars qaytarilsinmi? Premium muddati ham olib tashlanadi. Bu amalni ortga qaytarib bo‘lmaydi.`,
    {
      reply_markup: {
        inline_keyboard: [[
          { text: '✅ Ha, qaytarish', callback_data: `adm:rf:${id}` },
          { text: '❌ Yo‘q', callback_data: 'adm:prem' },
        ]],
      },
    });
}

export async function refund(id) {
  const p = await db.select().from(payments).where(eq(payments.id, id)).get();
  if (!p || Number(p.refunded) === 1) return '⚠️ Xarid topilmadi yoki allaqachon qaytarilgan.';
  try {
    await api.refundStarPayment({ user_id: p.userId, telegram_payment_charge_id: p.chargeId });
  } catch (e) {
    return `⚠️ Qaytarilmadi: ${e?.description || 'xatolik'}`;
  }
  await db.update(payments).set({ refunded: 1 }).where(eq(payments.id, id)).run();
  await recompute(p.userId);
  try { await send(p.userId, `↩️ ${p.stars} ⭐ sizga qaytarildi.`); } catch (_) {}
  return '✅ Qaytarildi.';
}
