'use strict';

const crypto = require('crypto');
const { sanitizeKey, roundGems, rtdbRequest, rtdbTransaction, verifyFirebaseIdToken } = require('./_firebase');

exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') {
    return { statusCode: 405, body: JSON.stringify({ ok: false, error: 'Method Not Allowed' }) };
  }

  try {
    const authHeader = event.headers && (event.headers.authorization || event.headers.Authorization);
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return { statusCode: 401, body: JSON.stringify({ ok: false, error: 'Authentication required' }) };
    }

    const caller = await verifyFirebaseIdToken(authHeader.slice(7));
    const senderUid = sanitizeKey(caller.uid);

    const body = JSON.parse(event.body || '{}');
    const receiverUid = sanitizeKey(body.receiverUid || body.toUid || '');
    const gemsRequested = roundGems(body.gems);
    const note = String(body.note || '').trim().slice(0, 140);

    if (!receiverUid || receiverUid.length < 4) {
      return { statusCode: 400, body: JSON.stringify({ ok: false, error: 'Enter a valid Receiver UID' }) };
    }
    if (receiverUid === senderUid) {
      return { statusCode: 400, body: JSON.stringify({ ok: false, error: 'You cannot transfer Gems to your own UID' }) };
    }
    if (!Number.isFinite(gemsRequested) || gemsRequested <= 0) {
      return { statusCode: 400, body: JSON.stringify({ ok: false, error: 'Enter a valid Gems amount' }) };
    }

    const cfgRes = await rtdbRequest('settings/payout');
    const cfg = (cfgRes.data && typeof cfgRes.data === 'object') ? cfgRes.data : {};
    const minTransferGems = Math.max(1, Number(cfg.minTransferGems || 1));
    if (cfg.transferEnabled === false) {
      return { statusCode: 400, body: JSON.stringify({ ok: false, error: 'Point transfer is currently paused by Admin' }) };
    }
    if (gemsRequested < minTransferGems) {
      return {
        statusCode: 400,
        body: JSON.stringify({ ok: false, error: `Minimum transfer is ${minTransferGems} Gems` }),
      };
    }

    // Verify receiver exists and is not banned
    const recvRes = await rtdbRequest(`users/${receiverUid}`);
    const recvUser = recvRes && recvRes.data && typeof recvRes.data === 'object' ? recvRes.data : null;
    if (!recvUser) {
      return { statusCode: 404, body: JSON.stringify({ ok: false, error: 'Receiver UID not found' }) };
    }
    if (recvUser.banned === true) {
      return { statusCode: 400, body: JSON.stringify({ ok: false, error: 'Receiver account is suspended' }) };
    }

    // Atomic balance check & hold on sender
    let senderSnapshot = null;
    await rtdbTransaction(`users/${senderUid}`, (user) => {
      if (!user || typeof user !== 'object') {
        throw new Error('USER_NOT_FOUND');
      }
      if (user.banned === true) {
        throw new Error('USER_BANNED');
      }
      const curGems = roundGems(Number(user.gems) || 0);
      if (curGems < gemsRequested) {
        throw new Error('INSUFFICIENT_GEMS');
      }
      const next = { ...user };
      next.gems = roundGems(curGems - gemsRequested);
      next.pendingTransferGems = roundGems((Number(next.pendingTransferGems) || 0) + gemsRequested);
      next.updatedAt = Date.now();
      senderSnapshot = next;
      return next;
    });

    const now = Date.now();
    const tid = `TRF-${now}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;

    const record = {
      id: tid,
      senderUid,
      senderName: caller.name || (senderSnapshot && senderSnapshot.name) || 'User',
      senderEmail: caller.email || (senderSnapshot && senderSnapshot.email) || '',
      receiverUid,
      receiverName: recvUser.name || 'User',
      receiverEmail: recvUser.email || '',
      gems: gemsRequested,
      note,
      status: 'pending',
      adminNote: 'Pending admin approval',
      createdAt: now,
      updatedAt: now,
    };

    await rtdbRequest(`transfers/${tid}`, { method: 'PUT', body: record });
    await rtdbRequest(`users/${senderUid}/history/${tid}`, {
      method: 'PUT',
      body: {
        id: tid,
        type: 'transfer_out',
        offerName: `Transfer to UID ${receiverUid}`,
        receiverUid,
        gems: -gemsRequested,
        status: 'pending',
        adminNote: 'Pending admin approval',
        createdAt: now,
        updatedAt: now,
      },
    });

    return {
      statusCode: 200,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ok: true, transfer: record }),
    };
  } catch (err) {
    const msg =
      err.message === 'INSUFFICIENT_GEMS'
        ? 'Insufficient Gems balance'
        : err.message === 'USER_BANNED'
        ? 'Your account is suspended'
        : err.message || 'Transfer request failed';
    return {
      statusCode: err.status || 400,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ok: false, error: msg }),
    };
  }
};
