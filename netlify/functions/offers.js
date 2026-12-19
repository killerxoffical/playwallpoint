'use strict';

const { getRtdbUrl, rtdbRequest, verifyFirebaseIdToken, sanitizeKey } = require('./_firebase');
const { cacheOfferIconMeta } = require('./_offerIcon');

let _cachedSecrets = null;
let _cachedSecretsAt = 0;
const SECRETS_TTL_MS = 5 * 60 * 1000;

let _cachedPlatformCfg = null;
let _cachedPlatformCfgAt = 0;
const CFG_TTL_MS = 60 * 1000;

const _offersCache = new Map();
const OFFERS_CACHE_TTL_MS = 90 * 1000;
const OFFERS_STALE_TTL_MS = 15 * 60 * 1000;
const MAX_CACHE_BUCKETS = 40;

function detectDeviceBucket(ua) {
  const s = String(ua || '').toLowerCase();
  if (s.includes('android')) return 'android';
  if (s.includes('iphone') || s.includes('ipad') || s.includes('ipod')) return 'ios';
  return 'desktop';
}

function personalizeOffersForUid(offers, uid) {
  return (offers || []).map((o) => ({
    ...o,
    url: ensureTrackingUid(o.url, uid),
  }));
}

function writeOffersCache(key, entry) {
  if (_offersCache.size >= MAX_CACHE_BUCKETS) {
    const oldestKey = _offersCache.keys().next().value;
    if (oldestKey) _offersCache.delete(oldestKey);
  }
  _offersCache.set(key, entry);
}

async function loadGaintwallSecrets() {
  const now = Date.now();
  if (_cachedSecrets && now - _cachedSecretsAt < SECRETS_TTL_MS) {
    return _cachedSecrets;
  }
  try {
    const res = await rtdbRequest('private_secrets/gaintwall');
    if (res && res.ok && res.data && typeof res.data === 'object') {
      _cachedSecrets = res.data;
      _cachedSecretsAt = now;
      return _cachedSecrets;
    }
  } catch {}
  return _cachedSecrets || {};
}

function detectCountry(event) {
  const q = event.queryStringParameters || {};
  const qCountry = String(q.country || '').trim().toUpperCase();
  if (/^[A-Z]{2}$/.test(qCountry)) return qCountry;

  const h = event.headers || {};
  const nfGeo = h['x-nf-geo'] || h['X-Nf-Geo'];
  if (nfGeo) {
    try {
      const parsed = JSON.parse(Buffer.from(String(nfGeo), 'base64').toString('utf8'));
      const code = String(parsed?.country?.code || '').trim().toUpperCase();
      if (/^[A-Z]{2}$/.test(code)) return code;
    } catch {}
  }

  const hdrCountry = String(h['x-country'] || h['cf-ipcountry'] || h['X-Country'] || '').trim().toUpperCase();
  if (/^[A-Z]{2}$/.test(hdrCountry) && hdrCountry !== 'XX') return hdrCountry;
  return '';
}

function normalizePlatforms(raw) {
  const src = Array.isArray(raw.platforms) && raw.platforms.length
    ? raw.platforms
    : Array.isArray(raw.devices) && raw.devices.length
    ? raw.devices
    : raw.device || raw.os
    ? [raw.device || raw.os]
    : ['all'];

  const set = new Set();
  for (const item of src) {
    const v = String(item || '').trim().toLowerCase();
    if (!v) continue;
    if (v.includes('android')) set.add('android');
    else if (v.includes('ios') || v.includes('iphone') || v.includes('ipad')) set.add('ios');
    else if (v.includes('win') || v.includes('mac') || v.includes('desktop') || v.includes('pc') || v.includes('web')) set.add('desktop');
    else if (v === 'all' || v.includes('all')) set.add('all');
    else set.add(v);
  }
  return set.size ? Array.from(set) : ['all'];
}

