'use strict';

const { resolveOfferIcon, extractBaseGameName } = require('./_offerIcon');

const CORS_HEADERS = {
  'Content-Type': 'application/json',
  'Access-Control-Allow-Origin': '*',
  'Cache-Control': 'public, max-age=86400',
};

exports.handler = async (event) => {
  if (event.httpMethod === 'OPTIONS') {
    return { statusCode: 204, headers: CORS_HEADERS, body: '' };
  }
  if (event.httpMethod !== 'GET') {
    return { statusCode: 405, headers: CORS_HEADERS, body: JSON.stringify({ ok: false, error: 'Method Not Allowed' }) };
  }

  const q = event.queryStringParameters || {};
  const rawName = String(q.name || '').trim();
  const offerId = String(q.offerId || q.offer_id || '').trim();
  const baseName = extractBaseGameName(rawName, q.eventName || '') || rawName;

  if (!baseName && !offerId) {
    return { statusCode: 400, headers: CORS_HEADERS, body: JSON.stringify({ ok: false, error: 'Missing name or offerId' }) };
  }

  try {
    const icon = await resolveOfferIcon({ offerId, offerName: baseName });
    return {
      statusCode: 200,
      headers: CORS_HEADERS,
      body: JSON.stringify({ ok: true, name: baseName, offerId, icon: icon || '' }),
    };
  } catch (err) {
    return {
      statusCode: 200,
      headers: CORS_HEADERS,
      body: JSON.stringify({ ok: false, name: baseName, offerId, icon: '' }),
    };
  }
};
