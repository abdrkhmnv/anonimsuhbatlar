import { table, integer, text, index } from 'sdk/db';

// Eslatma: bu fayl o'zgarganidan keyin `npx tgcloud migrate` ni ishga tushiring.
// Yangi ustunlar faqat QO'SHILADI — mavjud ma'lumotlar o'chmaydi.

export const users = table('users', {
  tgId: integer('tg_id').primaryKey(),
  publicCode: text('public_code').notNull().unique(),
  firstName: text('first_name'),
  pendingRecipientId: integer('pending_recipient_id'),
  pendingReplyTo: integer('pending_reply_to'), // 1 = javob yozilyapti
  pendingPromptMessageId: integer('pending_prompt_message_id'),
  createdAt: integer('created_at', { mode: 'timestamp' }).notNull(),

  // Yuborilgandan keyingi suhbat oynasi qachon yopiladi (unix soniya).
  // null = muddatsiz ("xabar yozing" oynasi), 0 = yopilgan.
  pendingExpiresAt: integer('pending_expires_at'),
  // Keyingi xabar qabul qiluvchining qaysi xabariga javob bo'lib borishi
  pendingQuoteId: integer('pending_quote_id'),

  premiumUntil: integer('premium_until').notNull().default(0), // unix soniya
  greeting: text('greeting'), // Premium: avto javob
  inputMode: text('input_mode'), // greeting | link — matn kiritilishi kutilmoqda
  pendingVia: text('pending_via'), // qaysi qo'shimcha havola orqali kirgan

  banned: integer('banned').notNull().default(0), // admin shikoyat bo'yicha cheklagan
  paused: integer('paused').notNull().default(0), // yangi anonim xabar qabul qilmaydi
  manualBan: integer('manual_ban').notNull().default(0), // hisobot panelidan qo'lda cheklangan
  username: text('username'),
  referredBy: integer('referred_by'), // kimning havolasi orqali birinchi marta kirgan

  // Yangi: botni bloklaganlik holati
  botBlocked: integer('bot_blocked').notNull().default(0),
  blockedBotAt: integer('blocked_bot_at', { mode: 'timestamp' }), // null = sana noma'lum
  // Yangi: oxirgi faollik (xabar yoki tugma)
  lastActiveAt: integer('last_active_at', { mode: 'timestamp' }),
});

export const messages = table('messages', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  senderId: integer('sender_id').notNull(),
  recipientId: integer('recipient_id').notNull(),
  text: text('text').notNull(),
  createdAt: integer('created_at', { mode: 'timestamp' }).notNull(),

  // Yangi: xabar turi (text, photo, video, sticker, voice, ...)
  kind: text('kind').notNull().default('text'),
  // Yangi: 1 = "Javob berish" orqali yuborilgan
  isReply: integer('is_reply').notNull().default(0),

  // Asl xabar raqami (yuboruvchi chatida) va nusxa raqami (qabul qiluvchi chatida)
  senderMessageId: integer('sender_message_id'),
  deliveredMessageId: integer('delivered_message_id'),
  albumIds: text('album_ids'), // albom bo'lsa: yuboruvchi chatidagi xabar raqamlari (JSON)
  matchId: integer('match_id'), // tanishuv juftligi ichidagi xabar (anonim havola xabarida bo'sh)
  profileId: integer('profile_id'), // anketadan yozilgan xabar: yuboruvchining anketasi (havola xabarida bo'sh)
}, (t) => ({
  recipientIdx: index('idx_messages_recipient').on(t.recipientId),
  senderIdx: index('idx_messages_sender').on(t.senderId),
}));

// Foydalanuvchilar bir-birini bloklashi (blocker -> blocked)
export const blocks = table('blocks', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  blockerId: integer('blocker_id').notNull(),
  blockedId: integer('blocked_id').notNull(),
}, (t) => ({
  blockPairIdx: index('idx_blocks_pair').on(t.blockerId, t.blockedId),
}));

// Chatdagi xabar -> messages.id. Xabarni surib javob yozish uchun kerak.
export const links = table('links', {
  key: text('key').primaryKey(), // "<chatId>:<messageId>"
  msgId: integer('msg_id').notNull(),
});

// Albom (bir nechta rasm/video) har bir qismi alohida yangilanish bo'lib keladi.
// Birinchi kelgani albom kimga ketishini shu yerga yozib qo'yadi.
export const albums = table('albums', {
  key: text('key').primaryKey(), // "<senderId>:<media_group_id>"
  targetId: integer('target_id').notNull(), // 0 = qabul qiluvchi yo'q
  isReply: integer('is_reply').notNull().default(0),
  done: integer('done').notNull().default(0), // 1 = yig'ilgan qismlar yuborildi
  matchId: integer('match_id'),
});

// Albom qismlari birga yuborilguncha shu yerda yig'iladi
export const albumParts = table('album_parts', {
  key: text('key').primaryKey(), // "<senderId>:<messageId>"
  groupKey: text('group_key').notNull(), // albums.key
  messageId: integer('message_id').notNull(),
  kind: text('kind').notNull(),
  caption: text('caption'),
  sent: integer('sent').notNull().default(0),
}, (t) => ({
  groupIdx: index('idx_album_parts_group').on(t.groupKey),
}));

// Anonim xabar ustidan shikoyatlar
export const reports = table('reports', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  msgId: integer('msg_id').notNull().unique(),
  reporterId: integer('reporter_id').notNull(),
  senderId: integer('sender_id').notNull(),
  status: text('status').notNull().default('new'), // new | banned | rejected
  createdAt: integer('created_at', { mode: 'timestamp' }).notNull(),
});

