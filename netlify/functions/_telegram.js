'use strict';

const { rtdbRequest, roundGems } = require('./_firebase');

let _cachedToken = '';
let _cachedAt = 0;
const TOKEN_TTL_MS = 5 * 60 * 1000;

let _cachedRates = null;
let _cachedRatesAt = 0;

async function getGemRates() {
  const now = Date.now();
  if (_cachedRates && now - _cachedRatesAt < TOKEN_TTL_MS) {
    return _cachedRates;
  }
  let gemToBdt = 1;
  let gemsPerUsdt = 120;
  try {
    const res = await rtdbRequest('settings');
    const cfg = res && res.ok && res.data && typeof res.data === 'object' ? res.data : {};
    if (Number(cfg.gemToBdt) > 0) gemToBdt = Number(cfg.gemToBdt);
    if (Number(cfg.gemsPerUsdt) > 0) gemsPerUsdt = Number(cfg.gemsPerUsdt);
  } catch {}
  _cachedRates = { gemToBdt, gemsPerUsdt };
  _cachedRatesAt = now;
  return _cachedRates;
}

function formatMoneyPair(gems, rates) {
  const g = Number(gems || 0);
  const bdt = Math.round(g * (rates.gemToBdt || 1) * 100) / 100;
  const usd = Math.round((g / (rates.gemsPerUsdt || 120)) * 100) / 100;
  const bdtText = Number.isInteger(bdt) ? bdt.toLocaleString('en-US') : bdt.toFixed(2);
  return `৳${bdtText} / $${usd.toFixed(2)}`;
}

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
    const rates = await getGemRates();
    const rewardMoney = formatMoneyPair(g, rates);
    const balMoney = formatMoneyPair(bal, rates);

    let msg;
    if (status === 'rejected') {
      msg =
        `⚠️ <b>Offer Reversed</b>\n\n` +
        `🎮 <b>Offer:</b> ${safeOffer}\n` +
        (safeEvent ? `📌 <b>Mission:</b> ${safeEvent}\n` : '') +
        `💎 <b>Deducted:</b> -${g} Gems (≈ ${rewardMoney})\n` +
        `💰 <b>Current Balance:</b> ${bal} Gems (≈ ${balMoney})`;
    } else {
      msg =
        `🎉 <b>Quest Completed!</b>\n\n` +
        `🎮 <b>Game / Offer:</b> ${safeOffer}\n` +
        (safeEvent ? `✅ <b>Mission:</b> ${safeEvent}\n` : '') +
        `💎 <b>Reward Earned:</b> +${g} Gems (≈ ${rewardMoney})\n` +
        `💰 <b>New Balance:</b> ${bal} Gems (≈ ${balMoney})\n\n` +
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
  getGemRates,
  formatMoneyPair,
  escapeHtml,
  tgApi,
  sendTelegramMessage,
  notifyOfferCompleted,
};
