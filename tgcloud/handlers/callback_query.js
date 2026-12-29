import { api, db } from 'sdk';
import { eq, and } from 'sdk/db';
import { messages } from '../schema.js';
import { isAdmin } from '../lib/config.js';
import { send, edit, removeMessage, cut } from '../lib/ui.js';
import {
  touchUser, getUser, setPaused, resetCode, clearPending, addBlock, removeBlock, clearBlocks, isBlockedBy,
} from '../lib/users.js';
import { showHome, showPrompt, deliveredKeyboard, sentKeyboard } from '../lib/flows.js';
import { openStart } from '../lib/flows.js';
import { getMessage } from '../lib/threads.js';
import { questionButton } from '../lib/questions.js';
import { profileName } from '../lib/dating.js';
import { missingChannels, removeChannel } from '../lib/subscription.js';
import {
  createReport, newReports, sendReportCard, banByReport, rejectReport, unbanByReport,
} from '../lib/moderation.js';
import {
  editPremium, sendPlanInvoice, sendPremium, editGreeting, clearGreeting,
  editLinks, deleteLink, setInput, editSales, confirmRefund, refund,
} from '../lib/premium.js';
import { isPremium } from '../lib/plans.js';
import { tg } from '../lib/emoji.js';
import { editBrand, installBrand, disableEmoji } from '../lib/brand.js';
import {
  editPanel, editHelp, runCheck, setSession, getSession, createBroadcast,
  runBroadcast, stopBroadcast, progressText, editChannels, editBanned,
  editUnderage, liftUnderage,
} from '../lib/admin.js';
import { logAdmin } from '../lib/audit.js';
import {
  isOwner, showReport, showStats, showUsers, askUser, showUser, setUserBan, showLog, showAlerts, sendFile, showBuyers, showBlockers, sendPaymentsFile,
} from '../lib/report.js';
import { editGiftAdmin, confirmGiftRefund, refundGift } from '../lib/giftsLegacy.js';
import {
  datingButton, newProfileReports, sendProfileReport, judgeProfile, dropPlaceKeyboard,
} from '../lib/dating.js';

// Eski versiyadagi tugmalar (reply:<tgId>, again:<tgId>) uchun:
// ikki foydalanuvchi orasida haqiqatan xabar bo'lganini tekshiradi.
async function hadConversation(a, b) {
  const row = await db.select().from(messages)
    .where(and(eq(messages.senderId, a), eq(messages.recipientId, b)))
    .get();
  return !!row;
}

