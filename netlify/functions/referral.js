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

function makeLegacyFallbackCode(uid) {
  return `PWP${String(uid || '').replace(/[^a-zA-Z0-9]/g, '').slice(0, 6).toUpperCase()}`;
}

function maskEmail(email) {
  const s = String(email || '').trim();
  const idx = s.indexOf('@');
  if (idx <= 1) return s ? `${s[0]}***` : 'Player';
  const name = s.slice(0, idx);
  const dom = s.slice(idx);
  return `${name.slice(0, Math.min(3, name.length))}***${dom}`;
}

async function resolveReferrerUid(incomingCode, selfUid) {
  const clean = String(incomingCode || '').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 32);
  if (!clean) return { referrerUid: '', referrerName: '', matchedCode: '' };

  // 1. Direct fast lookup in referralCodes/{code}
  const mapRes = await rtdbRequest(`referralCodes/${sanitizeKey(clean)}`);
  const mappedUid = sanitizeKey(mapRes.data || '');
  if (mappedUid && mappedUid !== selfUid) {
    const rUser = await rtdbRequest(`users/${mappedUid}`);
    if (rUser.ok && rUser.data && typeof rUser.data === 'object') {
      return {
        referrerUid: mappedUid,
        referrerName: rUser.data.name || 'Player',
        matchedCode: rUser.data.referralCode || clean,
      };
    }
  }

  // 2. Fallback full scan across users (handles legacy PWP+UID6 codes, missing index, or direct UID)
  const allUsersRes = await rtdbRequest('users');
  const allUsers = allUsersRes.data && typeof allUsersRes.data === 'object' ? allUsersRes.data : {};
  for (const [candUidRaw, candUser] of Object.entries(allUsers)) {
    const candUid = sanitizeKey(candUidRaw);
    if (!candUid || candUid === selfUid || !candUser || typeof candUser !== 'object') continue;

    const storedCode = String(candUser.referralCode || '').trim().toUpperCase();
    const shaCode = makeRefCode(candUid);
    const legacyCode = makeLegacyFallbackCode(candUid);

    if (
      clean === storedCode ||
      clean === shaCode ||
      clean === legacyCode ||
      clean === candUid.toUpperCase()
    ) {
      const canonical = storedCode || shaCode;
      // Auto-repair index in RTDB so future lookups are instant
      await rtdbRequest(`referralCodes/${sanitizeKey(canonical)}`, { method: 'PUT', body: candUid }).catch(() => {});
      if (clean !== canonical && clean.startsWith('PWP')) {
        await rtdbRequest(`referralCodes/${sanitizeKey(clean)}`, { method: 'PUT', body: candUid }).catch(() => {});
      }
      return {
        referrerUid: candUid,
        referrerName: candUser.name || 'Player',
        matchedCode: canonical,
      };
    }
  }

  return { referrerUid: '', referrerName: '', matchedCode: '' };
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
    const incomingRefCode = String(body.refCode || '').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 32);
    const manualApply = Boolean(body.manualApply);
    const now = Date.now();

    const userRes = await rtdbRequest(`users/${uid}`);
    const u = userRes.data && typeof userRes.data === 'object' ? userRes.data : {};
    const myCode = String(u.referralCode || makeRefCode(uid)).trim().toUpperCase();
    const myLegacyCode = makeLegacyFallbackCode(uid);

    const userPatch = {};
    if (!u.referralCode) {
      userPatch.referralCode = myCode;
    }

    // Always ensure user's referral code index exists in RTDB (repairs any unindexed users)
    const idxCheck = await rtdbRequest(`referralCodes/${sanitizeKey(myCode)}`);
    if (!idxCheck.data) {
      await rtdbRequest(`referralCodes/${sanitizeKey(myCode)}`, {
        method: 'PUT',
        body: uid,
      });
    }

    let linkedReferrer = u.referredBy || '';
    let linkedReferrerCode = u.referredByCode || '';
    let linkedReferrerName = u.referredByName || '';
    let linkedNow = false;
    let refStatus = linkedReferrer ? 'already_linked' : 'none';
    let refMessage = '';

    if (incomingRefCode) {
      if (linkedReferrer) {
        refStatus = 'already_linked';
        refMessage = 'Your account already has a referral sponsor linked.';
      } else if (incomingRefCode === myCode || incomingRefCode === myLegacyCode || incomingRefCode === uid.toUpperCase()) {
        refStatus = 'self_ref';
        refMessage = 'You cannot use your own referral code.';
      } else {
        const resolved = await resolveReferrerUid(incomingRefCode, uid);
        if (resolved.referrerUid) {
          linkedReferrer = resolved.referrerUid;
          linkedReferrerCode = resolved.matchedCode || incomingRefCode;
          linkedReferrerName = resolved.referrerName || 'Player';
          linkedNow = true;
          refStatus = 'linked';
          refMessage = `Invite code applied! Linked to ${linkedReferrerName}.`;

          userPatch.referredBy = linkedReferrer;
          userPatch.referredByCode = linkedReferrerCode;
          userPatch.referredByName = linkedReferrerName;
          userPatch.referredAt = now;

          const displayName = String(
            body.name || u.name || caller.name || (caller.email ? caller.email.split('@')[0] : 'Player')
          ).trim().slice(0, 80);
          const displayEmail = String(body.email || u.email || caller.email || '').trim();

          const existingChild = await rtdbRequest(`users/${linkedReferrer}/referrals/${uid}`);
          if (!existingChild.data) {
            const putChild = await rtdbRequest(`users/${linkedReferrer}/referrals/${uid}`, {
              method: 'PUT',
              body: {
                uid,
                name: displayName || 'Player',
                emailMasked: maskEmail(displayEmail),
                status: 'pending',
                earnedGems: 0,
                withdrawalsCount: 0,
                joinedAt: u.createdAt || now,
              },
            });
            if (!putChild.ok) {
              throw new Error(`Failed to save referral record (${putChild.status})`);
            }
          }

          // Update referrer's referralCount summary field
          const allRefsRes = await rtdbRequest(`users/${linkedReferrer}/referrals`);
          const totalCount = allRefsRes.data && typeof allRefsRes.data === 'object'
            ? Object.keys(allRefsRes.data).length
            : 1;
          await rtdbRequest(`users/${linkedReferrer}`, {
            method: 'PATCH',
            body: { referralCount: totalCount, updatedAt: now },
          }).catch(() => {});
        } else {
          refStatus = 'not_found';
          refMessage = manualApply ? 'Invalid referral code. Please check the code and try again.' : '';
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
        referredByCode: linkedReferrerCode || null,
        referredByName: linkedReferrerName || null,
        linkedNow,
        refStatus,
        refMessage,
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
