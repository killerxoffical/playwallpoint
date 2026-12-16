'use strict';

const crypto = require('crypto');

const DEFAULT_RTDB_URL = 'https://playwallpoint-default-rtdb.firebaseio.com';
const DEFAULT_WEB_API_KEY = process.env.FIREBASE_WEB_API_KEY || 'AIzaSyDnxo9lZ0oPqrf95sh34Eq2WRxwVqeOSQ0';

let _cachedToken = null;
let _cachedTokenExp = 0;

function getRtdbUrl() {
  return (process.env.FIREBASE_DATABASE_URL || DEFAULT_RTDB_URL).replace(/\/+$/, '');
}

function getServiceAccount() {
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT;
  if (!raw) {
    throw new Error('Missing FIREBASE_SERVICE_ACCOUNT environment variable');
  }
  let parsed = raw.trim();
  if (!parsed.startsWith('{')) {
    parsed = Buffer.from(parsed, 'base64').toString('utf8');
  }
  const sa = JSON.parse(parsed);
  if (sa.private_key && sa.private_key.includes('\\n')) {
    sa.private_key = sa.private_key.replace(/\\n/g, '\n');
  }
  return sa;
}

function base64Url(input) {
  return Buffer.from(input)
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

async function getAccessToken() {
  const now = Math.floor(Date.now() / 1000);
  if (_cachedToken && now < _cachedTokenExp - 60) {
    return _cachedToken;
  }

  const sa = getServiceAccount();
  const header = base64Url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claim = base64Url(
    JSON.stringify({
      iss: sa.client_email,
      scope: 'https://www.googleapis.com/auth/userinfo.email https://www.googleapis.com/auth/firebase.database',
      aud: 'https://oauth2.googleapis.com/token',
      iat: now,
      exp: now + 3600,
    })
  );

  const signInput = `${header}.${claim}`;
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(signInput);
  const sig = base64Url(signer.sign(sa.private_key));
  const jwt = `${signInput}.${sig}`;

  const body = new URLSearchParams({
    grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
    assertion: jwt,
  });

  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  });
  const data = await res.json();
  if (!res.ok || !data.access_token) {
    throw new Error(`OAuth token exchange failed: ${data.error_description || data.error || res.status}`);
  }

  _cachedToken = data.access_token;
  _cachedTokenExp = now + Number(data.expires_in || 3600);
  return _cachedToken;
}

function sanitizeKey(raw) {
  return String(raw || '')
    .trim()
    .replace(/[.#$\[\]\/\\]/g, '_')
    .slice(0, 120);
}

function roundGems(n) {
  const val = Number(n);
  if (!Number.isFinite(val)) return 0;
  return Math.round(val * 100) / 100;
}

async function rtdbRequest(path, { method = 'GET', body = undefined, headers = {} } = {}) {
  const cleanPath = String(path || '').replace(/^\/+/, '');
  const token = await getAccessToken();
  const url = `${getRtdbUrl()}/${cleanPath}.json?access_token=${encodeURIComponent(token)}`;
  const opts = {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...headers,
    },
  };
  if (body !== undefined) {
    opts.body = JSON.stringify(body);
  }
  const res = await fetch(url, opts);
  const etag = res.headers.get('etag');
  const text = await res.text();
  let json = null;
  if (text) {
    try {
      json = JSON.parse(text);
    } catch {
      json = text;
    }
  }
  return { ok: res.ok, status: res.status, etag, data: json };
}

/**
 * Atomic compare-and-swap transaction on an RTDB path using ETag.
 * Retries up to maxAttempts on concurrent modification (HTTP 412).
 */
async function rtdbTransaction(path, updateFn, maxAttempts = 6) {
  const cleanPath = String(path || '').replace(/^\/+/, '');
  for (let i = 0; i < maxAttempts; i++) {
    const readRes = await rtdbRequest(cleanPath, {
      method: 'GET',
      headers: { 'X-Firebase-ETag': 'true' },
    });
    if (!readRes.ok) {
      throw new Error(`RTDB read failed (${readRes.status}) on ${cleanPath}`);
    }
    const nextVal = await updateFn(readRes.data);
    if (nextVal === undefined) {
      return { committed: false, value: readRes.data };
    }
    const writeRes = await rtdbRequest(cleanPath, {
      method: 'PUT',
      body: nextVal,
      headers: readRes.etag ? { 'if-match': readRes.etag } : {},
    });
    if (writeRes.status === 412) {
      continue;
    }
    if (!writeRes.ok) {
      throw new Error(`RTDB write failed (${writeRes.status}) on ${cleanPath}`);
    }
    return { committed: true, value: writeRes.data };
  }
  throw new Error(`RTDB transaction contention limit exceeded on ${cleanPath}`);
}

/**
 * Verifies a Firebase Auth ID token using Google Identity Toolkit REST API.
 */
async function verifyFirebaseIdToken(idToken) {
  const tok = String(idToken || '').trim();
  const apiKey = DEFAULT_WEB_API_KEY;
  if (!tok) throw new Error('Missing Authorization token');
  if (!apiKey) throw new Error('Missing FIREBASE_WEB_API_KEY environment variable');

  const res = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(apiKey)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ idToken: tok }),
  });
  const data = await res.json();
  if (!res.ok || !Array.isArray(data.users) || !data.users[0]) {
    throw new Error('Invalid or expired session token');
  }
  const u = data.users[0];
  return {
    uid: u.localId,
    email: u.email || '',
    name: u.displayName || '',
    photoURL: u.photoUrl || '',
  };
}

module.exports = {
  getRtdbUrl,
  sanitizeKey,
  roundGems,
  rtdbRequest,
  rtdbTransaction,
  verifyFirebaseIdToken,
};
