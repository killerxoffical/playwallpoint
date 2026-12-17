'use strict';

const { sanitizeKey, rtdbRequest } = require('./_firebase');

function extractBaseGameName(offerName, eventName) {
  let raw = String(offerName || '').trim();
  const ev = String(eventName || '').trim();
  if (!raw) return '';
  if (ev && raw.toLowerCase().endsWith(` - ${ev.toLowerCase()}`)) {
    raw = raw.slice(0, raw.length - ev.length - 3).trim();
  } else if (raw.includes(' - ')) {
    raw = raw.slice(0, raw.lastIndexOf(' - ')).trim();
  }
  return raw;
}

function makeNameSlug(name) {
  return String(name || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 80);
}

async function fetchWithTimeout(url, options = {}, timeoutMs = 2800) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: ctrl.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function lookupGooglePlayIcon(queryName) {
  if (!queryName) return '';
  try {
    const searchUrl = `https://play.google.com/store/search?q=${encodeURIComponent(queryName)}&c=apps&hl=en&gl=US`;
    const res = await fetchWithTimeout(searchUrl, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
        'Accept-Language': 'en-US,en;q=0.9',
      },
    }, 3000);
    if (!res.ok) return '';
    const html = await res.text();
    const m = html.match(/https:\/\/play-lh\.googleusercontent\.com\/[A-Za-z0-9_-]{20,}/);
    if (m && m[0]) {
      return `${m[0]}=s128-rw`;
    }
  } catch {}
  return '';
}

async function lookupItunesIcon(queryName) {
  if (!queryName) return '';
  try {
    const url = `https://itunes.apple.com/search?term=${encodeURIComponent(queryName)}&entity=software&limit=1`;
    const res = await fetchWithTimeout(url, { headers: { Accept: 'application/json' } }, 2500);
    if (!res.ok) return '';
    const data = await res.json();
    const first = Array.isArray(data.results) && data.results[0];
    if (first && (first.artworkUrl100 || first.artworkUrl60)) {
      return String(first.artworkUrl100 || first.artworkUrl60);
    }
  } catch {}
  return '';
}

async function cacheOfferIconMeta({ offerId, name, icon }) {
  if (!icon) return;
  const now = Date.now();
  const payload = {
    offerId: String(offerId || ''),
    name: String(name || ''),
    icon: String(icon),
    updatedAt: now,
  };
  const jobs = [];
  if (offerId) {
    jobs.push(rtdbRequest(`offerMeta/byOffer/${sanitizeKey(offerId)}`, { method: 'PUT', body: payload }).catch(() => {}));
  }
  const slug = makeNameSlug(name);
  if (slug) {
    jobs.push(rtdbRequest(`offerMeta/byName/${slug}`, { method: 'PUT', body: payload }).catch(() => {}));
  }
  if (jobs.length) await Promise.allSettled(jobs);
}

async function resolveOfferIcon({ offerId = '', offerName = '', eventName = '', explicitIcon = '' } = {}) {
  const cleanExplicit = String(explicitIcon || '').trim();
  if (/^https?:\/\//i.test(cleanExplicit)) {
    await cacheOfferIconMeta({ offerId, name: extractBaseGameName(offerName, eventName) || offerName, icon: cleanExplicit }).catch(() => {});
    return cleanExplicit;
  }

  const baseName = extractBaseGameName(offerName, eventName) || String(offerName || '').trim();
  const slug = makeNameSlug(baseName);

  // 1. Check Firebase RTDB cached offer metadata first
  if (offerId) {
    try {
      const byOff = await rtdbRequest(`offerMeta/byOffer/${sanitizeKey(offerId)}`);
      if (byOff && byOff.data && byOff.data.icon) return String(byOff.data.icon);
    } catch {}
  }
  if (slug) {
    try {
      const byName = await rtdbRequest(`offerMeta/byName/${slug}`);
      if (byName && byName.data && byName.data.icon) return String(byName.data.icon);
    } catch {}
  }

  if (!baseName) return '';

  // 2. Fallback to Google Play Store icon search, then iTunes App Store API
  let found = await lookupGooglePlayIcon(baseName);
  if (!found) {
    found = await lookupItunesIcon(baseName);
  }
  if (found) {
    await cacheOfferIconMeta({ offerId, name: baseName, icon: found }).catch(() => {});
  }
  return found;
}

module.exports = {
  extractBaseGameName,
  makeNameSlug,
  cacheOfferIconMeta,
  resolveOfferIcon,
};