function classifyCategory(raw, platforms, steps) {
  const rawCat = String(raw.category || (Array.isArray(raw.categories) ? raw.categories[0] : '') || '').toLowerCase();
  const hay = `${raw.name || ''} ${raw.description || ''} ${rawCat}`.toLowerCase();

  if (rawCat.includes('survey') || /\bsurvey\b|\bquestionnaire\b|\bopinion\b/.test(hay)) {
    return 'survey';
  }
  const hasMobile = platforms.includes('android') || platforms.includes('ios');
  const gameHints = /\b(level|stage|puzzle|sort|match|kingdom|merge|slot|casino|bingo|solitaire|farm|city|dragon|hero|battle|war|quest|adventure|idle|tycoon|clash|saga|rush|hop|blast|tile|word|chess|poker|dice|spin|gems|coins|castle|dungeon|zombie|racing|shooter|rpg|mmorpg|play\s+and\s+earn)\b/i;
  if (rawCat.includes('game') || (hasMobile && gameHints.test(hay))) {
    return 'game';
  }
  if (rawCat.includes('app') || rawCat.includes('install') || hasMobile) {
    return 'app';
  }
  if (steps.length > 1 && gameHints.test(hay)) {
    return 'game';
  }
  return 'offer';
}

function normalizeSteps(raw, exchangeRate = 60) {
  const list = Array.isArray(raw.steps) && raw.steps.length
    ? raw.steps
    : Array.isArray(raw.events) && raw.events.length
    ? raw.events
    : Array.isArray(raw.goals) && raw.goals.length
    ? raw.goals
    : Array.isArray(raw.milestones) && raw.milestones.length
    ? raw.milestones
    : [];

  return list
    .map((item) => {
      if (typeof item === 'string') {
        const text = item.trim();
        return text ? { title: text, gems: null } : null;
      }
      if (item && typeof item === 'object') {
        const title = String(item.name || item.title || item.description || item.event_name || '').trim();
        const explicitVal = Number(item.payout_local || item.gems || item.reward || item.points || item.coins || 0);
        const usdVal = Number(item.payout || item.payout_usd || item.payout_amount || item.event_payout || item.reward_usd || item.amount_usd || item.amount || item.value || item.cash || 0);
        const rewardVal = explicitVal > 0 ? explicitVal : (usdVal > 0 ? usdVal * exchangeRate : 0);
        if (!title) return null;
        return {
          title,
          gems: Number.isFinite(rewardVal) && rewardVal > 0 ? Math.round(rewardVal * 100) / 100 : null,
        };
      }
      return null;
    })
    .filter(Boolean);
}

function ensureTrackingUid(rawUrl, uid) {
  const cleanUrl = String(rawUrl || '').trim();
  if (!cleanUrl || !uid || uid === 'guest') return cleanUrl;
  try {
    const u = new URL(cleanUrl);
    if (u.searchParams.has('userId')) {
      u.searchParams.set('userId', uid);
    } else if (u.searchParams.has('user_id')) {
      u.searchParams.set('user_id', uid);
    } else {
      u.searchParams.set('userId', uid);
    }
    return u.toString();
  } catch {
    return cleanUrl;
  }
}

function normalizeOffer(raw, exchangeRate = 60, uid = 'guest') {
  if (!raw || typeof raw !== 'object') return null;
  const payout = Number(raw.payout || raw.payout_usd || raw.amount_usd || 0);
  const explicitReward = Number(
    raw.payout_local || raw.reward || raw.currency_amount || raw.points || raw.gems || 0
  );
  const gems = explicitReward > 0
    ? Math.round(explicitReward * 100) / 100
    : Math.round(payout * exchangeRate * 100) / 100;

  const devices = normalizePlatforms(raw);
  const steps = normalizeSteps(raw, exchangeRate);
  const primaryCategory = classifyCategory(raw, devices, steps);
  const cats = [primaryCategory];
  if (raw.category) {
    const rawCat = String(raw.category).trim().toLowerCase();
    if (rawCat && !cats.includes(rawCat)) cats.push(rawCat);
  }
  if (steps.length > 1) cats.push('multi');

  const id = String(raw.offer_id || raw.id || raw.campaign_id || '').trim();
  if (!id) return null;

  const rawDesc = String(
    raw.description || raw.requirements || raw.instructions || 'Follow the steps carefully to earn Gems automatically.'
  ).trim();
  const cleanDesc = /^included\s+countries\s*:/i.test(rawDesc)
    ? 'Available in your region. Complete the listed milestones to earn Gems automatically.'
    : rawDesc.replace(/\s*Included\s+Countries\s*:\s*[A-Z]{2}(?:\/[A-Z]{2})+.*/i, '').trim() || 'Follow the steps carefully to earn Gems automatically.';

  return {
    id,
    name: String(raw.name || raw.offer_name || raw.title || 'Featured Offer').trim(),
    description: cleanDesc,
    icon: String(raw.image_url || raw.icon || raw.icon_url || raw.image || raw.thumbnail || '').trim(),
    url: ensureTrackingUid(raw.link || raw.tracking_url || raw.click_url || raw.url || '', uid),
    payoutUsd: Number.isFinite(payout) ? Math.round(payout * 1000) / 1000 : 0,
    gems: Number.isFinite(gems) ? gems : 0,
    currency: 'GEMS',
    primaryCategory,
    categories: cats,
    devices,
    countries: Array.isArray(raw.countries) ? raw.countries : raw.country ? [String(raw.country)] : ['ALL'],
    steps,
    events: steps,
    stepCount: steps.length,
    isMultiStep: steps.length > 1,
  };
}

