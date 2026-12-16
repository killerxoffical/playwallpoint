'use strict';

const { rtdbRequest, verifyFirebaseIdToken, sanitizeKey } = require('./_firebase');

function normalizeOffer(raw, exchangeRate = 55) {
  if (!raw || typeof raw !== 'object') return null;
  const payout = Number(raw.payout || raw.payout_usd || raw.amount_usd || 0);
  const explicitReward = Number(raw.reward || raw.currency_amount || raw.points || raw.gems || 0);
  const gems = explicitReward > 0 ? Math.round(explicitReward * 100) / 100 : Math.round(payout * exchangeRate * 100) / 100;
  const cats = Array.isArray(raw.categories)
    ? raw.categories
    : raw.category
    ? [String(raw.category)]
    : ['Task'];
  const devices = Array.isArray(raw.devices)
    ? raw.devices
    : raw.device || raw.os
    ? [String(raw.device || raw.os)]
    : ['All Devices'];

  return {
    id: String(raw.offer_id || raw.id || raw.campaign_id || ''),
    name: String(raw.offer_name || raw.name || raw.title || 'Featured Offer'),
    description: String(raw.description || raw.requirements || raw.instructions || 'Complete the task steps carefully to earn Gems automatically.'),
    icon: String(raw.icon || raw.icon_url || raw.image || raw.thumbnail || ''),
    url: String(raw.tracking_url || raw.click_url || raw.url || raw.link || ''),
    payoutUsd: payout,
    gems,
    categories: cats,
    devices,
    countries: Array.isArray(raw.countries) ? raw.countries : raw.country ? [String(raw.country)] : ['ALL'],
    events: Array.isArray(raw.events) ? raw.events : [],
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
    const cfgRes = await rtdbRequest('settings/platform');
    const cfg = (cfgRes.data && typeof cfgRes.data === 'object') ? cfgRes.data : {};

    const apiKey = String(process.env.GAINTWALL_API_KEY || cfg.gaintwallApiKey || '').trim();
    const placementId = String(process.env.GAINTWALL_PLACEMENT_ID || cfg.gaintwallPlacementId || '7f030b44dd856f4d874d691d38222eca').trim();
    const endpoint = String(process.env.GAINTWALL_OFFERS_ENDPOINT || cfg.gaintwallOffersEndpoint || '').trim();
    const exchangeRate = Number(cfg.exchangeRate || 55);
    const offerwallBaseUrl = String(process.env.GAINTWALL_OFFERWALL_URL || cfg.gaintwallOfferwallUrl || 'https://gaintwall.com/offerwall').trim();

    const userIp = (event.headers && (event.headers['x-nf-client-connection-ip'] || event.headers['x-forwarded-for'] || '').split(',')[0].trim()) || '';
    const country = (event.headers && (event.headers['x-country'] || '')) || '';

    const activeApiKey = apiKey || placementId;
    const iframeUrl = activeApiKey
      ? `${offerwallBaseUrl}?apiKey=${encodeURIComponent(activeApiKey)}&userId=${encodeURIComponent(uid)}`
      : '';

    if (!endpoint) {
      return {
        statusCode: 200,
        headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
        body: JSON.stringify({
          ok: true,
          mode: 'iframe_or_pending_api',
          configured: Boolean(activeApiKey),
          offers: [],
          iframeUrl,
          message: 'Configure GAINTWALL_OFFERS_ENDPOINT & GAINTWALL_API_KEY to load native API offer cards.',
        }),
      };
    }

    const urlObj = new URL(endpoint);
    if (!urlObj.searchParams.has('apiKey') && !urlObj.searchParams.has('api_key') && activeApiKey) {
      urlObj.searchParams.set('apiKey', activeApiKey);
    }
    if (uid && uid !== 'guest') {
      urlObj.searchParams.set('userId', uid);
      urlObj.searchParams.set('user_id', uid);
    }
    if (userIp) urlObj.searchParams.set('ip', userIp);
    if (country) urlObj.searchParams.set('country', country);

    const apiRes = await fetch(urlObj.toString(), {
      headers: {
        'Accept': 'application/json',
        'X-API-Key': activeApiKey,
        'Authorization': activeApiKey ? `Bearer ${activeApiKey}` : '',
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
