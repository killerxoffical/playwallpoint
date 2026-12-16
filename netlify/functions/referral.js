'use strict';

const crypto = require('crypto');
const { sanitizeKey, rtdbRequest, verifyFirebaseIdToken } = require('./_firebase');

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

function maskEmail(email) {
  const s = String(email || '').trim();
  const idx = s.indexOf('@');
  if (idx <= 1) return s ? `${s[0]}***` : 'Player';
  const name = s.slice(0, idx);
  const dom = s.slice(idx);
  return `${name.slice(0, Math.min(3, name.length))}***${dom}`;
}

exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') {
    return {
      statusCode: 405,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ok: false, error: 'Method Not Allowed' }),
    };
  }

  const authHeader = event.headers && (event.headers.authorization || event.headers.Authorization);
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return {
      statusCode: 401,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ok: false, error: 'Unauthorized' }),
    };
  }

  try {
    const caller = await verifyFirebaseIdToken(authHeader.slice(7));
    const uid = sanitizeKey(caller.uid);
    const body = JSON.parse(event.body || '{}');
    const incomingRefCode = String(body.refCode || '').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 24);
    const now = Date.now();

    const userRes = await rtdbRequest(`users/${uid}`);
    const u = userRes.data && typeof userRes.data === 'object' ? userRes.data : {};
    const myCode = String(u.referralCode || makeRefCode(uid)).trim().toUpperCase();

    const userPatch = {};
    if (!u.referralCode) {
      userPatch.referralCode = myCode;
      await rtdbRequest(`referralCodes/${sanitizeKey(myCode)}`, {
        method: 'PUT',
        body: uid,
      });
    }

    let linkedReferrer = u.referredBy || '';
    if (incomingRefCode && !u.referredBy && incomingRefCode !== myCode) {
      const refMapRes = await rtdbRequest(`referralCodes/${sanitizeKey(incomingRefCode)}`);
      const referrerUid = sanitizeKey(refMapRes.data || '');
      if (referrerUid && referrerUid !== uid) {
        linkedReferrer = referrerUid;
        userPatch.referredBy = referrerUid;
        userPatch.referredByCode = incomingRefCode;
        userPatch.referredAt = now;

        const existingChild = await rtdbRequest(`users/${referrerUid}/referrals/${uid}`);
        if (!existingChild.data) {
          await rtdbRequest(`users/${referrerUid}/referrals/${uid}`, {
            method: 'PUT',
            body: {
              uid,
              name: u.name || caller.name || (caller.email ? caller.email.split('@')[0] : 'Player'),
              emailMasked: maskEmail(u.email || caller.email),
              status: 'pending',
              earnedGems: 0,
              withdrawalsCount: 0,
              joinedAt: u.createdAt || now,
            },
          });
        }
      }
    }

    if (Object.keys(userPatch).length > 0) {
      userPatch.updatedAt = now;
      await rtdbRequest(`users/${uid}`, { method: 'PATCH', body: userPatch });
    }

    return {
      statusCode: 200,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ok: true,
        referralCode: myCode,
        referredBy: linkedReferrer || null,
      }),
    };
  } catch (err) {
    console.error('[Referral API Error]:', err);
    return {
      statusCode: 500,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ok: false, error: err.message || 'Referral sync failed' }),
    };
  }
};
