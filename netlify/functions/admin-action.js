'use strict';

const crypto = require('crypto');
const { sanitizeKey, roundGems, rtdbRequest, rtdbTransaction, verifyFirebaseIdToken } = require('./_firebase');

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Admin-Pin',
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

function timingSafeStrEqual(a, b) {
  const s1 = String(a || '').trim();
  const s2 = String(b || '').trim();
  if (!s1 || s1.length !== s2.length) return false;
  return crypto.timingSafeEqual(Buffer.from(s1, 'utf8'), Buffer.from(s2, 'utf8'));
}

async function requireAdmin(event, parsedBody = {}) {
  const expectedPin = String(process.env.ADMIN_PIN || '5449').trim();
  const providedPin =
    (event.headers && (event.headers['x-admin-pin'] || event.headers['X-Admin-Pin'])) ||
    parsedBody.pin ||
    '';

  if (providedPin && timingSafeStrEqual(providedPin, expectedPin)) {
    return { uid: 'pin_admin', email: 'Admin (PIN)' };
  }

  const authHeader = event.headers && (event.headers.authorization || event.headers.Authorization);
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const caller = await verifyFirebaseIdToken(authHeader.slice(7));
    const uid = sanitizeKey(caller.uid);

    const allowList = String(process.env.ADMIN_EMAILS || '')
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);

    const isEnvAdmin = caller.email && allowList.includes(caller.email.toLowerCase());
    const admRes = await rtdbRequest(`admins/${uid}`);
    const isDbAdmin = admRes.data === true;

    if (isEnvAdmin || isDbAdmin) {
      return { ...caller, uid };
    }
  }

  const e = new Error('Invalid Admin PIN or credentials');
  e.status = 401;
  throw e;
}