export default async function handler(query) {
  if (!query?.id || !query.from) return;

  const userId = query.from.id;
  const chatId = query.message?.chat?.id;
  const messageId = query.message?.message_id;
  const data = query.data || '';

  let answered = false;
  const answer = async (text, alert = false) => {
    if (answered) return;
    answered = true;
    try {
      await api.answerCallbackQuery({
        callback_query_id: query.id,
        ...(text ? { text, show_alert: alert } : {}),
      });
    } catch (_) {}
  };

  try {
    if (!chatId) return;
    const user = await touchUser(query.from);

    const [cmd, sub, ...args] = data.split(':');
    // Joylashuv so'ralayotgan paytda boshqa bo'limga o'tilsa, pastdagi tugma yopiladi
    if (user?.inputMode === 'd:region' && !(cmd === 'd' && ['rg', 'rgs', 'ct'].includes(sub))) {
      await dropPlaceKeyboard(chatId);
    }

    // ---------------- HISOBOT PANELI ----------------
    if (cmd === 'hp') {
      if (!isOwner(userId)) return answer('⛔ Faqat bot egasi uchun.', true);
      const id = Number(args[0]);
      if (sub === 'ban' || sub === 'unban') {
        const done = await setUserBan(userId, id, sub === 'ban');
        await answer(done ? '✅ Bajarildi' : '⚠️ Bajarib bo‘lmadi', true);
        return showUser(chatId, id, messageId);
      }
      await answer(sub === 'file' || sub === 'pays' ? '📄 Fayl tayyorlanmoqda...' : undefined);
      // Xato jim qolmasin: panel faqat egasiga ko'rinadi, sababi unga yoziladi
      try {
        if (sub === 'stats') return await showStats(chatId, messageId);
        if (sub === 'users') return await showUsers(chatId, id, messageId);
        if (sub === 'banned') return await showUsers(chatId, id, messageId, true);
        if (sub === 'user') return await showUser(chatId, id, messageId);
        if (sub === 'find') return await askUser(chatId, userId);
        if (sub === 'log') return await showLog(chatId, id, messageId);
        if (sub === 'alerts') return await showAlerts(chatId, id, messageId);
        if (sub === 'file') return await sendFile(chatId);
        if (sub === 'buyers') return await showBuyers(chatId, id, messageId);
        if (sub === 'blocked') return await showBlockers(chatId, id, messageId);
        if (sub === 'pays') return await sendPaymentsFile(chatId);
        return await showReport(chatId, messageId);
      } catch (e) {
        console.error('panel', data, e?.description || e?.message || e);
        return send(chatId, `⚠️ Bo‘lim ochilmadi.\nSabab: ${cut(e?.description || e?.message || e, 300)}`);
      }
    }

    // ---------------- ADMIN ----------------
    if (cmd === 'adm' || cmd === 'admin_stats') {
      if (!isAdmin(userId)) return answer('⛔ Faqat admin uchun.', true);
      const action = cmd === 'admin_stats' ? 'home' : sub;

      if (action === 'home') {
        await answer('🔄 Yangilandi');
        return editPanel(chatId, messageId);
      }
      if (action === 'help') {
        await answer();
        return editHelp(chatId, messageId);
      }
      if (action === 'reports') {
        const list = await newReports();
        const cards = await newProfileReports();
        await answer(list.length + cards.length ? null : 'Yangi shikoyat yo‘q');
        for (const report of list) await sendReportCard(chatId, report);
        for (const card of cards) await sendProfileReport(chatId, card.id);
        return;
      }
      if (action === 'ban' || action === 'rej') {
        const id = Number(args[0]);
        const result = action === 'ban' ? await banByReport(id) : await rejectReport(id);
        await logAdmin(userId, `Shikoyat #${id}: ${action === 'ban' ? 'ban qildi' : 'rad etdi'}`);
        await answer();
        return edit(chatId, messageId, `🚩 Shikoyat #${id}\n${result}`);
      }
      if (action === 'dban' || action === 'drej') {
        const result = await judgeProfile(userId, Number(args[0]), action === 'dban');
        await answer(result, true);
        try {
          await api.editMessageReplyMarkup({ chat_id: chatId, message_id: messageId, reply_markup: { inline_keyboard: [] } });
        } catch (_) {}
        return;
      }
      if (action === 'age') {
        if (args[0] && await liftUnderage(args[0])) {
          await logAdmin(userId, `Anketa #${Number(args[0])}: yosh cheklovini olib tashladi`);
          await answer('🔓 Cheklov olib tashlandi');
        } else await answer();
        return editUnderage(chatId, messageId);
      }
      if (action === 'banned') {
        await answer();
        return editBanned(chatId, messageId);
      }
      if (action === 'unban') {
        await unbanByReport(Number(args[0]));
        await logAdmin(userId, 'Shikoyat bo‘yicha banni olib tashladi');
        await answer('🔓 Ban olib tashlandi');
        return editBanned(chatId, messageId);
      }
      if (action === 'ch') {
        await answer();
        return editChannels(chatId, messageId);
      }
      if (action === 'chadd') {
        await setSession(userId, 2, null);
        await answer();
        return send(chatId,
          'Avval botni kanalga admin qiling, so‘ng kanal @username’ini yuboring.\n\nBekor qilish: /cancel');
      }
      if (action === 'chdel') {
        await removeChannel(Number(args[0]));
        await logAdmin(userId, 'Majburiy obunadan kanal olib tashladi');
        await answer('🗑 Olib tashlandi');
        return editChannels(chatId, messageId);
      }
      if (action === 'brand') {
        await answer();
        return editBrand(chatId, messageId);
      }
      if (action === 'brset') {
        await answer('⏳ O‘rnatilyapti…');
        const note = await installBrand(chatId);
        await logAdmin(userId, 'Logo va emojilarni o‘rnatdi');
        return editBrand(chatId, messageId, note);
      }
      if (action === 'broff') {
        await disableEmoji();
        await logAdmin(userId, 'Oddiy emojilarga qaytardi');
        await answer('↩️ Oddiy emojilar qaytarildi.', true);
        return editBrand(chatId, messageId);
      }
      if (action === 'prem') {
        await answer();
        return editSales(chatId, messageId);
      }
      if (action === 'rfask') {
        await answer();
        return confirmRefund(chatId, messageId, Number(args[0]));
      }
      if (action === 'rf') {
        const result = await refund(Number(args[0]));
        if (result.startsWith('✅')) await logAdmin(userId, `Xarid #${Number(args[0])}: Stars qaytardi`);
        await answer(result, true);
        return editSales(chatId, messageId);
      }
      if (action === 'gifts') {
        await answer();
        return editGiftAdmin(chatId, messageId);
      }
      if (action === 'grfask') {
        await answer();
        return confirmGiftRefund(chatId, messageId, Number(args[0]));
      }
      if (action === 'grf') {
        await answer(await refundGift(userId, Number(args[0])), true);
        return editGiftAdmin(chatId, messageId);
      }
      if (action === 'chk') {
        await answer('🔍 Tekshirilmoqda, biroz kuting...');
        await edit(chatId, messageId, '🔍 Tekshirilmoqda, biroz kuting...');
        return runCheck(chatId, messageId, args[0], args[1], args[2]);
      }
      return answer();
    }

    if (cmd === 'bc' || cmd === 'broadcast') {
      if (!isAdmin(userId)) return answer('⛔ Faqat admin uchun.', true);

      if (sub === 'start') {
        await setSession(userId, 1, null);
        await answer();
        return send(chatId,
          '📢 OMMAVIY E’LON\n\n' +
          'Tarqatiladigan xabarni shu chatga yuboring.\n' +
          'Matn, rasm, video, GIF, stiker, audio yoki ovozli xabar bo‘lishi mumkin.\n\n' +
          'Yuborishdan oldin uni ko‘rib chiqib, tasdiqlaysiz.\n\n' +
          'Bekor qilish: /cancelbroadcast');
      }

      if (sub === 'cancel') {
        await setSession(userId, 0, null);
        await answer('❌ Bekor qilindi');
        return edit(chatId, messageId, '❌ E’lon bekor qilindi.');
      }

      if (sub === 'send') {
        const draftId = Number(args[0]);
        const session = await getSession(userId);
        if (
          !Number.isSafeInteger(draftId) || !session ||
          Number(session.active) !== 0 || Number(session.draftMessageId) !== draftId
        ) {
          return answer('⚠️ E’lon topilmadi yoki allaqachon yuborilgan.', true);
        }
        await setSession(userId, 0, null);
        const id = await createBroadcast(userId, chatId, draftId);
        await logAdmin(userId, `Ommaviy e’lon #${id} yubordi`);
        await answer('📢 Yuborish boshlandi');
        await edit(chatId, messageId, '⏳ E’lon tarqatilmoqda, biroz kuting...');
        return runBroadcast(id, chatId, messageId);
      }

      if (sub === 'cont') {
        await answer('▶️ Davom etmoqda...');
        const res = await runBroadcast(Number(args[0]), chatId, messageId);
        if (res === null) await send(chatId, '⏳ E’lon allaqachon yuborilmoqda yoki yakunlangan.');
        return;
      }

      if (sub === 'stop') {
        const b = await stopBroadcast(Number(args[0]));
        await logAdmin(userId, `Ommaviy e’lon #${Number(args[0])}ni to‘xtatdi`);
        await answer('⛔ To‘xtatildi');
        if (b) {
          return edit(chatId, messageId, '⛔ E’lon to‘xtatildi.\n\n' + progressText(b, true).split('\n\n')[1], {
            reply_markup: { inline_keyboard: [[{ text: '⬅️ Admin panelga qaytish', callback_data: 'adm:home' }]] },
          });
        }
        return;
      }
      return answer();
    }

    // ---------------- FOYDALANUVCHI ----------------
    if (cmd === 'cancel') {
      await answer('Bekor qilindi');
      await removeMessage(chatId, messageId);
      return showHome(chatId, userId);
    }

    // Premium: buy:<tarif> (shartlar) → pay:<tarif> (to'lov)
    // 'pay' — eski xabarlardagi "Roziman" tugmasi
    if (cmd === 'buy' || cmd === 'pay') {
      await answer();
      return sendPlanInvoice(chatId, userId, sub);
    }
    if (cmd === 'pm') {
      if (sub === 'home') {
        await answer();
        const user = await getUser(userId);
        if (user?.inputMode) await clearPending(userId);
        // /start ostidagi tugma bosh sahifani o'chirmaydi, yangi xabar ochadi
        return query.message?.text?.includes('PREMIUM') || query.message?.text?.includes('HAVOLALARIM') ||
          query.message?.text?.includes('AVTO JAVOB')
          ? editPremium(chatId, messageId, userId)
          : sendPremium(chatId, userId);
      }
      if (!isPremium(await getUser(userId))) return answer('💎 Bu Premium imkoniyati. /premium', true);
      await answer();
      if (sub === 'greet') return editGreeting(chatId, messageId, userId);
      if (sub === 'greetoff') {
        await clearGreeting(userId);
        return editPremium(chatId, messageId, userId);
      }
      if (sub === 'links') return editLinks(chatId, messageId, userId);
      if (sub === 'del') {
        await deleteLink(userId, args[0]);
        return editLinks(chatId, messageId, userId);
      }
      if (sub === 'add') {
        await setInput(userId, 'link');
        return send(chatId,
          '✏️ Havola nomini yuboring: 4–32 ta lotin harfi, raqam yoki _.\nMasalan: ayubxon_insta\n\nBekor qilish: /cancel');
      }
      return null;
    }

    // Savol kartochkalari
    if (cmd === 'q') return await questionButton({ chatId, userId, sub, answer });

    // O'z havolasini olish (tasdiq xabari chatda qoladi)
    if (cmd === 'me') {
      await answer();
      return showHome(chatId, userId);
    }

    // Anketali tanishuv
    if (cmd === 'd') return await datingButton({ chatId, messageId, userId, sub, args, answer });

    // Olib tashlangan sovg'a tugmalari
    if (cmd === 'g') return answer('Sovg‘alar bo‘limi olib tashlangan.', true);

    // Majburiy obunani tekshirish: sub:<havola kodi yoki bo'sh>
    if (cmd === 'sub') {
      if ((await missingChannels(userId)).length) return answer('Hali obuna bo‘lmagansiz.', true);
      await answer('✅ Rahmat!');
      await removeMessage(chatId, messageId);
      // Yozilayotgan xabar bo'lsa, oyna o'z holicha qoladi
      if (!sub && (await getUser(userId))?.pendingRecipientId) {
        return send(chatId, '✅ Endi xabaringizni qayta yuboring.');
      }
      return openStart(chatId, userId, sub || undefined);
    }

    // Pauza: ps:1 — to'xtatish, ps:0 — yoqish
    if (cmd === 'ps') {
      await setPaused(userId, sub === '1');
      await answer(sub === '1' ? '⏸ To‘xtatildi' : '▶️ Yoqildi');
      await removeMessage(chatId, messageId);
      return showHome(chatId, userId);
    }

    // Yangi havola: nl:ask → nl:yes | nl:no
    if (cmd === 'nl') {
      await answer();
      if (sub === 'ask') {
        return edit(chatId, messageId,
          '♻️ Havola yangilansinmi?\n\nEski havola ishlamay qoladi. Siz bilan yozishib ' +
          'bo‘lganlar javob yoza oladi — kerak bo‘lsa, ularni bloklang.',
          {
            reply_markup: {
              inline_keyboard: [[
                { text: '✅ Ha, yangilash', callback_data: 'nl:yes' },
                { text: '❌ Yo‘q', callback_data: 'nl:no' },
              ]],
            },
          });
      }
      if (sub === 'yes') await resetCode(userId);
      await removeMessage(chatId, messageId);
      return showHome(chatId, userId);
    }

    // Shikoyat: rp:<xabar raqami> — faqat xabarni olgan odam
    if (cmd === 'rp') {
      const msg = await getMessage(Number(sub));
      if (!msg || msg.recipientId !== userId) return answer('⚠️ Xabar topilmadi.', true);
      const fresh = await createReport(msg, userId);
      return answer(fresh
        ? '🚩 Shikoyat adminga yuborildi. Yozmasligini istasangiz, «Bloklash»ni bosing.'
        : 'Bu xabar ustidan allaqachon shikoyat qilgansiz.', true);
    }

    // Javob berish: r:<xabar raqami> — faqat xabarni olgan odam bosa oladi
    if (cmd === 'r') {
      const msg = await getMessage(Number(sub));
      if (!msg || msg.recipientId !== userId) return answer('⚠️ Xabar topilmadi.', true);
      if (await isBlockedBy(msg.senderId, userId)) {
        return answer('🚫 Bu foydalanuvchi sizdan xabar qabul qilmaydi.', true);
      }
      await answer();
      return showPrompt(chatId, userId, msg.senderId, {
        isReply: true, quoteId: msg.senderMessageId, via: msg.matchId ? `m:${msg.matchId}` : null,
      });
    }

    // Yana yuborish: a:<xabar raqami> — faqat yuboruvchi bosa oladi
    if (cmd === 'a') {
      const msg = await getMessage(Number(sub));
      if (!msg || msg.senderId !== userId) return answer('⚠️ Xabar topilmadi.', true);
      const target = await getUser(msg.recipientId);
      if (!target) return answer('⚠️ Foydalanuvchi topilmadi.', true);
      await answer();
      await removeMessage(chatId, messageId);
      // Anketadan yozilgan bo'lsa, Telegram ismi emas, anketadagi ism ko'rinadi
      if (msg.profileId && Number(msg.isReply) !== 1) {
        return showPrompt(chatId, userId, msg.recipientId, {
          profileName: await profileName(msg.recipientId), via: 'p',
        });
      }
      return showPrompt(chatId, userId, msg.recipientId, {
        isReply: Number(msg.isReply) === 1,
        targetName: Number(msg.isReply) === 1 ? null : (target.firstName || 'Foydalanuvchi'),
        via: msg.matchId ? `m:${msg.matchId}` : null,
      });
    }

    // Suhbat oynasini yopish: end:<xabar raqami>
    if (cmd === 'end') {
      const user = await getUser(userId);
      if (user?.pendingPromptMessageId === messageId) await clearPending(userId);
      await answer('✅ Suhbat yakunlandi');
      try {
        await tg('editMessageReplyMarkup', {
          chat_id: chatId,
          message_id: messageId,
          reply_markup: sentKeyboard(Number(sub), false),
        });
      } catch (_) {}
      return;
    }

    // Bloklash / blokdan chiqarish: b:<xabar raqami>, u:<xabar raqami>
    if (cmd === 'b' || cmd === 'u') {
      const msg = await getMessage(Number(sub));
      if (!msg || msg.recipientId !== userId) return answer('⚠️ Xabar topilmadi.', true);

      if (cmd === 'b') {
        await addBlock(userId, msg.senderId);
        await answer('🚫 Yuboruvchi bloklandi. U endi sizga yoza olmaydi.', true);
      } else {
        await removeBlock(userId, msg.senderId);
        await answer('🔓 Blokdan chiqarildi.', true);
      }
      try {
        await tg('editMessageReplyMarkup', {
          chat_id: chatId,
          message_id: messageId,
          reply_markup: deliveredKeyboard(msg.id, cmd === 'b', msg.matchId, !!msg.profileId),
        });
      } catch (_) {}
      return;
    }

    // Barcha bloklarni tozalash
    if (cmd === 'ub') {
      await clearBlocks(userId);
      await answer('🔓 Barcha bloklar olib tashlandi.', true);
      await removeMessage(chatId, messageId);
      return showHome(chatId, userId);
    }

    // ---- Eski versiya tugmalari ----
    if (cmd === 'reply' || cmd === 'again') {
      const targetId = Number(sub);
      if (!Number.isSafeInteger(targetId) || targetId === userId) return answer();
      const ok = cmd === 'reply'
        ? await hadConversation(targetId, userId)
        : await hadConversation(userId, targetId);
      const target = ok ? await getUser(targetId) : null;
      if (!target) return answer('⚠️ Xabar topilmadi.', true);
      if (await isBlockedBy(targetId, userId)) {
        return answer('🚫 Bu foydalanuvchi sizdan xabar qabul qilmaydi.', true);
      }
      await answer();
      if (cmd === 'again') await removeMessage(chatId, messageId);
      return showPrompt(chatId, userId, targetId, {
        isReply: cmd === 'reply',
        targetName: cmd === 'again' ? (target.firstName || 'Foydalanuvchi') : null,
      });
    }

    return answer();
  } catch (error) {
    console.error('Callback handler error:', error?.description || error?.message || error);
    await answer('⚠️ Xatolik yuz berdi. Qayta urinib ko‘ring.', true);
  } finally {
    await answer();
  }
}