exports.handler = async (event) => {
  if (event.httpMethod !== 'GET') {
    return { statusCode: 405, body: JSON.stringify({ ok: false, error: 'Method Not Allowed' }) };
  }

  let uid = 'guest';
  const authHeader = event.headers && (event.headers.authorization || event.headers.Authorization);
  if (authHeader && authHeader.startsWith('Bearer ')) {
    try {
      const user = await verifyFirebaseIdToken(authHeader.slice(7));
      uid = sanitizeKey(user.uid);
    } catch (err) {
      return {
        statusCode: 401,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ok: false, error: err.message }),
      };
    }
  }

  try {
    let cfg = _cachedPlatformCfg || {};
    const nowMs = Date.now();
    if (!_cachedPlatformCfg || nowMs - _cachedPlatformCfgAt >= CFG_TTL_MS) {
      try {
        const cfgRes = await rtdbRequest('settings/platform');
        if (cfgRes && cfgRes.data && typeof cfgRes.data === 'object') {
          cfg = cfgRes.data;
          _cachedPlatformCfg = cfg;
          _cachedPlatformCfgAt = nowMs;
        }
      } catch {
        try {
          const pubRes = await fetch(`${getRtdbUrl()}/settings/platform.json`);
          if (pubRes.ok) {
            const pubJson = await pubRes.json();
            if (pubJson && typeof pubJson === 'object') {
              cfg = pubJson;
              _cachedPlatformCfg = cfg;
              _cachedPlatformCfgAt = nowMs;
            }
          }
        } catch {}
      }
    }

    const secrets = await loadGaintwallSecrets();

    const apiKey = String(
      process.env.GAINTWALL_API_KEY || secrets.apiKey || cfg.gaintwallApiKey || ''
    ).trim();
    const apiSecret = String(
      process.env.GAINTWALL_API_SECRET || secrets.apiSecret || ''
    ).trim();
    const configuredEndpoint = String(
      process.env.GAINTWALL_OFFERS_ENDPOINT || cfg.gaintwallOffersEndpoint || ''
    ).trim();
    const exchangeRate = Number(cfg.exchangeRate || 60);

    const endpoint = configuredEndpoint || (apiKey && apiSecret ? 'https://gaintwall.com/api/v1/offers' : '');

    if (!endpoint || !apiKey || !apiSecret) {
      return {
        statusCode: 200,
        headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
        body: JSON.stringify({
          ok: false,
          mode: 'unconfigured',
          configured: false,
          offers: [],
          error: 'Offer catalog is currently being configured. Please check back shortly.',
        }),
      };
    }

    const q = event.queryStringParameters || {};
    const limit = Math.min(100, Math.max(10, parseInt(q.limit || '100', 10) || 100));
    const offset = Math.max(0, parseInt(q.offset || '0', 10) || 0);
    const country = detectCountry(event);
    const h = event.headers || {};
    const clientUa = String(h['user-agent'] || h['User-Agent'] || 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0.0.0 Safari/537.36');
    const clientIp = String(h['x-nf-client-connection-ip'] || (h['x-forwarded-for'] || '').split(',')[0] || '').trim();
    const deviceBucket = detectDeviceBucket(clientUa);
    const cacheKey = `${country || 'GLOBAL'}|${deviceBucket}|${limit}|${offset}`;
    const cached = _offersCache.get(cacheKey);
    const forceFresh = String(q.fresh || '') === '1';

    // Serve fresh 90-second cache to stay safely under Gaintwall's 60 req/min rate limit
    if (!forceFresh && cached && Date.now() - cached.savedAt < OFFERS_CACHE_TTL_MS) {
      return {
        statusCode: 200,
        headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
        body: JSON.stringify({
          ok: true,
          mode: 'api_offers',
          configured: true,
          cached: true,
          offers: personalizeOffersForUid(cached.offers, uid),
          meta: cached.meta,
        }),
      };
    }

    const urlObj = new URL(endpoint);
    urlObj.searchParams.set('apiKey', apiKey);
    urlObj.searchParams.set('apiSecret', apiSecret);
    if (uid && uid !== 'guest') {
      urlObj.searchParams.set('userId', uid);
    }
    urlObj.searchParams.set('limit', String(limit));
    urlObj.searchParams.set('offset', String(offset));
    if (country) {
      urlObj.searchParams.set('country', country);
    }
    if (clientIp && !urlObj.searchParams.has('ip')) {
      urlObj.searchParams.set('ip', clientIp);
    }

    const apiRes = await fetch(urlObj.toString(), {
      headers: {
        Accept: 'application/json',
        'User-Agent': clientUa,
      },
    });
    const rawJson = await apiRes.json().catch(() => ({}));
    if (!apiRes.ok) {
      // Graceful stale fallback on rate limit (429) or transient upstream error
      if (cached && Date.now() - cached.savedAt < OFFERS_STALE_TTL_MS) {
        return {
          statusCode: 200,
          headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
          body: JSON.stringify({
            ok: true,
            mode: 'api_offers',
            configured: true,
            cached: true,
            stale: true,
            offers: personalizeOffersForUid(cached.offers, uid),
            meta: cached.meta,
          }),
        };
      }
      return {
        statusCode: 200,
        headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
        body: JSON.stringify({
          ok: false,
          offers: [],
          error: rawJson.message || rawJson.error || `Offer feed returned HTTP ${apiRes.status}`,
        }),
      };
    }

    const list = Array.isArray(rawJson)
      ? rawJson
      : Array.isArray(rawJson.data)
      ? rawJson.data
      : Array.isArray(rawJson.offers)
      ? rawJson.offers
      : [];

    const offers = list
      .map((o) => normalizeOffer(o, exchangeRate, uid))
      .filter((o) => o && o.id && o.url);

    // Quick bounded background icon cache for first batch so Activity History shows real game logos
    if (offers.length && offset === 0) {
      const iconBatch = offers.filter((o) => o.icon).slice(0, 40);
      if (iconBatch.length) {
        await Promise.race([
          Promise.allSettled(
            iconBatch.map((o) => cacheOfferIconMeta({ offerId: o.id, name: o.name, icon: o.icon }))
          ),
          new Promise((resolve) => setTimeout(resolve, 1200)),
        ]).catch(() => {});
      }
    }

    const rawMeta = rawJson.meta && typeof rawJson.meta === 'object' ? rawJson.meta : {};
    const total = Number(rawMeta.total || offers.length);
    const returned = Number(rawMeta.returned || offers.length);
    const hasMore = offset + returned < total;
    const meta = {
      total,
      returned: offers.length,
      limit,
      offset,
      hasMore,
      country: rawMeta.detected?.country || country || 'GLOBAL',
      device: rawMeta.detected?.device || deviceBucket,
    };

    if (offers.length) {
      writeOffersCache(cacheKey, { offers, meta, savedAt: Date.now() });
    }

    return {
      statusCode: 200,
      headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
      body: JSON.stringify({
        ok: true,
        mode: 'api_offers',
        configured: true,
        cached: false,
        offers,
        meta,
      }),
    };
  } catch (err) {
    console.error('[Offers Proxy Error]:', err);
    return {
      statusCode: 500,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ok: false, error: 'Failed to load live offers' }),
    };
  }
};