// Majburiy obuna kanallari (bo'sh bo'lsa — talab yo'q)
export const channels = table('channels', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  username: text('username').notNull().unique(), // "@kanal"
  title: text('title'),
});

export const settings = table('settings', {
  key: text('key').primaryKey(),
  value: text('value'),
});

// Stars to'lovlari
export const payments = table('payments', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  userId: integer('user_id').notNull(),
  chargeId: text('charge_id').notNull().unique(),
  plan: text('plan').notNull(),
  stars: integer('stars').notNull(),
  paidAt: integer('paid_at').notNull(),
  refunded: integer('refunded').notNull().default(0),
});

// Premium: qo'shimcha havolalar va ularning statistikasi
export const aliases = table('aliases', {
  code: text('code').primaryKey(),
  userId: integer('user_id').notNull(),
  visits: integer('visits').notNull().default(0),
  messages: integer('messages').notNull().default(0),
});

// Sovg'alar botdan olib tashlangan. Jadval to'lov tarixi va Stars qaytarish uchun saqlanadi.
export const gifts = table('gifts', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  chargeId: text('charge_id').notNull().unique(),
  type: text('type').notNull(),
  serial: integer('serial').notNull(), // 0 = yetkazilmagan, raqami bo'shatilgan
  bg: text('bg').notNull(),
  symbol: text('symbol').notNull(),
  buyerId: integer('buyer_id').notNull(),
  ownerId: integer('owner_id').notNull(),
  msgId: integer('msg_id').notNull(), // qaysi anonim xabarga qo'shilgan
  stars: integer('stars').notNull(),
  createdAt: integer('created_at').notNull(),
  refunded: integer('refunded').notNull().default(0),
}, (t) => ({
  ownerIdx: index('idx_gifts_owner').on(t.ownerId),
  typeIdx: index('idx_gifts_type').on(t.type),
}));

// ---------- Anketali tanishuv ----------
export const profiles = table('profiles', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  userId: integer('user_id').notNull().unique(),
  name: text('name'),
  age: integer('age'),
  gender: text('gender'), // m | f
  seeking: text('seeking'), // m | f | any
  region: text('region'),
  city: text('city'), // lib/geo.js dagi kalit
  latE2: integer('lat_e2'), // gradus × 100; yuborilgan joylashuv ~2 km gacha yaxlitlanadi
  lonE2: integer('lon_e2'),
  geoExact: integer('geo_exact').default(0), // 1 = joylashuv yuborilgan, 0 = ro'yxatdan tanlangan
  bio: text('bio'), // '' = o'tkazib yuborilgan
  photoId: text('photo_id'), // majburiy
  status: text('status').notNull().default('draft'), // draft | active | hidden | review | blocked | underage
  filterRegion: text('filter_region'),
  filterAge: text('filter_age'),
  createdAt: integer('created_at').notNull(),
  updatedAt: integer('updated_at').notNull(),
  notifiedAt: integer('notified_at').notNull().default(0),
});

export const likes = table('likes', {
  key: text('key').primaryKey(), // "<fromId>:<toId>"
  fromId: integer('from_id').notNull(),
  toId: integer('to_id').notNull(),
  action: text('action').notNull(), // like | pass | block
  createdAt: integer('created_at').notNull(),
}, (t) => ({
  fromIdx: index('idx_likes_from').on(t.fromId),
  toIdx: index('idx_likes_to').on(t.toId),
}));

export const matches = table('matches', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  pairKey: text('pair_key').notNull().unique(),
  userA: integer('user_a').notNull(),
  userB: integer('user_b').notNull(),
  createdAt: integer('created_at').notNull(),
});

export const profileReports = table('profile_reports', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  key: text('key').notNull().unique(), // "<reporterId>:<profileId>"
  reporterId: integer('reporter_id').notNull(),
  targetId: integer('target_id').notNull(), // profiles.id
  status: text('status').notNull().default('new'), // new | banned | rejected
  createdAt: integer('created_at').notNull(),
});

// Admin amallari jurnali (hisobot paneli)
export const adminLog = table('admin_log', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  adminId: integer('admin_id').notNull(),
  action: text('action').notNull(),
  createdAt: integer('created_at').notNull(),
});

// Shubhali holatlar (spam)
export const alerts = table('alerts', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  userId: integer('user_id').notNull(),
  kind: text('kind').notNull(),
  createdAt: integer('created_at').notNull(),
});

// Admin e'lon tayyorlayotgan holat
export const broadcastSessions = table('broadcast_sessions', {
  adminId: integer('admin_id').primaryKey(),
  active: integer('active').notNull().default(0),
  draftMessageId: integer('draft_message_id'),
});

// Yangi: har bir ommaviy e'lon va uning natijasi
export const broadcasts = table('broadcasts', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  adminId: integer('admin_id').notNull(),
  fromChatId: integer('from_chat_id').notNull(),
  messageId: integer('message_id').notNull(),
  status: text('status').notNull().default('running'), // running | done | cancelled
  lastTgId: integer('last_tg_id').notNull().default(0), // qayerda to'xtagani
  total: integer('total').notNull().default(0),
  sent: integer('sent').notNull().default(0),
  blocked: integer('blocked').notNull().default(0),
  failed: integer('failed').notNull().default(0),
  lockedUntil: integer('locked_until').notNull().default(0),
  createdAt: integer('created_at', { mode: 'timestamp' }).notNull(),
  finishedAt: integer('finished_at', { mode: 'timestamp' }),
});

// “Menga savol bering”: foydalanuvchi o‘zi yozgan savollar
export const questions = table('questions', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  userId: integer('user_id').notNull(),
  text: text('text').notNull(),
  createdAt: integer('created_at').notNull(),
});
