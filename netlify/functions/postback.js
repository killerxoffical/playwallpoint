'use strict';

const crypto = require('crypto');
const { sanitizeKey, roundGems, rtdbRequest, rtdbTransaction } = require('./_firebase');
const { resolveOfferIcon } = require('./_offerIcon');
const { notifyOfferCompleted } = require('./_telegram');

let _cachedSecrets = null;
let _cachedSecretsAt = 0;
const SECRETS_TTL_MS = 5 * 60 * 1000;

async function getValidPostbackSecrets() {
  const list = [];
  const envPrimary = String(process.env.GAINTWALL_POSTBACK_SECRET || '').trim();
  const envLegacy = String(process.env.GAINTWALL_LEGACY_POSTBACK_SECRET || '').trim();
  if (envPrimary) list.push(envPrimary);
  if (envLegacy && !list.includes(envLegacy)) list.push(envLegacy);

  const now = Date.now();
  if (!_cachedSecrets || now - _cachedSecretsAt >= SECRETS_TTL_MS) {
    try {
      const res = await rtdbRequest('private_secrets/gaintwall');
      if (res && res.ok && res.data && typeof res.data === 'object') {
        _cachedSecrets = res.data;
        _cachedSecretsAt = now;
      }
    } catch {}
  }

  if (_cachedSecrets) {
    const dbPrimary = String(_cachedSecrets.postbackSecret || '').trim();
    const dbLegacy = String(_cachedSecrets.legacyPostbackSecret || '').trim();
    if (dbPrimary && !list.includes(dbPrimary)) list.push(dbPrimary);
    if (dbLegacy && !list.includes(dbLegacy)) list.push(dbLegacy);
  }

  return list;
}

function calculateSha256Hex(data) {
  return crypto.createHash('sha256').update(String(data)).digest('hex');
}

function timingSafeHexEqual(a, b) {
  const s1 = String(a || '').trim().toLowerCase();
  const s2 = String(b || '').trim().toLowerCase();
  if (!s1 || s1.length !== s2.length) return false;
  return crypto.timingSafeEqual(Buffer.from(s1, 'utf8'), Buffer.from(s2, 'utf8'));
}

function pickParam(q, ...keys) {
  for (const k of keys) {
    if (q[k] !== undefined && q[k] !== null && String(q[k]).trim() !== '') {
      return String(q[k]).trim();
    }
  }
  return '';
}

function parsePostbackParams(query = {}) {
  return {
    userId: pickParam(query, 'user_id', 'userId', 'uid'),
    offerId: pickParam(query, 'offer_id', 'offerId'),
    offerName: pickParam(query, 'offer_name', 'offerName') || 'PlayWallPoint Offer',
    offerIcon: pickParam(query, 'offer_icon', 'icon', 'image_url', 'image', 'offer_image'),
    eventId: pickParam(query, 'event_id', 'eventId'),
    eventName: pickParam(query, 'event_name', 'eventName'),
    payout: Number(pickParam(query, 'payout') || 0),
    reward: Number(pickParam(query, 'reward', 'amount') || 0),
    txId: pickParam(query, 'transaction_id', 'transactionId', 'txId', 'txid'),
    status: (pickParam(query, 'status') || 'approved').toLowerCase(),
    ip: pickParam(query, 'ip'),
    country: pickParam(query, 'country'),
    sub1: pickParam(query, 'aff_sub', 'sub1'),
    sub2: pickParam(query, 'aff_sub2', 'sub2'),
    device: pickParam(query, 'device'),
    currency: pickParam(query, 'currency') || 'GEMS',
    hash: pickParam(query, 'hash', 'sig', 'signature'),
  };
}

function buildExpectedHash(userId, offerId, txId, secret) {
  return calculateSha256Hex(`${userId}${offerId}${txId}${secret}`);
}

