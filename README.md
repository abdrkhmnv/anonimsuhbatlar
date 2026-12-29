# Anonim suhbatlar bot — @anonimsuhbatlar_robot

Telegram'da anonim xabar qabul qilish boti. Har bir foydalanuvchi shaxsiy havola oladi.
Havolani ochgan odam unga anonim xabar yuboradi, xabar olgan odam esa javob qaytarishi yoki
yuboruvchini bloklashi mumkin. Bot **Telegram Serverless** (tgcloud) platformasida ishlaydi.

## Imkoniyatlar

- Shaxsiy havola va "🔗 Ulashish" tugmasi
- Matn, rasm, video, GIF, stiker, ovozli, video xabar, audio, fayl, so‘rovnoma, joylashuv va boshqalar
- "↩️ Javob berish" yoki xabarni surib yozish — anonim suhbatni davom ettirish; javob asl xabarga bog‘lanib boradi
- Xabar yuborilgach, 10 daqiqa ichida yozilganlar ham shu odamga boradi ("✅ Tugatish" bilan yopiladi).
  Boshqa odamdan xabar kelsa, oyna o‘zi yopiladi
- Albom (bir nechta rasm/video) to‘liq yetkaziladi (qismlari ketma-ket boradi)
- "🚫 Bloklash" / "🔓 Blokdan chiqarish" — keraksiz yuboruvchini to‘sish
- "🚩 Shikoyat qilish" — admin ko‘rib chiqadi va ban qiladi yoki rad etadi (yuboruvchi kimligi ko‘rsatilmaydi)
- Xabar qabul qilishni to‘xtatib turish va havolani yangilash
- Spam limiti: bir daqiqada ko‘pi bilan 20 ta xabar
- Majburiy obuna (admin paneldan yoqiladi, faqat ochiq kanallar)
- Buyruqlar menyusi, bot tavsifi va /help
- ✉️ “Menga savol bering”: 24 ta tayyor savol (4 bo‘lim) yoki o‘z savoli, bezatilgan rasm va
  “📤 Istoriyaga joylash” tugmasi (Mini App). Bosiladigan havola istoriyada faqat Telegram Premium egalarida.
  Yangi savol `lib/questions.js` ro‘yxati oxiriga qo‘shiladi, keyin `python3 scripts/questions/gen.py`
- Admin panelda havola orqali qo‘shilganlar statistikasi
- 🎉 O‘z logosi va 68 ta animatsiyali emoji: /admin → “Logo va emojilar” (bot egasida Telegram Premium kerak).
  Rasmlar `python3 scripts/emoji/gen.py` bilan yasaladi
- 💎 Premium (Telegram Stars): avto javob, 3 tagacha qo‘shimcha havola va statistika, majburiy obunasiz.
  `/premium`, `/terms`, `/paysupport`; tariflar `lib/plans.js` da. Premium yuboruvchining kimligini ko‘rsatmaydi
- Havola egasining ismi ko‘rinadi, **yuboruvchi hech qayerda ko‘rinmaydi** (tugmalarda faqat xabar raqami turadi)
- Bot guruhlarda javob bermaydi, faqat shaxsiy chatda ishlaydi

## 💞 Anketali tanishuv (18+) — `/tanishuv`

- Anketa: ism, yosh (avval guruh, keyin aniq yosh), jins, joylashuv, rasm (majburiy) va qiziqishlar (ixtiyoriy)
- Joylashuv: Telegram orqali yuboriladi yoki poytaxt, Qoraqalpog‘iston va viloyatlar ro‘yxatidan shahar tanlanadi (`lib/geo.js`)
- Kartada taxminiy masofa ko‘rinadi, yaqinlari oldin chiqadi. Aniq nuqta saqlanmaydi (~2 km gacha yaxlitlanadi)
- Umumiy qidiruv hammani (barcha jins va yosh) ko‘rsatadi
- 💎 Premium: faqat qiz yoki yigit qidirish, viloyat va yosh filtri, kim ❤️ bosganini ko‘rish, juft anketasini qayta ochish
- ❤️ o‘zaro bo‘lsa juftlik ochiladi va yozishma bot ichida ketadi — Telegram username va raqam ko‘rsatilmaydi
- 18 yoshdan kichik deb yozgan odamga bo‘lim yopiladi
- Anketaga havola va username yozib bo‘lmaydi; kuniga ko‘pi bilan 100 ta ❤️
- 🚩 Shikoyat adminga boradi; 3 ta shikoyatda anketa tekshiruvgacha yashiriladi
- Anonim havoladan yozilgan xabar anketaga hech qachon bog‘lab ko‘rsatilmaydi

## Admin panel — `/admin`

