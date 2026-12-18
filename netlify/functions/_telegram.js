'use strict';

const { rtdbRequest, roundGems } = require('./_firebase');

let _cachedToken = '';
let _cachedAt = 0;
const TOKEN_TTL_MS = 5 * 60 * 1000;

async function getTelegramBotToken() {
  const envToken = String(process.env.TELEGRAM_BOT_TOKEN || '').trim();
  if (envToken) return envToken;

  const now = Date.now();
  if (_cachedToken && now - _cachedAt < TOKEN_TTL_MS) {
    return _cachedToken;
  }

  try {
    const res = await rtdbRequest('private_secrets/telegram');
    if (res && res.ok && res.data && typeof res.data === 'object') {
      const dbToken = String(res.data.botToken || res.data.token || '').trim();
      if (dbToken) {
        _cachedToken = dbToken;
        _cachedAt = now;
        return dbToken;
      }
    }
  } catch {}

  return '';
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

async function tgApi(method, payload = {}) {
  const token = await getTelegramBotToken();
  if (!token) {
    return { ok: false, description: 'Telegram bot token not configured' };
  }

  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => ({}));
    return {
      ok: Boolean(res.ok && data && data.ok),
      status: res.status,
      result: data ? data.result : null,
      description: (data && data.description) || `HTTP ${res.status}`,
    };
  } catch (err) {
    return { ok: false, description: err.message || 'Telegram request failed' };
  }
}

async function sendTelegramMessage(chatId, text, extra = {}) {
  const cleanId = String(chatId || '').trim();
  if (!cleanId) return { ok: false, description: 'Missing chatId' };
  return tgApi('sendMessage', {
    chat_id: cleanId,
    text,
    parse_mode: 'HTML',
    disable_web_page_preview: true,
    ...extra,
  });
}

async function notifyOfferCompleted(uid, { offerName, eventName, gems, newBalance, status = 'approved' } = {}) {
  try {
    if (!uid) return { ok: false, skipped: true };
    const userRes = await rtdbRequest(`users/${uid}`);
    const u = userRes && userRes.ok && userRes.data && typeof userRes.data === 'object' ? userRes.data : null;
    const chatId = u ? String(u.telegramChatId || '').trim() : '';
    if (!chatId) return { ok: false, skipped: true };

    const safeOffer = escapeHtml(offerName || 'PlayWallPoint Offer');
    const safeEvent = eventName ? escapeHtml(eventName) : '';
    const g = roundGems(gems || 0);
    const bal = roundGems(newBalance !== undefined ? newBalance : Number(u.gems || 0));
    const usd = (g / 1000).toFixed(2);

    let msg;
    if (status === 'rejected') {
      msg =
        `⚠️ <b>Offer Reversed</b>\n\n` +
        `🎮 <b>Offer:</b> ${safeOffer}\n` +
        (safeEvent ? `📌 <b>Mission:</b> ${safeEvent}\n` : '') +
        `💎 <b>Deducted:</b> -${g} Gems\n` +
        `💰 <b>Current Balance:</b> ${bal} Gems`;
    } else {
      msg =
        `🎉 <b>Quest Completed!</b>\n\n` +
        `🎮 <b>Game / Offer:</b> ${safeOffer}\n` +
        (safeEvent ? `✅ <b>Mission:</b> ${safeEvent}\n` : '') +
        `💎 <b>Reward Earned:</b> +${g} Gems (≈ $${usd})\n` +
        `💰 <b>New Balance:</b> ${bal} Gems\n\n` +
        `<i>Keep playing on PlayWallPoint to earn more!</i>`;
    }

    return await sendTelegramMessage(chatId, msg, {
      reply_markup: {
        inline_keyboard: [
          [
            { text: '💰 Check Balance', callback_data: 'cb_balance' },
            { text: '🔗 Referral Link', callback_data: 'cb_referral' },
          ],
        ],
      },
    });
  } catch (err) {
    console.warn('[Telegram Notify] Non-fatal error:', err.message);
    return { ok: false, description: err.message };
  }
}

module.exports = {
  getTelegramBotToken,
  escapeHtml,
  tgApi,
  sendTelegramMessage,
  notifyOfferCompleted,
};