exports.handler = async (event) => {
  if (event.httpMethod !== 'GET' && event.httpMethod !== 'POST') {
    return { statusCode: 405, body: 'Method Not Allowed' };
  }

  let paramsObj = event.queryStringParameters || {};
  if (event.httpMethod === 'POST' && event.body) {
    try {
      const bodyParsed = JSON.parse(event.body);
      paramsObj = { ...paramsObj, ...bodyParsed };
    } catch {
      const usp = new URLSearchParams(event.body);
      paramsObj = { ...paramsObj, ...Object.fromEntries(usp.entries()) };
    }
  }

  const p = parsePostbackParams(paramsObj);
  if (!p.hash || !p.userId || !p.offerId || !p.txId) {
    return { statusCode: 400, body: 'Missing required parameters' };
  }

  const validSecrets = await getValidPostbackSecrets();
  if (!validSecrets.length) {
    console.error('[Postback] GAINTWALL_POSTBACK_SECRET is not configured');
    return { statusCode: 500, body: 'Server not configured' };
  }

  const hashMatched = validSecrets.some((sec) =>
    timingSafeHexEqual(p.hash, buildExpectedHash(p.userId, p.offerId, p.txId, sec))
  );
  if (!hashMatched) {
    console.warn('[Postback] Hash mismatch for tx:', p.txId, 'user:', p.userId);
    return { statusCode: 400, body: 'Unauthorized' };
  }

  const uid = sanitizeKey(p.userId);
  const txKey = sanitizeKey(p.txId);
  const now = Date.now();
  const absGems = roundGems(Math.abs(Number.isFinite(p.reward) ? p.reward : 0));
  const sourceIp = (event.headers && (event.headers['x-nf-client-connection-ip'] || event.headers['x-forwarded-for'])) || p.ip || '';

  try {
    // Check/record postback state with idempotency
    const pbPath = `postbacks/${txKey}`;
    const existingRes = await rtdbRequest(pbPath);
    const prev = existingRes.data;

    if (p.status === 'approved') {
      if (prev && prev.status === 'approved') {
        return { statusCode: 200, body: 'OK' };
      }

      let updatedBalance = undefined;
      if (absGems > 0) {
        const txRes = await rtdbTransaction(`users/${uid}`, (user) => {
          const u = user && typeof user === 'object' ? { ...user } : { uid };
          u.uid = u.uid || uid;
          u.gems = roundGems((Number(u.gems) || 0) + absGems);
          u.totalEarned = roundGems((Number(u.totalEarned) || 0) + absGems);
          u.completedOffers = Number(u.completedOffers || 0) + 1;
          u.updatedAt = now;
          return u;
        });
        if (txRes && txRes.data && typeof txRes.data === 'object') {
          updatedBalance = txRes.data.gems;
        }
      }

      let resolvedIcon = '';
      try {
        resolvedIcon = await resolveOfferIcon({
          offerId: p.offerId,
          offerName: p.offerName,
          eventName: p.eventName,
          explicitIcon: p.offerIcon,
        });
      } catch {}

      await rtdbRequest(`users/${uid}/history/${txKey}`, {
        method: 'PUT',
        body: {
          id: txKey,
          transactionId: p.txId,
          type: 'offer_credit',
          offerId: p.offerId,
          offerName: p.offerName,
          offerIcon: resolvedIcon || undefined,
          eventId: p.eventId,
          eventName: p.eventName,
          gems: absGems,
          payoutUsd: Number.isFinite(p.payout) ? p.payout : 0,
          status: 'approved',
          country: p.country,
          createdAt: now,
        },
      });

      await rtdbRequest(pbPath, {
        method: 'PUT',
        body: {
          id: txKey,
          transactionId: p.txId,
          uid,
          offerId: p.offerId,
          offerName: p.offerName,
          offerIcon: resolvedIcon || undefined,
          eventId: p.eventId,
          eventName: p.eventName,
          payoutUsd: Number.isFinite(p.payout) ? p.payout : 0,
          rewardGems: absGems,
          status: 'approved',
          country: p.country,
          userIp: p.ip,
          serverIp: sourceIp,
          device: p.device,
          sub1: p.sub1,
          sub2: p.sub2,
          creditedAt: now,
          updatedAt: now,
        },
      });

      if (absGems > 0) {
        await notifyOfferCompleted(uid, {
          offerName: p.offerName,
          eventName: p.eventName,
          gems: absGems,
          newBalance: updatedBalance,
          status: 'approved',
        }).catch(() => {});
      }
    } else if (p.status === 'rejected') {
      if (prev && prev.status === 'rejected') {
        return { statusCode: 200, body: 'OK' };
      }

      const deductAmount = prev && prev.rewardGems ? roundGems(prev.rewardGems) : absGems;
      if (prev && prev.status === 'approved' && deductAmount > 0) {
        await rtdbTransaction(`users/${uid}`, (user) => {
          const u = user && typeof user === 'object' ? { ...user } : { uid };
          u.gems = roundGems(Math.max(0, (Number(u.gems) || 0) - deductAmount));
          u.updatedAt = now;
          return u;
        });
      }

      await rtdbRequest(`users/${uid}/history/${txKey}_rev`, {
        method: 'PUT',
        body: {
          id: `${txKey}_rev`,
          transactionId: p.txId,
          type: 'offer_reversal',
          offerId: p.offerId,
          offerName: p.offerName,
          gems: -deductAmount,
          payoutUsd: Number.isFinite(p.payout) ? -Math.abs(p.payout) : 0,
          status: 'rejected',
          createdAt: now,
        },
      });

      await rtdbRequest(pbPath, {
        method: 'PATCH',
        body: {
          id: txKey,
          transactionId: p.txId,
          uid,
          offerId: p.offerId,
          offerName: p.offerName,
          rewardGems: deductAmount,
          status: 'rejected',
          reversedAt: now,
          updatedAt: now,
        },
      });
    } else {
      // pending or other intermediate state
      await rtdbRequest(pbPath, {
        method: 'PATCH',
        body: {
          id: txKey,
          transactionId: p.txId,
          uid,
          offerId: p.offerId,
          offerName: p.offerName,
          payoutUsd: Number.isFinite(p.payout) ? p.payout : 0,
          rewardGems: absGems,
          status: p.status,
          country: p.country,
          userIp: p.ip,
          updatedAt: now,
        },
      });
    }

    return {
      statusCode: 200,
      headers: { 'Content-Type': 'text/plain' },
      body: 'OK',
    };
  } catch (err) {
    console.error('[Postback Error]:', err);
    return { statusCode: 500, body: 'Internal Server Error' };
  }
};

exports._test = {
  calculateSha256Hex,
  timingSafeHexEqual,
  parsePostbackParams,
  buildExpectedHash,
};
