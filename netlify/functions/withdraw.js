'use strict';

const crypto = require('crypto');
const { sanitizeKey, roundGems, rtdbRequest, rtdbTransaction, verifyFirebaseIdToken } = require('./_firebase');

const SUPPORTED_METHODS = {
  bkash: { label: 'bKash', currency: 'BDT', type: 'mobile_bd' },
  nagad: { label: 'Nagad', currency: 'BDT', type: 'mobile_bd' },
  rocket: { label: 'Rocket', currency: 'BDT', type: 'mobile_bd' },
  binance: { label: 'Binance Pay / USDT', currency: 'USDT', type: 'crypto' },
};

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
    const uid = sanitizeKey(caller.uid);

    const body = JSON.parse(event.body || '{}');
    const method = String(body.method || '').trim().toLowerCase();
    const account = String(body.account || '').trim();
    const gemsRequested = roundGems(body.gems);
    const network = String(body.network || 'Binance Pay ID').trim().slice(0, 40);

    const methodSpec = SUPPORTED_METHODS[method];
    if (!methodSpec) {
      return { statusCode: 400, body: JSON.stringify({ ok: false, error: 'Unsupported withdrawal method' }) };
    }
    if (!account || account.length < 4 || account.length > 120) {
      return { statusCode: 400, body: JSON.stringify({ ok: false, error: 'Enter a valid account number / wallet ID' }) };
    }
    if (methodSpec.type === 'mobile_bd' && !/^01[3-9]\d{8,9}$/.test(account.replace(/\s+/g, ''))) {
      return { statusCode: 400, body: JSON.stringify({ ok: false, error: 'Enter a valid Bangladesh 11-digit number (e.g. 017xxxxxxxx)' }) };
    }
    if (!Number.isFinite(gemsRequested) || gemsRequested <= 0) {
      return { statusCode: 400, body: JSON.stringify({ ok: false, error: 'Invalid Gems amount' }) };
    }

    // Load live payout settings
    const cfgRes = await rtdbRequest('settings/payout');
    const cfg = (cfgRes.data && typeof cfgRes.data === 'object') ? cfgRes.data : {};
    const gemToBdt = Number(cfg.gemToBdt || 1);
    const gemsPerUsdt = Number(cfg.gemsPerUsdt || 120);
    const minWithdrawGems = Number(method === 'binance' ? (cfg.minBinanceGems || 120) : (cfg.minWithdrawGems || 50));

    if (cfg.methods && cfg.methods[method] === false) {
      return { statusCode: 400, body: JSON.stringify({ ok: false, error: `${methodSpec.label} withdrawals are currently paused` }) };
    }
    if (gemsRequested < minWithdrawGems) {
      return {
        statusCode: 400,
        body: JSON.stringify({ ok: false, error: `Minimum withdrawal for ${methodSpec.label} is ${minWithdrawGems} Gems` }),
      };
    }

    // Atomic balance check & deduction
    let userSnapshot = null;
    await rtdbTransaction(`users/${uid}`, (user) => {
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
      next.pendingWithdrawGems = roundGems((Number(next.pendingWithdrawGems) || 0) + gemsRequested);
      next.updatedAt = Date.now();
      userSnapshot = next;
      return next;
    });

    const now = Date.now();
    const wid = `WD-${now}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
    const payoutAmount =
      methodSpec.currency === 'USDT'
        ? Math.round((gemsRequested / gemsPerUsdt) * 100) / 100
        : Math.round(gemsRequested * gemToBdt * 100) / 100;

    const record = {
      id: wid,
      uid,
      email: caller.email || (userSnapshot && userSnapshot.email) || '',
      userName: caller.name || (userSnapshot && userSnapshot.name) || 'User',
      method,
      methodLabel: methodSpec.label,
      currency: methodSpec.currency,
      account: account.replace(/\s+/g, ''),
      network: method === 'binance' ? network : methodSpec.label,
      gems: gemsRequested,
      payoutAmount,
      status: 'pending',
      adminNote: '',
      createdAt: now,
      updatedAt: now,
    };

    await rtdbRequest(`withdrawals/${wid}`, { method: 'PUT', body: record });
    await rtdbRequest(`users/${uid}/history/${wid}`, {
      method: 'PUT',
      body: {
        id: wid,
        type: 'withdraw',
        offerName: `${methodSpec.label} Withdrawal (${account})`,
        gems: -gemsRequested,
        payoutAmount,
        currency: methodSpec.currency,
        status: 'pending',
        createdAt: now,
      },
    });

    return {
      statusCode: 200,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ok: true, withdrawal: record, newGems: userSnapshot.gems }),
    };
  } catch (err) {
    const code = err.message;
    if (code === 'INSUFFICIENT_GEMS') {
      return { statusCode: 400, body: JSON.stringify({ ok: false, error: 'Insufficient Gems balance' }) };
    }
    if (code === 'USER_BANNED') {
      return { statusCode: 403, body: JSON.stringify({ ok: false, error: 'Your account has been suspended' }) };
    }
    if (code === 'USER_NOT_FOUND') {
      return { statusCode: 404, body: JSON.stringify({ ok: false, error: 'User profile not initialized yet' }) };
    }
    console.error('[Withdraw Error]:', err);
    return { statusCode: 500, body: JSON.stringify({ ok: false, error: 'Failed to process withdrawal' }) };
  }
};
