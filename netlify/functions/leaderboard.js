'use strict';

const { sanitizeKey, roundGems, rtdbRequest, verifyFirebaseIdToken } = require('./_firebase');

let _lbCache = null;
let _lbCacheAt = 0;
const LB_CACHE_TTL_MS = 20000;

function safeDisplayName(u) {
  const rawName = String(u.name || '').trim();
  if (rawName && rawName.toLowerCase() !== 'player' && rawName.toLowerCase() !== 'user') {
    return rawName.slice(0, 32);
  }
  const email = String(u.email || '').trim();
  const idx = email.indexOf('@');
  if (idx > 0) {
    const prefix = email.slice(0, idx);
    return prefix.length > 3 ? `${prefix.slice(0, 3)}***` : `${prefix}***`;
  }
  return 'Player';
}

exports.handler = async (event) => {
  const headers = {
    'Content-Type': 'application/json',
    'Cache-Control': 'no-store',
  };

  if (event.httpMethod !== 'GET') {
    return { statusCode: 405, headers, body: JSON.stringify({ ok: false, error: 'Method Not Allowed' }) };
  }

  try {
    let callerUid = '';
    const authHeader = event.headers && (event.headers.authorization || event.headers.Authorization);
    if (authHeader && authHeader.startsWith('Bearer ')) {
      try {
        const caller = await verifyFirebaseIdToken(authHeader.slice(7));
        callerUid = sanitizeKey(caller.uid);
      } catch {}
    }

    const forceRefresh = event.queryStringParameters && event.queryStringParameters.refresh === '1';
    const now = Date.now();

    let ranked = null;
    if (!forceRefresh && _lbCache && (now - _lbCacheAt) < LB_CACHE_TTL_MS) {
      ranked = _lbCache;
    } else {
      const usersRes = await rtdbRequest('users');
      const usersMap = usersRes.data && typeof usersRes.data === 'object' ? usersRes.data : {};

      const list = [];
      for (const [uidRaw, u] of Object.entries(usersMap)) {
        if (!u || typeof u !== 'object') continue;
        if (u.banned === true) continue;
        const uid = sanitizeKey(uidRaw);
        const earned = roundGems(Math.max(Number(u.totalEarned || 0), Number(u.gems || 0)));
        if (earned <= 0) continue; // Exclude 0-Gems accounts from Top 10 leaderboard!
        const currentGems = roundGems(Number(u.gems || 0));
        const completedOffers = Math.max(0, Math.floor(Number(u.completedOffers || 0)));
        const createdAt = Number(u.createdAt || 0);

        list.push({
          uid,
          name: safeDisplayName(u),
          photoURL: String(u.photoURL || '').trim(),
          earnedGems: earned,
          currentGems,
          completedOffers,
          createdAt,
        });
      }

      list.sort((a, b) => {
        if (b.earnedGems !== a.earnedGems) return b.earnedGems - a.earnedGems;
        if (b.completedOffers !== a.completedOffers) return b.completedOffers - a.completedOffers;
        return (a.createdAt || 0) - (b.createdAt || 0);
      });

      ranked = list.map((item, idx) => ({
        rank: idx + 1,
        uid: item.uid,
        name: item.name,
        photoURL: item.photoURL,
        earnedGems: item.earnedGems,
        completedOffers: item.completedOffers,
      }));

      _lbCache = ranked;
      _lbCacheAt = now;
    }

    const totalPlayers = ranked.length;
    const top10 = ranked.slice(0, 10).map((r) => ({
      rank: r.rank,
      name: r.name,
      photoURL: r.photoURL,
      earnedGems: r.earnedGems,
      completedOffers: r.completedOffers,
      isMe: Boolean(callerUid && r.uid === callerUid),
    }));

    let myRank = null;
    if (callerUid) {
      const idx = ranked.findIndex((r) => r.uid === callerUid);
      if (idx >= 0) {
        const me = ranked[idx];
        const nextAbove = idx > 0 ? ranked[idx - 1] : null;
        const tenth = ranked.length >= 10 ? ranked[9] : null;
        myRank = {
          rank: me.rank,
          totalPlayers,
          name: me.name,
          earnedGems: me.earnedGems,
          completedOffers: me.completedOffers,
          inTop10: me.rank <= 10,
          gemsToNext: nextAbove ? roundGems(Math.max(0, nextAbove.earnedGems - me.earnedGems + 1)) : 0,
          gemsToTop10: me.rank > 10 && tenth ? roundGems(Math.max(0, tenth.earnedGems - me.earnedGems + 1)) : 0,
        };
      }
    }

    return {
      statusCode: 200,
      headers,
      body: JSON.stringify({
        ok: true,
        updatedAt: _lbCacheAt || now,
        totalPlayers,
        top10,
        myRank,
      }),
    };
  } catch (err) {
    console.error('[Leaderboard API Error]:', err);
    return {
      statusCode: 500,
      headers,
      body: JSON.stringify({ ok: false, error: err.message || 'Failed to load leaderboard' }),
    };
  }
};