| Bo‘lim | Nimani ko‘rsatadi |
|---|---|
| 👥 Foydalanuvchilar | jami, faol (botni bloklamagan), botni bloklagan — foizi bilan |
| 🆕 Yangi qo‘shilganlar | bugun, kecha, oxirgi 7 va 30 kun |
| ⛔ Botni bloklaganlar | bugun, oxirgi 7 kun, jami |
| 🔥 Faollik | bugun va oxirgi 7 kunda botdan foydalanganlar |
| 💬 Anonim xabarlar | jami, bugun, kecha, 7/30 kun, javoblar, matn/media, nechta kishi yozgan va olgan |
| 🚫 Bloklar | foydalanuvchilar bir-birini necha marta bloklagan |
| 💞 Tanishuv | faol anketalar, yigit/qiz, jami anketa va juftliklar |
| 📢 Oxirgi e’lon | yetkazildi / bloklagan / xatolik |

Tugmalar: **🔄 Yangilash**, **🔍 Bloklaganlarni tekshirish**, **📢 Ommaviy e’lon yuborish**, **ℹ️ Yordam**.

Bot bloklanishi `my_chat_member` yangilanishi orqali avtomatik qayd etiladi. Bu yangilanishdan
oldin bloklaganlarni aniqlash uchun admin paneldagi **🔍 Bloklaganlarni tekshirish** tugmasini bir marta bosing.

Ommaviy e’lon va tekshiruv bir bosishda ~12 soniya ishlaydi. Foydalanuvchilar ko‘p bo‘lsa,
**▶️ Davom ettirish** tugmasi chiqadi — bir xil odamga ikki marta yuborilmaydi.

## Tuzilma

```
tgcloud/
  schema.js                  — ma'lumotlar bazasi jadvallari
  lib/config.js              — admin ID va sozlamalar (faqat shu yerda!)
  lib/ui.js                  — xabar yuborish, premium emoji, sana/son formatlash
  lib/users.js               — foydalanuvchilar va bloklar
  lib/threads.js             — surib javob berish va albomlar
  lib/moderation.js          — spam limiti, shikoyat, ban
  lib/subscription.js        — majburiy obuna
  lib/profile.js             — buyruqlar menyusi va bot tavsifi
  lib/plans.js, premium.js   — tariflar va Premium
  lib/dating.js, match.js    — anketali tanishuv va juftliklar
  lib/geo.js                 — shaharlar ro‘yxati va masofa
  lib/giftsLegacy.js         — olib tashlangan sovg‘alarning eski xaridlari va qaytarish
  lib/emoji.js, brand.js     — premium emoji va logo (rasmlar: lib/emoji_assets.js)
  handlers/pre_checkout_query.js — to‘lovni tasdiqlash
  lib/questions.js           — savol kartochkalari
  lib/flows.js               — bosh sahifa, xabar yozish, anonim xabarni yetkazish
  lib/admin.js               — statistika, admin panel, e'lon, tekshiruv
  handlers/message.js        — kelgan xabarlar
  handlers/callback_query.js — tugmalar
  handlers/my_chat_member.js — botni bloklash / blokdan chiqarish
miniapp/                     — savol rasmlari va istoriya sahifasi (https://app<bot_id>.tgcloud.ai/)
```

Adminni o‘zgartirish: `tgcloud/lib/config.js` → `ADMIN_IDS`.

## Avtomatik yuklash (GitHub Actions)

`main` branchga har push bo‘lganda bot o‘zi yangilanadi: avval baza (`migrate`), keyin kod (`push`).
Faqat bir marta sozlash kerak:

1. @BotFather → botingiz → **Serverless** → **CLI Access** → **Access token** — tokenni nusxalang.
2. Repo → **Settings** → **Secrets and variables** → **Actions** → **New repository secret**
   - Name: `TGCLOUD_TOKEN`
   - Secret: nusxalangan token
3. **Actions** bo‘limida "Botni yuklash" jarayonini kuzating (yoki **Run workflow** bilan qo‘lda ishga tushiring).

> GitHub asosiy manba bo‘ladi: Termux'dan to‘g‘ridan-to‘g‘ri `tgcloud push` qilingan o‘zgarishlar
> keyingi GitHub yuklanishida ustidan yoziladi. O‘zgarishni avval GitHub'ga push qiling.

## Qo‘lda yuklash (Termux)

```bash
git pull
npm install
npx tgcloud login     # faqat birinchi marta: loyihani botga ulash
npx tgcloud push      # kodni yuklash (webhook avtomatik yangilanadi)
npx tgcloud migrate   # bazaga yangi ustun/jadvallarni qo'shish (schema.js o'zgarganda)
```

`push` bazaga tegmaydi. `schema.js` o‘zgargan bo‘lsa, `migrate` ni albatta ishga tushiring.
Migratsiya faqat yangi ustun va jadval qo‘shadi, eski ma’lumotlar saqlanib qoladi.

> ⚠️ `.tgcloud/` papkasida botning maxfiy kaliti bor. U `.gitignore` da — hech qachon repoga qo‘shmang.
