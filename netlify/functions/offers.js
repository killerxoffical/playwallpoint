'use strict';

const { getRtdbUrl, rtdbRequest, verifyFirebaseIdToken, sanitizeKey } = require('./_firebase');
const { cacheOfferIconMeta } = require('./_offerIcon');

function normalizeOffer(raw, exchangeRate = 55) {
  if (!raw || typeof raw !== 'object') return null;
  const payout = Number(raw.payout || raw.payout_usd || raw.amount_usd || 0);
  const explicitReward = Number(
    raw.payout_local || raw.reward || raw.currency_amount || raw.points || raw.gems || 0
  );
  const gems = explicitReward > 0
    ? Math.round(explicitReward * 100) / 100
    : Math.round(payout * exchangeRate * 100) / 100;
  const cats = Array.isArray(raw.categories) && raw.categories.length
    ? raw.categories.map((c) => String(c))
    : raw.category
    ? [String(raw.category)]
    : ['Game'];
  const devices = Array.isArray(raw.platforms) && raw.platforms.length
    ? raw.platforms.map((d) => String(d))
    : Array.isArray(raw.devices) && raw.devices.length
    ? raw.devices.map((d) => String(d))
    : raw.device || raw.os
    ? [String(raw.device || raw.os)]
    : ['All Devices'];
  const steps = Array.isArray(raw.steps) && raw.steps.length
    ? raw.steps
    : Array.isArray(raw.events)
    ? raw.events
    : [];

  return {
    id: String(raw.offer_id || raw.id || raw.campaign_id || ''),
    name: String(raw.name || raw.offer_name || raw.title || 'Featured Offer'),
    description: String(raw.description || raw.requirements || raw.instructions || 'Complete the task steps carefully to earn Gems automatically.'),
    icon: String(raw.image_url || raw.icon || raw.icon_url || raw.image || raw.thumbnail || ''),
    url: String(raw.link || raw.tracking_url || raw.click_url || raw.url || ''),
    payoutUsd: payout,
    gems,
    currency: String(raw.currency || 'GEMS'),
    categories: cats,
    devices,
    countries: Array.isArray(raw.countries) ? raw.countries : raw.country ? [String(raw.country)] : ['ALL'],
    events: steps,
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
    let cfg = {};
    try {
      const cfgRes = await rtdbRequest('settings/platform');
      if (cfgRes && cfgRes.data && typeof cfgRes.data === 'object') cfg = cfgRes.data;
    } catch {
      try {
        const pubRes = await fetch(`${getRtdbUrl()}/settings/platform.json`);
        if (pubRes.ok) {
          const pubJson = await pubRes.json();
          if (pubJson && typeof pubJson === 'object') cfg = pubJson;
        }
      } catch {}
    }

    const apiKey = String(process.env.GAINTWALL_API_KEY || cfg.gaintwallApiKey || '').trim();
    const apiSecret = String(process.env.GAINTWALL_API_SECRET || '').trim();
    const rawPlacement = String(process.env.GAINTWALL_PLACEMENT_ID || cfg.gaintwallPlacementId || '').trim();
    const placementId = (!rawPlacement || rawPlacement === '7f030b44dd856f4d874d691d38222eca')
      ? 'eFNYs1xOhH7HtfDN3HOJbcViGcgaxl0H'
      : rawPlacement;
    const configuredEndpoint = String(process.env.GAINTWALL_OFFERS_ENDPOINT || cfg.gaintwallOffersEndpoint || '').trim();
    const exchangeRate = Number(cfg.exchangeRate || 55);
    const offerwallBaseUrl = String(process.env.GAINTWALL_OFFERWALL_URL || cfg.gaintwallOfferwallUrl || 'https://gaintwall.com/offerwall').trim();

    const activeApiKey = apiKey || placementId;
    const endpoint = configuredEndpoint || (activeApiKey && apiSecret ? 'https://gaintwall.com/api/v1/offers' : '');
    const iframeUrl = activeApiKey
      ? `${offerwallBaseUrl}?apiKey=${encodeURIComponent(activeApiKey)}&userId=${encodeURIComponent(uid)}`
      : '';

    if (!endpoint || !apiSecret) {
      return {
        statusCode: 200,
        headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
        body: JSON.stringify({
          ok: true,
          mode: 'iframe_or_pending_api',
          configured: Boolean(activeApiKey),
          offers: [],
          iframeUrl,
          message: 'Set GAINTWALL_API_KEY and GAINTWALL_API_SECRET in Netlify Environment Variables to load live GaintWall API offers.',
        }),
      };
    }

    const urlObj = new URL(endpoint);
    if (!urlObj.searchParams.has('apiKey') && !urlObj.searchParams.has('api_key') && activeApiKey) {
      urlObj.searchParams.set('apiKey', activeApiKey);
    }
    if (!urlObj.searchParams.has('apiSecret') && !urlObj.searchParams.has('api_secret') && apiSecret) {
      urlObj.searchParams.set('apiSecret', apiSecret);
    }
    if (uid && uid !== 'guest' && !urlObj.searchParams.has('userId')) {
      urlObj.searchParams.set('userId', uid);
    }
    if (!urlObj.searchParams.has('limit')) {
      urlObj.searchParams.set('limit', '50');
    }

    const apiRes = await fetch(urlObj.toString(), {
      headers: {
        'Accept': 'application/json',
      },
    });
    const rawJson = await apiRes.json().catch(() => ({}));
    if (!apiRes.ok) {
      return {
        statusCode: 200,
        headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
        body: JSON.stringify({
          ok: false,
          offers: [],
          iframeUrl,
          error: rawJson.message || rawJson.error || `GaintWall API returned HTTP ${apiRes.status}`,
        }),
      };
    }

    const list = Array.isArray(rawJson)
      ? rawJson
      : Array.isArray(rawJson.offers)
      ? rawJson.offers
      : Array.isArray(rawJson.data)
      ? rawJson.data
      : [];

    const offers = list.map((o) => normalizeOffer(o, exchangeRate)).filter((o) => o && o.id);
    if (offers.length) {
      await Promise.allSettled(
        offers.slice(0, 30).map((o) =>
          o.icon ? cacheOfferIconMeta({ offerId: o.id, name: o.name, icon: o.icon }) : Promise.resolve()
        )
      ).catch(() => {});
    }
    return {
      statusCode: 200,
      headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
      body: JSON.stringify({
        ok: true,
        mode: 'api_offers',
        configured: true,
        offers,
        iframeUrl,
      }),
    };
  } catch (err) {
    console.error('[Offers Proxy Error]:', err);
    return {
      statusCode: 500,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ok: false, error: 'Failed to load offers' }),
    };
  }
};
