'use strict';

const crypto = require('crypto');
const { sanitizeKey, roundGems, rtdbRequest } = require('./_firebase');
const { tgApi, sendTelegramMessage, escapeHtml, getGemRates, formatMoneyPair } = require('./_telegram');

const SITE_URL = 'https://playwallpoint.netlify.app';

function makeRefCode(uid) {
  const hex = crypto.createHash('sha256').update(`pwp_ref_v1:${uid}`).digest('hex').toUpperCase();
  const alphabet = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
  let out = 'PWP';
  for (let i = 0; i < 6; i++) {
    const byte = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
    out += alphabet[byte % alphabet.length];
  }
  return out;
}

function mainMenuKeyboard(isConnected = false) {
  const rows = [
    [
      { text: '💰 Check Balance', callback_data: 'cb_balance' },
      { text: '🔗 Referral Link', callback_data: 'cb_referral' },
    ],
    [
      { text: '🆔 My Chat ID', callback_data: 'cb_id' },
      { text: '🌐 Open PlayWallPoint', url: SITE_URL },
    ],
  ];
  if (isConnected) {
    rows.push([{ text: '🔌 Disconnect Account', callback_data: 'cb_disconnect' }]);
  }
  return { inline_keyboard: rows };
}

async function getLinkedUser(chatId) {
  const cleanId = sanitizeKey(chatId);
  if (!cleanId) return null;
  const linkRes = await rtdbRequest(`telegramLinks/${cleanId}`);
  const uid = linkRes && linkRes.ok && linkRes.data ? sanitizeKey(linkRes.data) : '';
  if (!uid) return null;

  const userRes = await rtdbRequest(`users/${uid}`);
  if (!userRes || !userRes.ok || !userRes.data || typeof userRes.data !== 'object') {
    return null;
  }
  return { uid, user: userRes.data };
}

async function handleStart(chatId, firstName) {
  const name = escapeHtml(firstName || 'Player');
  const linked = await getLinkedUser(chatId);

  let statusLine;
  if (linked) {
    const accName = escapeHtml(linked.user.name || 'Player');
    statusLine = `✅ <b>Status:</b> Connected to <b>${accName}</b>`;
  } else {
    statusLine =
      `🔗 <b>How to Connect:</b>\n` +
      `1️⃣ Tap your Chat ID below to copy it:\n` +
      `<code>${escapeHtml(chatId)}</code>\n` +
      `2️⃣ Open <b>PlayWallPoint → Profile → Telegram Bot Alerts</b>\n` +
      `3️⃣ Paste your Chat ID and click <b>Connect</b>!`;
  }

  const msg =
    `👋 <b>Welcome to PlayWallPoint Bot, ${name}!</b>\n\n` +
    `🆔 <b>Your Telegram Chat ID:</b> <code>${escapeHtml(chatId)}</code>\n\n` +
    `${statusLine}\n\n` +
    `🔔 Once connected, you will receive instant notifications whenever a game mission or offer completes!\n\n` +
    `Use the buttons below anytime:`;

  await sendTelegramMessage(chatId, msg, { reply_markup: mainMenuKeyboard(Boolean(linked)) });
}

async function handleBalance(chatId) {
  const linked = await getLinkedUser(chatId);
  if (!linked) {
    await sendTelegramMessage(
      chatId,
      `⚠️ <b>Account Not Connected Yet</b>\n\n` +
        `Your Chat ID: <code>${escapeHtml(chatId)}</code>\n\n` +
        `Copy your Chat ID above and paste it in <b>PlayWallPoint → Profile → Telegram Bot Alerts</b> to check your balance here.`,
      { reply_markup: mainMenuKeyboard() }
    );
    return;
  }

  const u = linked.user;
  const gems = roundGems(u.gems || 0);
  const totalEarned = roundGems(u.totalEarned || 0);
  const completed = Number(u.completedOffers || 0);
  const rates = await getGemRates();
  const balMoney = formatMoneyPair(gems, rates);
  const earnedMoney = formatMoneyPair(totalEarned, rates);

  const msg =
    `💰 <b>Your PlayWallPoint Balance</b>\n\n` +
    `👤 <b>Account:</b> ${escapeHtml(u.name || 'Player')}\n` +
    `💎 <b>Available Gems:</b> <b>${gems} Gems</b> (≈ ${balMoney})\n` +
    `🏆 <b>Total Earned:</b> ${totalEarned} Gems (≈ ${earnedMoney})\n` +
    `🎮 <b>Completed Quests:</b> ${completed}\n\n` +
    `<i>Use /referral to get your invite link & earn bonus Gems!</i>`;

  await sendTelegramMessage(chatId, msg, { reply_markup: mainMenuKeyboard(true) });
}

