'use strict';

const { sanitizeKey, roundGems, rtdbRequest, rtdbTransaction, verifyFirebaseIdToken } = require('./_firebase');

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Content-Type': 'application/json',
};

function jsonResp(statusCode, payload) {
  return {
    statusCode,
    headers: CORS_HEADERS,
    body: JSON.stringify(payload),
  };
}

async function requireAdmin(event) {
  const authHeader = event.headers && (event.headers.authorization || event.headers.Authorization);
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    const e = new Error('Missing auth token');
    e.status = 401;
    throw e;
  }
  const caller = await verifyFirebaseIdToken(authHeader.slice(7));
  const uid = sanitizeKey(caller.uid);

  const allowList = String(process.env.ADMIN_EMAILS || '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);

  const isEnvAdmin = caller.email && allowList.includes(caller.email.toLowerCase());
  const admRes = await rtdbRequest(`admins/${uid}`);
  const isDbAdmin = admRes.data === true;

  if (!isEnvAdmin && !isDbAdmin) {
    const e = new Error('Admin privileges required');
    e.status = 403;
    throw e;
  }
  return { ...caller, uid };
}

exports.handler = async (event) => {
  if (event.httpMethod === 'OPTIONS') {
    return { statusCode: 204, headers: CORS_HEADERS, body: '' };
  }
  if (event.httpMethod !== 'POST') {
    return jsonResp(405, { ok: false, error: 'Method Not Allowed' });
  }

  try {
    const admin = await requireAdmin(event);
    const body = JSON.parse(event.body || '{}');
    const action = String(body.action || '').trim();
    const now = Date.now();

    if (action === 'approve_withdraw' || action === 'reject_withdraw') {
      const wid = sanitizeKey(body.withdrawId);
      const note = String(body.note || '').trim().slice(0, 200);
      if (!wid) return jsonResp(400, { ok: false, error: 'Missing withdrawId' });

      let wdData = null;
      await rtdbTransaction(`withdrawals/${wid}`, (wd) => {
        if (!wd || typeof wd !== 'object') throw new Error('WITHDRAW_NOT_FOUND');
        if (wd.status !== 'pending') throw new Error('ALREADY_PROCESSED');
        const next = {
          ...wd,
          status: action === 'approve_withdraw' ? 'paid' : 'rejected',
          adminNote: note || (action === 'approve_withdraw' ? 'Paid by Admin (NET 30)' : 'Rejected & refunded'),
          processedBy: admin.email || admin.uid,
          processedAt: now,
          updatedAt: now,
        };
        wdData = next;
        return next;
      });

      const uid = sanitizeKey(wdData.uid);
      const wdGems = roundGems(wdData.gems);
      await rtdbTransaction(`users/${uid}`, (user) => {
        const u = user && typeof user === 'object' ? { ...user } : { uid };
        u.pendingWithdrawGems = roundGems(Math.max(0, (Number(u.pendingWithdrawGems) || 0) - wdGems));
        if (action === 'reject_withdraw') {
          u.gems = roundGems((Number(u.gems) || 0) + wdGems);
        } else {
          u.totalWithdrawn = roundGems((Number(u.totalWithdrawn) || 0) + wdGems);
        }
        u.updatedAt = now;
        return u;
      });

      await rtdbRequest(`users/${uid}/history/${wid}`, {
        method: 'PATCH',
        body: {
          status: wdData.status,
          adminNote: wdData.adminNote,
          updatedAt: now,
        },
      });

      if (action === 'reject_withdraw') {
        await rtdbRequest(`users/${uid}/history/${wid}_refund`, {
          method: 'PUT',
          body: {
            id: `${wid}_refund`,
            type: 'refund',
            offerName: `Refund: ${wdData.methodLabel} Withdrawal`,
            gems: wdGems,
            status: 'approved',
            createdAt: now,
          },
        });
      }

      return jsonResp(200, { ok: true, withdrawal: wdData });
    }

    if (action === 'adjust_user_gems') {
      const targetUid = sanitizeKey(body.targetUid);
      const delta = roundGems(body.delta);
      const reason = String(body.reason || 'Admin balance adjustment').trim().slice(0, 120);
      if (!targetUid || !delta) {
        return jsonResp(400, { ok: false, error: 'targetUid and non-zero delta required' });
      }

      let nextBalance = 0;
      await rtdbTransaction(`users/${targetUid}`, (user) => {
        const u = user && typeof user === 'object' ? { ...user } : { uid: targetUid };
        nextBalance = roundGems(Math.max(0, (Number(u.gems) || 0) + delta));
        u.gems = nextBalance;
        if (delta > 0) u.totalEarned = roundGems((Number(u.totalEarned) || 0) + delta);
        u.updatedAt = now;
        return u;
      });

      const hid = `ADJ-${now}`;
      await rtdbRequest(`users/${targetUid}/history/${hid}`, {
        method: 'PUT',
        body: {
          id: hid,
          type: 'admin_adjust',
          offerName: reason,
          gems: delta,
          status: 'approved',
          createdAt: now,
        },
      });

      return jsonResp(200, { ok: true, gems: nextBalance });
    }

    if (action === 'toggle_ban') {
      const targetUid = sanitizeKey(body.targetUid);
      const banned = Boolean(body.banned);
      if (!targetUid) return jsonResp(400, { ok: false, error: 'Missing targetUid' });
      await rtdbRequest(`users/${targetUid}`, { method: 'PATCH', body: { banned, updatedAt: now } });
      return jsonResp(200, { ok: true, banned });
    }

    if (action === 'save_settings') {
      const payout = body.payout && typeof body.payout === 'object' ? body.payout : null;
      const platform = body.platform && typeof body.platform === 'object' ? body.platform : null;
      if (payout) {
        await rtdbRequest('settings/payout', { method: 'PATCH', body: { ...payout, updatedAt: now } });
      }
      if (platform) {
        await rtdbRequest('settings/platform', { method: 'PATCH', body: { ...platform, updatedAt: now } });
      }
      return jsonResp(200, { ok: true });
    }

    return jsonResp(400, { ok: false, error: 'Unknown action' });
  } catch (err) {
    if (err.status) return jsonResp(err.status, { ok: false, error: err.message });
    if (err.message === 'WITHDRAW_NOT_FOUND') return jsonResp(404, { ok: false, error: 'Withdrawal record not found' });
    if (err.message === 'ALREADY_PROCESSED') return jsonResp(409, { ok: false, error: 'Withdrawal already processed' });
    console.error('[Admin Action Error]:', err);
    return jsonResp(500, { ok: false, error: 'Admin action failed' });
  }
};
