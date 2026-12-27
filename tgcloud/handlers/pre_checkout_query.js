import { api } from 'sdk';
import { checkoutError } from '../lib/premium.js';
import { giftCheckoutError } from '../lib/gifts.js';

// Telegram to'lovdan oldin so'raydi; 10 soniya ichida javob berish shart.
export default async function handler(query) {
  if (!query?.id || !query.from) return;
  let error;
  try {
    error = String(query.invoice_payload).startsWith('gift:')
      ? await giftCheckoutError(query)
      : await checkoutError(query);
  } catch (e) {
    console.error('pre_checkout error:', e?.message || e);
    error = 'Xatolik yuz berdi. Birozdan keyin qayta urinib ko‘ring.';
  }
  await api.answerPreCheckoutQuery({
    pre_checkout_query_id: query.id,
    ok: !error,
    ...(error ? { error_message: error } : {}),
  });
}