async function handleReferral(chatId) {
  const linked = await getLinkedUser(chatId);
  if (!linked) {
    await sendTelegramMessage(
      chatId,
      `⚠️ <b>Account Not Connected Yet</b>\n\n` +
        `Your Chat ID: <code>${escapeHtml(chatId)}</code>\n\n` +
        `Connect your Chat ID in <b>PlayWallPoint → Profile → Telegram Bot Alerts</b> first to get your personal referral link.`,
      { reply_markup: mainMenuKeyboard() }
    );
    return;
  }

  const u = linked.user;
  const code = String(u.referralCode || '').trim().toUpperCase() || makeRefCode(linked.uid);
  const refLink = `${SITE_URL}/?ref=${encodeURIComponent(code)}`;
  const refCount = u.referrals && typeof u.referrals === 'object' ? Object.keys(u.referrals).length : 0;
  const refEarned = roundGems(u.referralEarningsTotal || 0);

  const msg =
    `🔗 <b>Your PlayWallPoint Referral Link</b>\n\n` +
    `🎟️ <b>Referral Code:</b> <code>${escapeHtml(code)}</code>\n` +
    `🌐 <b>Invite Link:</b>\n<code>${escapeHtml(refLink)}</code>\n\n` +
    `👥 <b>Total Invited Friends:</b> ${refCount}\n` +
    `💎 <b>Referral Bonus Earned:</b> ${refEarned} Gems\n\n` +
    `<i>Share your link with friends — earn commission every time they complete offers!</i>`;

  await sendTelegramMessage(chatId, msg, { reply_markup: mainMenuKeyboard(true) });
}

async function handleDisconnect(chatId) {
  const cleanId = sanitizeKey(chatId);
  const linked = await getLinkedUser(chatId);
  if (!linked) {
    await sendTelegramMessage(
      chatId,
      `ℹ️ <b>No Account Connected</b>\n\nThis Telegram is not currently linked to any PlayWallPoint account.`,
      { reply_markup: mainMenuKeyboard(false) }
    );
    return;
  }

  const accName = escapeHtml(linked.user.name || 'Player');
  if (cleanId) {
    await rtdbRequest(`telegramLinks/${cleanId}`, { method: 'DELETE' }).catch(() => {});
  }
  await rtdbRequest(`users/${linked.uid}`, {
    method: 'PATCH',
    body: { telegramChatId: '', telegramConnectedAt: null },
  });

  await sendTelegramMessage(
    chatId,
    `🔌 <b>Account Disconnected!</b>\n\n` +
      `👤 <b>Unlinked Account:</b> ${accName}\n` +
      `You will no longer receive notifications here. You can reconnect anytime from <b>PlayWallPoint → Profile → Telegram Bot Alerts</b>.`,
    { reply_markup: mainMenuKeyboard(false) }
  );
}

exports.handler = async (event) => {
  if (event.httpMethod === 'GET') {
    return {
      statusCode: 200,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ok: true, bot: '@playwallpoint_bot' }),
    };
  }

  if (event.httpMethod !== 'POST') {
    return { statusCode: 405, body: 'Method Not Allowed' };
  }

  try {
    const update = JSON.parse(event.body || '{}');

    if (update.callback_query) {
      const cq = update.callback_query;
      const chatId = cq.message && cq.message.chat ? String(cq.message.chat.id) : String(cq.from.id);
      const data = String(cq.data || '');

      await tgApi('answerCallbackQuery', { callback_query_id: cq.id }).catch(() => {});

      if (data === 'cb_balance') {
        await handleBalance(chatId);
      } else if (data === 'cb_referral') {
        await handleReferral(chatId);
      } else if (data === 'cb_id') {
        const linked = await getLinkedUser(chatId);
        await sendTelegramMessage(
          chatId,
          `🆔 <b>Your Telegram Chat ID:</b>\n<code>${escapeHtml(chatId)}</code>\n\n<i>Tap to copy, then paste it in PlayWallPoint → Profile → Telegram Bot Alerts.</i>`,
          { reply_markup: mainMenuKeyboard(Boolean(linked)) }
        );
      } else if (data === 'cb_disconnect') {
        await handleDisconnect(chatId);
      }

      return { statusCode: 200, body: 'OK' };
    }

    if (update.message && update.message.chat) {
      const msg = update.message;
      const chatId = String(msg.chat.id);
      const text = String(msg.text || '').trim();
      const firstName = (msg.from && msg.from.first_name) || '';
      const cmd = text.split(/\s+/)[0].toLowerCase().split('@')[0];

      if (cmd === '/start' || cmd === '/help') {
        await handleStart(chatId, firstName);
      } else if (cmd === '/balance' || cmd === '/gems') {
        await handleBalance(chatId);
      } else if (cmd === '/referral' || cmd === '/refer' || cmd === '/invite') {
        await handleReferral(chatId);
      } else if (cmd === '/id' || cmd === '/chatid') {
        const linked = await getLinkedUser(chatId);
        await sendTelegramMessage(
          chatId,
          `🆔 <b>Your Telegram Chat ID:</b> <code>${escapeHtml(chatId)}</code>`,
          { reply_markup: mainMenuKeyboard(Boolean(linked)) }
        );
      } else if (cmd === '/disconnect' || cmd === '/unlink') {
        await handleDisconnect(chatId);
      } else {
        await handleStart(chatId, firstName);
      }
    }

    return { statusCode: 200, body: 'OK' };
  } catch (err) {
    console.error('[Telegram Bot Error]:', err);
    return { statusCode: 200, body: 'OK' };
  }
};