exports.handler = async (event) => {
  if (event.httpMethod === 'OPTIONS') {
    return { statusCode: 204, headers: CORS_HEADERS, body: '' };
  }
  if (event.httpMethod !== 'POST') {
    return jsonResp(405, { ok: false, error: 'Method Not Allowed' });
  }

  try {
    const body = JSON.parse(event.body || '{}');
    const admin = await requireAdmin(event, body);
    const action = String(body.action || '').trim();
    const now = Date.now();

    if (action === 'verify_pin') {
      return jsonResp(200, { ok: true, admin: admin.email });
    }

    if (action === 'fetch_admin_data') {
      const [usersRes, wdRes, trRes, pbRes, setRes] = await Promise.all([
        rtdbRequest('users'),
        rtdbRequest('withdrawals'),
        rtdbRequest('transfers'),
        rtdbRequest('postbacks'),
        rtdbRequest('settings'),
      ]);
      return jsonResp(200, {
        ok: true,
        users: usersRes.data && typeof usersRes.data === 'object' ? usersRes.data : {},
        withdrawals: wdRes.data && typeof wdRes.data === 'object' ? wdRes.data : {},
        transfers: trRes.data && typeof trRes.data === 'object' ? trRes.data : {},
        postbacks: pbRes.data && typeof pbRes.data === 'object' ? pbRes.data : {},
        settings: setRes.data && typeof setRes.data === 'object' ? setRes.data : {},
      });
    }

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
          adminNote: note || (action === 'approve_withdraw' ? 'Approved & Paid by Admin' : 'Rejected & refunded by Admin'),
          processedBy: admin.email || admin.uid,
          processedAt: now,
          updatedAt: now,
        };
        wdData = next;
        return next;
      });

      const uid = sanitizeKey(wdData.uid);
      const wdGems = roundGems(wdData.gems);
      let userReferrerUid = '';
      let userDisplayName = wdData.userName || 'Friend';
      await rtdbTransaction(`users/${uid}`, (user) => {
        const u = user && typeof user === 'object' ? { ...user } : { uid };
        userReferrerUid = sanitizeKey(u.referredBy || '');
        if (u.name) userDisplayName = u.name;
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

      // Automatic 10% Referral Bonus on EVERY approved withdrawal (starting from 1st approved withdrawal!)
      let referralBonusPaid = 0;
      if (action === 'approve_withdraw' && userReferrerUid && userReferrerUid !== uid) {
        const refBonus = roundGems(wdGems * 0.10);
        if (refBonus > 0) {
          referralBonusPaid = refBonus;
          await rtdbTransaction(`users/${userReferrerUid}`, (refUser) => {
            if (!refUser || typeof refUser !== 'object') return refUser;
            const ru = { ...refUser };
            ru.gems = roundGems((Number(ru.gems) || 0) + refBonus);
            ru.totalEarned = roundGems((Number(ru.totalEarned) || 0) + refBonus);
            ru.referralEarnedGems = roundGems((Number(ru.referralEarnedGems) || 0) + refBonus);
            ru.updatedAt = now;
            return ru;
          });

          await rtdbTransaction(`users/${userReferrerUid}/referrals/${uid}`, (rec) => {
            const r = rec && typeof rec === 'object' ? { ...rec } : { uid, name: userDisplayName, joinedAt: now };
            r.name = userDisplayName || r.name || 'Player';
            r.status = 'qualified';
            r.earnedGems = roundGems((Number(r.earnedGems) || 0) + refBonus);
            r.withdrawalsCount = Number(r.withdrawalsCount || 0) + 1;
            r.lastPayoutAt = now;
            return r;
          });

          const refEarnId = `${wid}_ref`;
          await rtdbRequest(`users/${userReferrerUid}/referralEarnings/${refEarnId}`, {
            method: 'PUT',
            body: {
              id: refEarnId,
              withdrawId: wid,
              referredUid: uid,
              referredName: userDisplayName,
              withdrawalGems: wdGems,
              bonusGems: refBonus,
              ratePercent: 10,
              createdAt: now,
            },
          });

          await rtdbRequest(`users/${userReferrerUid}/history/${refEarnId}`, {
            method: 'PUT',
            body: {
              id: refEarnId,
              type: 'referral_bonus',
              offerName: `10% Referral Bonus (${userDisplayName})`,
              gems: refBonus,
              status: 'approved',
              createdAt: now,
            },
          });
        }
      }

      if (action === 'reject_withdraw') {
        await rtdbRequest(`users/${uid}/history/${wid}_refund`, {
          method: 'PUT',
          body: {
            id: `${wid}_refund`,
            type: 'refund',
            offerName: `Refund: ${wdData.methodLabel} Withdrawal Cancelled`,
            gems: wdGems,
            status: 'approved',
            createdAt: now,
          },
        });
      }

      return jsonResp(200, { ok: true, withdrawal: wdData, referralBonusPaid });
    }

    if (action === 'approve_transfer' || action === 'freeze_transfer' || action === 'reject_transfer') {
      const tid = sanitizeKey(body.transferId);
      const note = String(body.note || '').trim().slice(0, 200);
      if (!tid) return jsonResp(400, { ok: false, error: 'Missing transferId' });

      let trData = null;
      await rtdbTransaction(`transfers/${tid}`, (tr) => {
        if (!tr || typeof tr !== 'object') throw new Error('TRANSFER_NOT_FOUND');
        if (action === 'freeze_transfer' && tr.status !== 'pending') {
          throw new Error('ONLY_PENDING_CAN_FREEZE');
        }
        if ((action === 'approve_transfer' || action === 'reject_transfer') && tr.status !== 'pending' && tr.status !== 'frozen') {
          throw new Error('ALREADY_PROCESSED');
        }
        const nextStatus =
          action === 'approve_transfer'
            ? 'approved'
            : action === 'freeze_transfer'
            ? 'frozen'
            : 'rejected';
        const defaultNote =
          action === 'approve_transfer'
            ? 'Approved by Admin'
            : action === 'freeze_transfer'
            ? 'Frozen by Admin (On Hold)'
            : 'Rejected & returned to sender';
        const next = {
          ...tr,
          status: nextStatus,
          adminNote: note || defaultNote,
          processedBy: admin.email || admin.uid,
          processedAt: now,
          updatedAt: now,
        };
        trData = next;
        return next;
      });

      const senderUid = sanitizeKey(trData.senderUid);
      const receiverUid = sanitizeKey(trData.receiverUid);
      const trGems = roundGems(trData.gems);

      if (action === 'approve_transfer') {
        await rtdbTransaction(`users/${senderUid}`, (user) => {
          const u = user && typeof user === 'object' ? { ...user } : { uid: senderUid };
          u.pendingTransferGems = roundGems(Math.max(0, (Number(u.pendingTransferGems) || 0) - trGems));
          u.totalTransferredOut = roundGems((Number(u.totalTransferredOut) || 0) + trGems);
          u.updatedAt = now;
          return u;
        });
        await rtdbTransaction(`users/${receiverUid}`, (user) => {
          const u = user && typeof user === 'object' ? { ...user } : { uid: receiverUid };
          u.gems = roundGems((Number(u.gems) || 0) + trGems);
          u.totalTransferredIn = roundGems((Number(u.totalTransferredIn) || 0) + trGems);
          u.updatedAt = now;
          return u;
        });
        await rtdbRequest(`users/${receiverUid}/history/${tid}`, {
          method: 'PUT',
          body: {
            id: tid,
            type: 'transfer_in',
            offerName: `Received from UID ${senderUid}`,
            senderUid,
            gems: trGems,
            status: 'approved',
            adminNote: trData.adminNote,
            createdAt: now,
            updatedAt: now,
          },
        });
      } else if (action === 'reject_transfer') {
        await rtdbTransaction(`users/${senderUid}`, (user) => {
          const u = user && typeof user === 'object' ? { ...user } : { uid: senderUid };
          u.pendingTransferGems = roundGems(Math.max(0, (Number(u.pendingTransferGems) || 0) - trGems));
          u.gems = roundGems((Number(u.gems) || 0) + trGems);
          u.updatedAt = now;
          return u;
        });
      }

      await rtdbRequest(`users/${senderUid}/history/${tid}`, {
        method: 'PATCH',
        body: {
          status: trData.status,
          adminNote: trData.adminNote,
          updatedAt: now,
        },
      });

      return jsonResp(200, { ok: true, transfer: trData });
    }

    if (action === 'adjust_user_gems') {
      const targetUid = sanitizeKey(body.targetUid);
      const setExact = Boolean(body.setExact);
      const delta = roundGems(body.delta);
      const exactGems = roundGems(body.exactGems);
      const reason = String(body.reason || 'Admin balance adjustment').trim().slice(0, 140);
      if (!targetUid || (!setExact && !delta) || (setExact && exactGems < 0)) {
        return jsonResp(400, { ok: false, error: 'Valid targetUid and amount required' });
      }

      let appliedDelta = delta;
      let nextBalance = 0;
      await rtdbTransaction(`users/${targetUid}`, (user) => {
        const u = user && typeof user === 'object' ? { ...user } : { uid: targetUid };
        const cur = Number(u.gems) || 0;
        if (setExact) {
          nextBalance = Math.max(0, exactGems);
          appliedDelta = roundGems(nextBalance - cur);
        } else {
          nextBalance = roundGems(Math.max(0, cur + delta));
          appliedDelta = roundGems(nextBalance - cur);
        }
        u.gems = nextBalance;
        if (appliedDelta > 0) u.totalEarned = roundGems((Number(u.totalEarned) || 0) + appliedDelta);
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
          gems: appliedDelta,
          status: 'approved',
          createdAt: now,
        },
      });

      return jsonResp(200, { ok: true, gems: nextBalance, delta: appliedDelta });
    }

    if (action === 'toggle_ban') {
      const targetUid = sanitizeKey(body.targetUid);
      const banned = Boolean(body.banned);
      const banReason = String(body.banReason || '').trim().slice(0, 220);
      if (!targetUid) return jsonResp(400, { ok: false, error: 'Missing targetUid' });
      await rtdbRequest(`users/${targetUid}`, {
        method: 'PATCH',
        body: {
          banned,
          banReason: banned ? (banReason || 'Account suspended by administrator') : '',
          bannedAt: banned ? now : null,
          updatedAt: now,
        },
      });
      return jsonResp(200, { ok: true, banned });
    }

    if (action === 'update_user_profile') {
      const targetUid = sanitizeKey(body.targetUid);
      if (!targetUid) return jsonResp(400, { ok: false, error: 'Missing targetUid' });
      const patch = { updatedAt: now };
      if (typeof body.name === 'string' && body.name.trim()) patch.name = body.name.trim().slice(0, 80);
      if (typeof body.email === 'string' && body.email.trim()) patch.email = body.email.trim().slice(0, 120);
      if (body.pendingWithdrawGems !== undefined && Number.isFinite(Number(body.pendingWithdrawGems))) {
        patch.pendingWithdrawGems = roundGems(Math.max(0, Number(body.pendingWithdrawGems)));
      }
      await rtdbRequest(`users/${targetUid}`, { method: 'PATCH', body: patch });
      return jsonResp(200, { ok: true });
    }

    if (action === 'delete_user') {
      const targetUid = sanitizeKey(body.targetUid);
      if (!targetUid) return jsonResp(400, { ok: false, error: 'Missing targetUid' });
      await rtdbRequest(`users/${targetUid}`, { method: 'DELETE' });
      return jsonResp(200, { ok: true });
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

    if (action === 'push_site_update') {
      const updateVersion = String(body.updateVersion || 'v1.1').trim().slice(0, 40);
      const updateTitle = String(body.updateTitle || 'New Update Available!').trim().slice(0, 100);
      const updateMessage = String(body.updateMessage || 'We have released a fresh update with performance improvements and new offers. Tap Update Now to refresh.').trim().slice(0, 400);
      const updateId = String(now);
      await rtdbRequest('settings/platform', {
        method: 'PATCH',
        body: {
          updateId,
          updateVersion,
          updateTitle,
          updateMessage,
          updatePushedAt: now,
          updatedAt: now,
        },
      });
      return jsonResp(200, { ok: true, updateId, updateVersion });
    }

    if (action === 'clear_site_update') {
      await rtdbRequest('settings/platform', {
        method: 'PATCH',
        body: {
          updateId: '',
          updatedAt: now,
        },
      });
      return jsonResp(200, { ok: true });
    }

    return jsonResp(400, { ok: false, error: 'Unknown action' });
  } catch (err) {
    if (err.status) return jsonResp(err.status, { ok: false, error: err.message });
    if (err.message === 'WITHDRAW_NOT_FOUND') return jsonResp(404, { ok: false, error: 'Withdrawal record not found' });
    if (err.message === 'ALREADY_PROCESSED') return jsonResp(409, { ok: false, error: 'Withdrawal already processed' });
    console.error('[Admin Action Error]:', err);
    return jsonResp(500, { ok: false, error: err.message || 'Admin action failed' });
  }
};
