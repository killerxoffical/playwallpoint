'use strict';

const { sanitizeKey, rtdbRequest, verifyFirebaseIdToken } = require('./_firebase');
const { sendTelegramMessage, escapeHtml } = require('./_telegram');

function jsonRes(statusCode, payload) {
  return {
    statusCode,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  };
}

exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') {
    return jsonRes(405, { ok: false, error: 'Method Not Allowed' });
  }

  const authHeader = event.headers && (event.headers.authorization || event.headers.Authorization);
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return jsonRes(401, { ok: false, error: 'Unauthorized' });
  }

  try {
    const idToken = authHeader.slice(7).trim();
    const verified = await verifyFirebaseIdToken(idToken);
    const uid = sanitizeKey(verified.uid);
    if (!uid) return jsonRes(401, { ok: false, error: 'Invalid user' });

    const body = JSON.parse(event.body || '{}');
    const action = String(body.action || 'connect').toLowerCase();

    const userRes = await rtdbRequest(`users/${uid}`);
    const userObj = userRes && userRes.ok && userRes.data && typeof userRes.data === 'object' ? userRes.data : {};
    const prevChatId = String(userObj.telegramChatId || '').trim();

    if (action === 'disconnect') {
      if (prevChatId) {
        await rtdbRequest(`telegramLinks/${sanitizeKey(prevChatId)}`, { method: 'DELETE' }).catch(() => {});
      }
      await rtdbRequest(`users/${uid}`, {
        method: 'PATCH',
        body: { telegramChatId: '', telegramConnectedAt: null },
      });
      return jsonRes(200, { ok: true, connected: false, chatId: '' });
    }

    const chatId = String(body.chatId || '').trim();
    if (!/^-?\d{5,20}$/.test(chatId)) {
      return jsonRes(400, { ok: false, error: 'Invalid Telegram Chat ID. Please copy the numeric ID from @playwallpoint_bot.' });
    }

    const existingLink = await rtdbRequest(`telegramLinks/${sanitizeKey(chatId)}`);
    const linkedUid = existingLink && existingLink.ok && existingLink.data ? sanitizeKey(existingLink.data) : '';
    if (linkedUid && linkedUid !== uid) {
      return jsonRes(409, { ok: false, error: 'This Telegram Chat ID is already connected to another PlayWallPoint account.' });
    }

    // Verify the bot can message this user (requires them to have pressed /start)
    const userName = escapeHtml(userObj.name || verified.name || 'Player');
    const sendRes = await sendTelegramMessage(
      chatId,
      `✅ <b>PlayWallPoint Connected!</b>\n\n` +
        `👤 <b>Account:</b> ${userName}\n` +
        `🔔 You will now receive instant notifications here whenever a game mission or offer completes!\n\n` +
        `Use /balance to check your Gems or /referral to get your invite link.`,
      {
        reply_markup: {
          inline_keyboard: [
            [
              { text: '💰 Check Balance', callback_data: 'cb_balance' },
              { text: '🔗 Referral Link', callback_data: 'cb_referral' },
            ],
          ],
        },
      }
    );

    if (!sendRes.ok) {
      return jsonRes(400, {
        ok: false,
        error: 'Could not send message to this Chat ID. Please open @playwallpoint_bot, press Start, and try again.',
      });
    }

    if (prevChatId && prevChatId !== chatId) {
      await rtdbRequest(`telegramLinks/${sanitizeKey(prevChatId)}`, { method: 'DELETE' }).catch(() => {});
    }

    await rtdbRequest(`telegramLinks/${sanitizeKey(chatId)}`, {
      method: 'PUT',
      body: uid,
    });
    await rtdbRequest(`users/${uid}`, {
      method: 'PATCH',
      body: {
        telegramChatId: chatId,
        telegramConnectedAt: Date.now(),
      },
    });

    return jsonRes(200, { ok: true, connected: true, chatId });
  } catch (err) {
    console.error('[Telegram Connect Error]:', err);
    return jsonRes(500, { ok: false, error: err.message || 'Server error' });
  }
};
