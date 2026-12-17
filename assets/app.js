import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js';
import { getAnalytics, isSupported } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-analytics.js';
import {
  getAuth,
  onAuthStateChanged,
  GoogleAuthProvider,
  EmailAuthProvider,
  signInWithPopup,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  reauthenticateWithCredential,
  updatePassword,
  sendPasswordResetEmail,
  updateProfile,
  signOut,
} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js';
import {
  getDatabase,
  ref,
  onValue,
  update,
  get,
  query,
  orderByChild,
  limitToLast,
} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-database.js';

const firebaseConfig = {
  apiKey: 'AIzaSyDnxo9lZ0oPqrf95sh34Eq2WRxwVqeOSQ0',
  authDomain: 'playwallpoint.firebaseapp.com',
  databaseURL: 'https://playwallpoint-default-rtdb.firebaseio.com',
  projectId: 'playwallpoint',
  storageBucket: 'playwallpoint.firebasestorage.app',
  messagingSenderId: '538928471486',
  appId: '1:538928471486:web:136c46806044d14e5aadef',
  measurementId: 'G-XSHR8VQ805',
};

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getDatabase(app);
isSupported().then((ok) => {
  if (ok) getAnalytics(app);
}).catch(() => {});

const state = {
  user: null,
  profile: null,
  isSignup: true,
  screen: 'earn',
  payoutCfg: {
    gemToBdt: 1,
    gemsPerUsdt: 120,
    minWithdrawGems: 1500,
    minBinanceGems: 1500,
    methods: { bkash: true, nagad: true, rocket: true, binance: true },
  },
  platformCfg: {
    gaintwallPlacementId: 'eFNYs1xOhH7HtfDN3HOJbcViGcgaxl0H',
    gaintwallApiKey: '',
    gaintwallOfferwallUrl: 'https://gaintwall.com/offerwall',
    supportTelegram: '',
    notice: '',
  },
  offers: [],
  iframeUrl: '',
  selectedCat: 'all',
  wdMethod: 'bkash',
  history: [],
  actFilter: 'all',
  iconCache: (() => {
    try { return JSON.parse(localStorage.getItem('pwp_offer_icons_v1') || '{}') || {}; } catch { return {}; }
  })(),
  iconInflight: {},
  referralCode: '',
  referralsList: [],
  referralEarnings: [],
  refListPage: 1,
  refEarnPage: 1,
  unsubs: [],
};

const REF_PAGE_SIZE = 10;

function saveStoredRefCode(code) {
  const clean = String(code || '').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 32);
  if (!clean) return '';
  try { localStorage.setItem('pwp_ref_code', clean); } catch {}
  try { sessionStorage.setItem('pwp_ref_code', clean); } catch {}
  try { document.cookie = `pwp_ref_code=${encodeURIComponent(clean)};path=/;max-age=${60 * 60 * 24 * 30};SameSite=Lax`; } catch {}
  return clean;
}

function readStoredRefCode() {
  try {
    const sp = new URLSearchParams(window.location.search);
    const fromQuery = sp.get('ref') || sp.get('r') || sp.get('code') || '';
    if (fromQuery) return saveStoredRefCode(fromQuery);
  } catch {}
  try {
    const hm = (window.location.hash || '').match(/ref=([A-Za-z0-9_-]{4,32})/i);
    if (hm && hm[1]) return saveStoredRefCode(hm[1]);
  } catch {}
  try {
    const ls = localStorage.getItem('pwp_ref_code');
    if (ls) return ls.trim().toUpperCase();
  } catch {}
  try {
    const ss = sessionStorage.getItem('pwp_ref_code');
    if (ss) return ss.trim().toUpperCase();
  } catch {}
  try {
    const cm = document.cookie.match(/(?:^|;\s*)pwp_ref_code=([^;]+)/);
    if (cm && cm[1]) return decodeURIComponent(cm[1]).trim().toUpperCase();
  } catch {}
  return '';
}

function clearStoredRefCode() {
  try { localStorage.removeItem('pwp_ref_code'); } catch {}
  try { sessionStorage.removeItem('pwp_ref_code'); } catch {}
  try { document.cookie = 'pwp_ref_code=;path=/;max-age=0;SameSite=Lax'; } catch {}
}

// Capture incoming ?ref=CODE / ?r=CODE / #ref=CODE from invite URL immediately
try {
  const activeRef = readStoredRefCode();
  if (activeRef) {
    const b = document.getElementById('signupRefBanner');
    const t = document.getElementById('signupRefCodeTxt');
    const inp = document.getElementById('authRefCode');
    if (b) b.classList.remove('hidden');
    if (t) t.textContent = activeRef;
    if (inp && !inp.value) inp.value = activeRef;
  }
} catch {}

const $ = (id) => document.getElementById(id);

function refreshIcons() {
  if (window.lucide && typeof window.lucide.createIcons === 'function') {
    window.lucide.createIcons();
  }
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function showToast(msg, type = 'info') {
  const wrap = $('toastContainer');
  if (!wrap) return;
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.textContent = msg;
  wrap.appendChild(el);
  setTimeout(() => el.remove(), 3800);
}

function fmtGems(n) {
  const num = Number(n) || 0;
  return Number.isInteger(num) ? String(num) : num.toFixed(2);
}

function fmtDate(ms) {
  if (!ms) return '—';
  try {
    return new Date(Number(ms)).toLocaleDateString('en-GB', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    });
  } catch {
    return '—';
  }
}

function switchScreen(name) {
  state.screen = name;
  try { localStorage.setItem('pwp_last_screen', name); } catch {}
  const titles = {
    earn: 'Earn',
    wallet: 'Cashout',
    referrals: 'Referrals',
    activity: 'Activity',
    profile: 'Profile',
  };
  if ($('pageTitle')) $('pageTitle').textContent = titles[name] || 'PlayWallPoint';

  ['earn', 'wallet', 'referrals', 'activity', 'profile'].forEach((s) => {
    const el = $(`scr-${s}`);
    if (el) el.classList.toggle('hidden', s !== name);
  });

  document.querySelectorAll('[data-screen]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.screen === name);
  });
  refreshIcons();
  resolveMissingHistoryIcons(filtered);
}

function renderBalanceAndRates() {
  const gems = Number(state.profile?.gems || 0);
  const earned = Number(state.profile?.totalEarned || 0);
  const completed = Number(state.profile?.completedOffers || 0);
  const bdtRate = Number(state.payoutCfg.gemToBdt || 1);
  const usdtRate = Number(state.payoutCfg.gemsPerUsdt || 120);

  if ($('topGems')) $('topGems').textContent = fmtGems(gems);
  try { localStorage.setItem('pwp_cached_gems', fmtGems(gems)); } catch {}
  if ($('profTotalEarned')) $('profTotalEarned').textContent = `${fmtGems(earned)} Gems`;
  if ($('profCompletedCount')) $('profCompletedCount').textContent = String(completed);
  if ($('dashEarnedVal')) $('dashEarnedVal').textContent = `${fmtGems(earned)} Gems`;
  if ($('dashCompletedVal')) $('dashCompletedVal').textContent = String(completed);

  document.querySelectorAll('.wd-bdt-rate-hint').forEach((el) => {
    el.textContent = `1 Gem = ৳${bdtRate} Taka`;
  });
  if ($('binanceRateHint')) $('binanceRateHint').textContent = `${usdtRate} Gems = 1 USDT`;
  if ($('wdAvailGems')) $('wdAvailGems').textContent = `${fmtGems(gems)} Gems`;

  updateWithdrawPreview();
}

function updateWithdrawMethodUI() {
  const m = state.wdMethod;
  document.querySelectorAll('.method-card').forEach((c) => {
    c.classList.toggle('active', c.dataset.method === m);
  });
  const isCrypto = m === 'binance';
  $('wdNetworkWrap').classList.toggle('hidden', !isCrypto);
  const labels = {
    bkash: ['bKash Personal Number', '017XXXXXXXX'],
    nagad: ['Nagad Personal Number', '017XXXXXXXX'],
    rocket: ['Rocket Account Number', '017XXXXXXXX'],
    binance: ['Binance Pay ID / USDT Address', 'Enter Binance ID or Wallet Address'],
  };
  $('wdAccountLabel').textContent = labels[m][0];
  $('wdAccount').placeholder = labels[m][1];

  const minReq = Math.max(
    1500,
    isCrypto
      ? Number(state.payoutCfg.minBinanceGems || 1500)
      : Number(state.payoutCfg.minWithdrawGems || 1500)
  );
  $('wdGems').min = String(minReq);
  $('wdMinLabel').textContent = `${minReq.toLocaleString()} Gems`;
  updateWithdrawPreview();
}

function updateWithdrawPreview() {
  const gems = Number($('wdGems').value || 0);
  if (state.wdMethod === 'binance') {
    const usdt = gems > 0 ? (gems / Number(state.payoutCfg.gemsPerUsdt || 120)).toFixed(2) : '0.00';
    $('wdReceivePreview').textContent = `$${usdt} USDT`;
  } else {
    const bdt = gems > 0 ? (gems * Number(state.payoutCfg.gemToBdt || 1)).toFixed(2) : '0.00';
    $('wdReceivePreview').textContent = `৳${bdt} Taka`;
  }
}

function normalizeTelegramUrl(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  if (/^https?:\/\//i.test(s)) return s;
  const handle = s.replace(/^@+/, '').replace(/^t\.me\//i, '').trim();
  return handle ? `https://t.me/${encodeURIComponent(handle)}` : '';
}

function syncSupportLinks() {
  const url = normalizeTelegramUrl(state.platformCfg.supportTelegram);
  document.querySelectorAll('.js-tg-support').forEach((el) => {
    if (url) {
      el.href = url;
      el.target = '_blank';
      el.rel = 'noopener noreferrer';
    } else {
      el.href = '#';
      el.removeAttribute('target');
    }
  });
}

function renderOffers() {
  const wrap = $('liveOffersWrap');
  const grid = $('offersGrid');
  if (!state.offers || state.offers.length === 0) {
    if (wrap) wrap.classList.add('hidden');
    if (grid) grid.innerHTML = '';
    return;
  }
  if (wrap) wrap.classList.remove('hidden');

  const q = ($('offerSearch').value || '').trim().toLowerCase();
  const cat = state.selectedCat;
  const sortBy = $('offerSort').value;

  let list = state.offers.filter((o) => {
    if (cat !== 'all') {
      const joined = `${(o.categories || []).join(' ')} ${o.name || ''}`.toLowerCase();
      if (cat === 'signup' && !joined.includes('sign')) return false;
      if (cat !== 'signup' && !joined.includes(cat)) return false;
    }
    if (q) {
      const hay = `${o.name} ${o.description} ${(o.categories || []).join(' ')}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  if (sortBy === 'high') list.sort((a, b) => (b.gems || 0) - (a.gems || 0));
  else if (sortBy === 'low') list.sort((a, b) => (a.gems || 0) - (b.gems || 0));
  else if (sortBy === 'name') list.sort((a, b) => String(a.name).localeCompare(String(b.name)));

  if (!list.length) {
    grid.innerHTML = `<div style="grid-column:1/-1;text-align:center;padding:24px;color:var(--text-muted);background:var(--surface);border:1px solid var(--border);border-radius:14px;">No live offers match "${escapeHtml(q || cat)}".</div>`;
    return;
  }

  grid.innerHTML = list
    .map((o) => {
      const catLabel = (o.categories && o.categories[0]) || 'Task';
      const thumbHtml = o.icon
        ? `<img src="${escapeHtml(o.icon)}" alt="${escapeHtml(o.name)}" loading="lazy" onerror="this.style.display='none'" />`
        : `<div style="width:100%;height:100%;background:#eef2ff;display:flex;align-items:center;justify-content:center;">
             <i data-lucide="sparkles" style="width:30px;height:30px;color:#4f46e5;"></i>
           </div>`;

      return `
      <article class="oc-offer-card" data-offer-id="${escapeHtml(o.id)}" role="button" tabindex="0">
        <div class="oc-offer-thumb">${thumbHtml}</div>
        <div class="oc-offer-body">
          <h3 class="oc-offer-title">${escapeHtml(o.name)}</h3>
          <p class="oc-offer-sub">${escapeHtml(o.description)}</p>
          <div class="oc-offer-bottom">
            <span class="oc-cat-tag">${escapeHtml(catLabel)}</span>
            <span class="reward-chip mono">+${fmtGems(o.gems)}</span>
          </div>
        </div>
      </article>`;
    })
    .join('');

  grid.querySelectorAll('.oc-offer-card').forEach((card) => {
    card.addEventListener('click', () => {
      const found = state.offers.find((x) => x.id === card.dataset.offerId);
      if (found) openOfferModal(found);
    });
  });
  refreshIcons();
  resolveMissingHistoryIcons(filtered);
}

function openOfferModal(offer) {
  $('omIcon').src = offer.icon || '/assets/logo.png';
  $('omTitle').textContent = offer.name;
  $('omBadge').textContent = `+${fmtGems(offer.gems)} Gems`;
  $('omDesc').textContent = offer.description || 'Complete all offer steps carefully to receive automatic postback credit.';
  $('omStartBtn').href = offer.url || state.iframeUrl || '#';

  const evWrap = $('omEventsWrap');
  const evList = $('omEventsList');
  if (Array.isArray(offer.events) && offer.events.length) {
    evWrap.classList.remove('hidden');
    evList.innerHTML = offer.events
      .map(
        (ev) => {
          const stepTitle = ev.name || ev.title || ev.event_name || ev.description || 'Milestone';
          const stepReward = ev.payout_local ?? ev.reward ?? ev.gems ?? (ev.payout ? Number(ev.payout) * 55 : 0);
          return `<div style="display:flex;justify-content:space-between;gap:10px;">
            <span>${escapeHtml(stepTitle)}</span>
            <strong class="mono" style="color:var(--emerald);white-space:nowrap;">+${fmtGems(stepReward)} Gems</strong>
          </div>`;
        }
      )
      .join('');
  } else {
    evWrap.classList.add('hidden');
  }
  $('offerModal').classList.remove('hidden');
}

function openWallView() {
  $('earnCatalogView').classList.add('hidden');
  $('offerwallFramePanel').classList.remove('hidden');
}

function closeWallView() {
  $('offerwallFramePanel').classList.add('hidden');
  $('earnCatalogView').classList.remove('hidden');
}

function describeActivityEntry(h) {
  const type = String(h.type || 'offer_credit').trim();
  const rawName = String(h.offerName || '').trim();
  const rawEvent = String(h.eventName || '').trim();
  const rawTx = String(h.transactionId || h.id || '').trim();
  const g = Number(h.gems || 0);

  let title = rawName || 'Activity';
  let reason = rawEvent;
  let typeLabel = 'Offer Milestone';
  let typeBadgeCls = 'badge-indigo';
  let toneCls = 'is-earn';
  let iconName = 'gamepad-2';

  if (type === 'offer_credit' || type === 'offer_reversal') {
    if (rawName.includes(' - ')) {
      const idx = rawName.lastIndexOf(' - ');
      const gamePart = rawName.slice(0, idx).trim();
      const stepPart = rawName.slice(idx + 3).trim();
      if (gamePart) title = gamePart;
      if (!reason && stepPart) reason = stepPart;
      else if (reason && stepPart && stepPart.toLowerCase() !== reason.toLowerCase() && !reason.toLowerCase().includes(stepPart.toLowerCase())) {
        reason = `${stepPart} (${reason})`;
      }
    }
    if (type === 'offer_reversal') {
      typeLabel = 'Chargeback';
      typeBadgeCls = 'badge-rose';
      toneCls = 'is-rev';
      iconName = 'rotate-ccw';
      reason = reason ? `Reversed: ${reason}` : 'Offer credit reversed by advertiser';
    } else {
      typeLabel = 'Game Task';
      typeBadgeCls = 'badge-emerald';
      toneCls = 'is-earn';
      iconName = 'gamepad-2';
      reason = reason || 'Task / Milestone completed';
    }
  } else if (type === 'referral_bonus') {
    const m = rawName.match(/\(([^)]+)\)/);
    title = '10% Referral Commission';
    reason = m && m[1] ? `From ${m[1].trim()}'s cashout` : (rawName || 'Friend withdrawal reward');
    typeLabel = 'Referral 10%';
    typeBadgeCls = 'badge-indigo';
    toneCls = 'is-ref';
    iconName = 'users';
  } else if (type === 'withdraw') {
    const m = rawName.match(/\(([^)]+)\)/);
    const methodPart = rawName.split('(')[0].replace(/withdrawal/i, '').trim() || 'Payout';
    title = `${methodPart} Cashout`;
    reason = m && m[1] ? `Account: ${m[1].trim()}` : 'Withdrawal request';
    typeLabel = 'Withdrawal';
    typeBadgeCls = 'badge-slate';
    toneCls = 'is-wd';
    iconName = 'wallet';
  } else if (type === 'refund') {
    title = 'Withdrawal Refund';
    reason = rawName.replace(/^Refund:\s*/i, '') || 'Returned to balance';
    typeLabel = 'Refund';
    typeBadgeCls = 'badge-amber';
    toneCls = 'is-warn';
    iconName = 'rotate-ccw';
  } else if (type === 'admin_adjust') {
    title = g >= 0 ? 'Admin Bonus Credit' : 'Admin Balance Adjustment';
    reason = rawName || 'Manual account update';
    typeLabel = 'Admin Adjust';
    typeBadgeCls = 'badge-slate';
    toneCls = g >= 0 ? 'is-ref' : 'is-rev';
    iconName = 'shield-check';
  } else {
    typeLabel = type.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
    reason = reason || 'Account activity';
  }

  let iconUrl = String(h.offerIcon || h.icon || '').trim();
  let matchedOffer = null;
  if (!iconUrl && Array.isArray(state.offers) && state.offers.length) {
    if (h.offerId) {
      matchedOffer = state.offers.find((o) => String(o.id) === String(h.offerId));
    }
    if (!matchedOffer && title) {
      const lowTitle = title.toLowerCase();
      matchedOffer = state.offers.find((o) => {
        const on = String(o.name || '').trim().toLowerCase();
        return on && (on === lowTitle || lowTitle.includes(on) || on.includes(lowTitle));
      });
    }
    if (matchedOffer && matchedOffer.icon) iconUrl = matchedOffer.icon;
  }

  const cacheKey = String(h.offerId || title || '').trim().toLowerCase();
  if (!iconUrl && cacheKey && state.iconCache[cacheKey] && state.iconCache[cacheKey] !== '__none__') {
    iconUrl = state.iconCache[cacheKey];
  }
  if (!iconUrl && title) {
    const nameKey = title.toLowerCase();
    if (state.iconCache[nameKey] && state.iconCache[nameKey] !== '__none__') {
      iconUrl = state.iconCache[nameKey];
    }
  }

  const shortRef = rawTx.length > 14 ? `#…${rawTx.slice(-8)}` : (rawTx ? `#${rawTx}` : '');
  return {
    title,
    reason,
    typeLabel,
    typeBadgeCls,
    toneCls,
    iconName,
    iconUrl,
    needsIconLookup: !iconUrl && (type === 'offer_credit' || type === 'offer_reversal') && Boolean(title),
    cacheKey,
    shortRef,
    fullRef: rawTx,
  };
}

function saveIconCacheLocal() {
  try {
    const entries = Object.entries(state.iconCache || {}).slice(-80);
    localStorage.setItem('pwp_offer_icons_v1', JSON.stringify(Object.fromEntries(entries)));
  } catch {}
}

function resolveMissingHistoryIcons(items) {
  if (!Array.isArray(items) || !items.length) return;
  const pending = [];
  items.forEach((h) => {
    const info = describeActivityEntry(h);
    if (!info.needsIconLookup) return;
    const key = info.cacheKey || info.title.toLowerCase();
    if (!key || state.iconCache[key] || state.iconInflight[key]) return;
    state.iconInflight[key] = true;
    pending.push({ key, title: info.title, offerId: String(h.offerId || '').trim() });
  });
  if (!pending.length) return;

  pending.slice(0, 8).forEach(async (item) => {
    try {
      const qs = new URLSearchParams({ name: item.title });
      if (item.offerId) qs.set('offerId', item.offerId);
      const res = await fetch(`/api/offer-icon?${qs.toString()}`);
      const data = await res.json().catch(() => ({}));
      if (data && data.icon) {
        state.iconCache[item.key] = data.icon;
        if (item.title) state.iconCache[item.title.toLowerCase()] = data.icon;
        saveIconCacheLocal();
        renderHistoryAndWithdrawals();
      } else {
        state.iconCache[item.key] = '__none__';
      }
    } catch {
      delete state.iconInflight[item.key];
    } finally {
      delete state.iconInflight[item.key];
    }
  });
}

function renderHistoryAndWithdrawals() {
  const wdList = state.history.filter((h) => h.type === 'withdraw');
  const wdBody = $('withdrawHistoryBody');
  if (!wdList.length) {
    wdBody.innerHTML = '<tr><td colspan="6" style="text-align:center;color:var(--text-muted);padding:24px;">No withdrawals yet</td></tr>';
  } else {
    wdBody.innerHTML = wdList
      .map((w) => {
        const badgeCls =
          w.status === 'paid' || w.status === 'approved'
            ? 'badge-emerald'
            : w.status === 'rejected'
            ? 'badge-rose'
            : 'badge-amber';
        const subDate = fmtDate(w.createdAt);
        return `<tr>
          <td><strong>${escapeHtml((w.offerName || '').split('(')[0].replace('Withdrawal', '').trim() || 'Payout')}</strong></td>
          <td class="mono" style="font-size:0.78rem;">${escapeHtml((w.offerName || '').match(/\(([^)]+)\)/)?.[1] || '—')}</td>
          <td class="mono">${fmtGems(Math.abs(w.gems || 0))}</td>
          <td class="mono">${w.currency === 'USDT' ? `$${Number(w.payoutAmount || 0).toFixed(2)}` : `৳${Number(w.payoutAmount || 0).toFixed(2)}`}</td>
          <td class="mono" style="font-size:0.76rem;color:var(--text-muted);">${subDate}</td>
          <td><span class="badge ${badgeCls}">${escapeHtml(w.status)}</span></td>
        </tr>`;
      })
      .join('');
  }

  const filtered = state.history.filter((h) => {
    if (state.actFilter === 'all') return true;
    if (state.actFilter === 'offer_credit') {
      return h.type === 'offer_credit' || h.type === 'referral_bonus' || h.type === 'refund' || (h.type === 'admin_adjust' && Number(h.gems || 0) >= 0);
    }
    return h.type === state.actFilter;
  });
  const actBody = $('activityTableBody');
  if (!filtered.length) {
    actBody.innerHTML = '<tr><td colspan="5" style="text-align:center;color:var(--text-muted);padding:28px;">No activity yet</td></tr>';
    return;
  }
  actBody.innerHTML = filtered
    .map((h) => {
      const g = Number(h.gems || 0);
      const isPos = g >= 0;
      const stRaw = String(h.status || 'approved').toLowerCase();
      const badgeCls =
        stRaw === 'approved' || stRaw === 'paid'
          ? 'badge-emerald'
          : stRaw === 'rejected'
          ? 'badge-rose'
          : 'badge-amber';
      const stLabel = stRaw.charAt(0).toUpperCase() + stRaw.slice(1);
      const info = describeActivityEntry(h);
      const iconHtml = info.iconUrl
        ? `<img src="${escapeHtml(info.iconUrl)}" alt="" loading="lazy" onerror="this.parentElement.innerHTML='<i data-lucide=\\'gamepad-2\\' style=\\'width:17px;height:17px;\\'></i>'" />`
        : `<i data-lucide="${escapeHtml(info.iconName)}" style="width:17px;height:17px;"></i>`;
      return `<tr>
        <td>
          <div class="act-item">
            <div class="act-icon ${info.toneCls}">${iconHtml}</div>
            <div class="act-main">
              <div class="act-title">${escapeHtml(info.title)}</div>
              <div class="act-meta">
                ${info.reason ? `<span class="act-reason ${info.toneCls}">${escapeHtml(info.reason)}</span>` : ''}
                ${info.shortRef ? `<span class="act-ref mono" title="${escapeHtml(info.fullRef)}">${escapeHtml(info.shortRef)}</span>` : ''}
              </div>
            </div>
          </div>
        </td>
        <td><span class="badge ${info.typeBadgeCls}">${escapeHtml(info.typeLabel)}</span></td>
        <td class="mono" style="font-weight:700;color:${isPos ? 'var(--emerald)' : 'var(--rose)'};white-space:nowrap;">${isPos ? '+' : ''}${fmtGems(g)}</td>
        <td><span class="badge ${badgeCls}">${escapeHtml(stLabel)}</span></td>
        <td style="font-size:0.78rem;color:var(--text-muted);white-space:nowrap;">${fmtDate(h.createdAt)}</td>
      </tr>`;
    })
    .join('');
  refreshIcons();
  resolveMissingHistoryIcons(filtered);
}

async function fetchOffers() {
  if (!state.user) return;
  try {
    const token = await state.user.getIdToken();
    const res = await fetch('/api/offers', {
      headers: { Authorization: `Bearer ${token}` },
      cache: 'no-store',
    });
    const data = await res.json();
    state.offers = Array.isArray(data.offers) ? data.offers : [];
    state.iframeUrl = data.iframeUrl || '';
  } catch {
    state.offers = [];
  }

  const uid = state.user.uid;
  const rawKey = state.platformCfg.gaintwallApiKey || state.platformCfg.gaintwallPlacementId || '';
  const fallbackKey = (!rawKey || rawKey === '7f030b44dd856f4d874d691d38222eca')
    ? 'eFNYs1xOhH7HtfDN3HOJbcViGcgaxl0H'
    : rawKey;
  const baseUrl = state.platformCfg.gaintwallOfferwallUrl || 'https://gaintwall.com/offerwall';
  const wallUrl = state.iframeUrl || (fallbackKey ? `${baseUrl}?apiKey=${encodeURIComponent(fallbackKey)}&userId=${encodeURIComponent(uid)}` : '');
  state.iframeUrl = wallUrl;

  if (wallUrl) {
    $('btnExternalWallLink').href = wallUrl;
    if ($('gaintwallIframe').src !== wallUrl) {
      $('gaintwallIframe').src = wallUrl;
    }
  }
  $('wallUidPreview').textContent = uid;
  renderOffers();
  renderHistoryAndWithdrawals();

  // In live Offerwall mode (when no native API offer cards are returned), open the live GaintWall Offerwall directly
  if ((!state.offers || state.offers.length === 0) && wallUrl) {
    openWallView();
  }
}

function clearSubscriptions() {
  state.unsubs.forEach((fn) => {
    try { fn(); } catch {}
  });
  state.unsubs = [];
}

async function ensureUserProfile(user) {
  const uRef = ref(db, `users/${user.uid}`);
  const now = Date.now();
  const displayName = user.displayName || user.email?.split('@')[0] || 'Player';
  const email = user.email || '';
  const photoURL = user.photoURL || '';

  let exists = false;
  try {
    const snap = await get(uRef);
    exists = snap.exists();
  } catch (e) {
    console.warn('[ensureUserProfile read warn]:', e && e.message);
  }

  try {
    if (!exists) {
      await update(uRef, {
        uid: user.uid,
        name: displayName,
        email,
        photoURL,
        gems: 0,
        totalEarned: 0,
        totalWithdrawn: 0,
        completedOffers: 0,
        createdAt: now,
        lastLoginAt: now,
      });
    } else {
      await update(uRef, {
        name: displayName,
        email,
        photoURL,
        lastLoginAt: now,
      });
    }
  } catch (e) {
    try {
      await update(uRef, { name: displayName, email, photoURL, lastLoginAt: now });
    } catch {}
  }
}

function attachListeners(user) {
  clearSubscriptions();

  const fallbackName = user.displayName || user.email?.split('@')[0] || 'Player';
  $('profName').textContent = fallbackName;
  $('profEmail').textContent = user.email || '';
  $('profUid').value = user.uid;
  if (user.photoURL) {
    $('profAvatar').src = user.photoURL;
    if ($('topAvatarImg')) $('topAvatarImg').src = user.photoURL;
  }

  state.unsubs.push(
    onValue(ref(db, `users/${user.uid}`), (snap) => {
      state.profile = snap.val() || { gems: 0 };
      const resolvedName = state.profile.name || fallbackName;
      const resolvedEmail = state.profile.email || user.email || '';
      $('profName').textContent = resolvedName;
      $('profEmail').textContent = resolvedEmail;
      if ($('profAccEmail')) $('profAccEmail').textContent = resolvedEmail || '—';
      if ($('profNameInput') && document.activeElement !== $('profNameInput')) {
        $('profNameInput').value = resolvedName;
      }
      if ($('profMemberSince')) {
        const joined = state.profile.createdAt || (user.metadata?.creationTime ? Date.parse(user.metadata.creationTime) : Date.now());
        $('profMemberSince').textContent = fmtDate(joined);
      }
      $('profUid').value = user.uid;
      if (user.photoURL || state.profile.photoURL) {
        const av = user.photoURL || state.profile.photoURL;
        $('profAvatar').src = av;
        if ($('topAvatarImg')) $('topAvatarImg').src = av;
      }

      // Telegram contact display
      const tg = String(state.profile.telegram || '').trim();
      if ($('profTgValue')) $('profTgValue').textContent = tg || 'Not linked yet';
      if ($('profTgInput') && document.activeElement !== $('profTgInput')) {
        $('profTgInput').value = tg;
      }

      // Referral code, sponsor status & live lists
      if (state.profile.referralCode) {
        applyReferralCodeUI(state.profile.referralCode);
      }
      syncReferredByUI(state.profile);
      const refObj = state.profile.referrals && typeof state.profile.referrals === 'object' ? state.profile.referrals : {};
      state.referralsList = Object.values(refObj).sort((a, b) => Number(b.joinedAt || 0) - Number(a.joinedAt || 0));
      const earnObj = state.profile.referralEarnings && typeof state.profile.referralEarnings === 'object' ? state.profile.referralEarnings : {};
      state.referralEarnings = Object.values(earnObj).sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0));
      renderReferralsUI();

      syncBannedOverlay(user.uid, state.profile);
      renderBalanceAndRates();
    })
  );

  const histQ = query(ref(db, `users/${user.uid}/history`), orderByChild('createdAt'), limitToLast(80));
  state.unsubs.push(
    onValue(histQ, (snap) => {
      const raw = snap.val() || {};
      state.history = Object.values(raw).sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0));
      renderHistoryAndWithdrawals();
    })
  );

  state.unsubs.push(
    onValue(ref(db, 'settings'), (snap) => {
      const s = snap.val() || {};
      if (s.payout) state.payoutCfg = { ...state.payoutCfg, ...s.payout };
      if (s.platform) {
        state.platformCfg = { ...state.platformCfg, ...s.platform };
        applyPlatformControls(state.platformCfg);
      }
      renderBalanceAndRates();
      updateWithdrawMethodUI();
    })
  );
}

function syncBannedOverlay(uid, profile) {
  const ov = $('bannedOverlay');
  if (!ov) return;
  const isBanned = Boolean(profile && profile.banned);
  ov.classList.toggle('hidden', !isBanned);
  if (isBanned) {
    if ($('bannedReasonText')) {
      $('bannedReasonText').textContent =
        (profile.banReason || '').trim() ||
        'Your account has been suspended by an administrator due to a policy violation.';
    }
    if ($('bannedUidText')) $('bannedUidText').textContent = uid || '—';
    refreshIcons();
  }
}

function applyPlatformControls(p = {}) {
  const notice = String(p.notice || '').trim();
  if ($('siteNoticeBar')) $('siteNoticeBar').classList.toggle('hidden', !notice);
  if ($('siteNoticeText')) $('siteNoticeText').textContent = notice;
  syncSupportLinks();

  // 1. Live Maintenance Mode
  const maintOn = Boolean(p.maintenanceEnabled);
  const maintOv = $('maintenanceOverlay');
  if (maintOv) {
    maintOv.classList.toggle('hidden', !maintOn);
    if (maintOn) {
      if ($('maintTitle')) $('maintTitle').textContent = String(p.maintenanceTitle || "We're Upgrading PlayWallPoint").trim();
      if ($('maintMsg')) $('maintMsg').textContent = String(p.maintenanceMessage || 'We are performing scheduled upgrades for faster offer tracking and rewards. Please check back shortly.').trim();
      if ($('maintEta')) $('maintEta').textContent = String(p.maintenanceEta || 'Scheduled Maintenance').trim();
      refreshIcons();
    }
  }

  // 2. Live Website Update Popup
  const updId = String(p.updateId || '').trim();
  const updModal = $('siteUpdateModal');
  if (updModal && updId) {
    let appliedId = '';
    try { appliedId = localStorage.getItem('pwp_applied_update_id') || ''; } catch {}
    if (appliedId !== updId) {
      state.pendingUpdateId = updId;
      if ($('updVersionPill')) $('updVersionPill').textContent = String(p.updateVersion || 'New Update').trim();
      if ($('updTitle')) $('updTitle').textContent = String(p.updateTitle || 'Update Available!').trim();
      if ($('updMessageBox')) $('updMessageBox').textContent = String(p.updateMessage || 'A fresh version of PlayWallPoint is ready. Tap Update Now to refresh and get the latest improvements.').trim();
      updModal.classList.remove('hidden');
      refreshIcons();
    } else {
      updModal.classList.add('hidden');
    }
  } else if (updModal) {
    updModal.classList.add('hidden');
  }
}

// Global settings watcher (works even before login for Maintenance, Support & Update Popup)
onValue(ref(db, 'settings/platform'), (snap) => {
  const p = snap.val();
  if (p && typeof p === 'object') {
    state.platformCfg = { ...state.platformCfg, ...p };
    applyPlatformControls(state.platformCfg);
  }
});

if ($('btnMaintRefresh')) {
  $('btnMaintRefresh').addEventListener('click', () => {
    window.location.reload();
  });
}

if ($('btnBannedSignOut')) {
  $('btnBannedSignOut').addEventListener('click', () => {
    if ($('bannedOverlay')) $('bannedOverlay').classList.add('hidden');
    signOut(auth);
  });
}

if ($('btnApplySiteUpdate')) {
  $('btnApplySiteUpdate').addEventListener('click', async () => {
    const btn = $('btnApplySiteUpdate');
    const updId = state.pendingUpdateId || String(state.platformCfg.updateId || Date.now());
    btn.disabled = true;
    btn.innerHTML = '<i data-lucide="refresh-cw" class="spin" style="width:17px;height:17px;"></i><span>Applying Update...</span>';
    refreshIcons();
    try { localStorage.setItem('pwp_applied_update_id', updId); } catch {}
    try {
      if (window.caches && typeof window.caches.keys === 'function') {
        const keys = await window.caches.keys();
        await Promise.all(keys.map((k) => window.caches.delete(k)));
      }
    } catch {}
    setTimeout(() => {
      try {
        const u = new URL(window.location.href);
        u.searchParams.set('v', updId);
        window.location.replace(u.toString());
      } catch {
        window.location.reload();
      }
    }, 450);
  });
}

// Navigation & Auth Event Listeners
document.querySelectorAll('[data-screen]').forEach((el) => {
  el.addEventListener('click', () => switchScreen(el.dataset.screen));
});

// Desktop Sidebar Collapse / Expand Toggle
try {
  if (localStorage.getItem('pwp_sidebar_collapsed') === '1') {
    document.body.classList.add('sidebar-collapsed');
  }
} catch {}
if ($('btnToggleSidebar')) {
  $('btnToggleSidebar').addEventListener('click', () => {
    const collapsed = document.body.classList.toggle('sidebar-collapsed');
    try { localStorage.setItem('pwp_sidebar_collapsed', collapsed ? '1' : '0'); } catch {}
    $('btnToggleSidebar').title = collapsed ? 'Expand sidebar' : 'Collapse sidebar';
  });
}

$('btnQuickCashout').addEventListener('click', () => switchScreen('wallet'));
if ($('btnTopAvatar')) $('btnTopAvatar').addEventListener('click', () => switchScreen('profile'));

function setAuthMode(signup) {
  state.isSignup = Boolean(signup);
  $('tabAuthSignup').classList.toggle('active', state.isSignup);
  $('tabAuthLogin').classList.toggle('active', !state.isSignup);
  $('authNameWrap').classList.toggle('hidden', !state.isSignup);
  if ($('authRefWrap')) $('authRefWrap').classList.toggle('hidden', !state.isSignup);
  if ($('btnForgotPass')) $('btnForgotPass').classList.toggle('hidden', state.isSignup);
  $('btnAuthSubmit').textContent = state.isSignup ? 'Start Earning Now' : 'Sign In';
}

function applyReferralCodeUI(code) {
  const clean = String(code || '').trim().toUpperCase();
  if (!clean) return;
  state.referralCode = clean;
  const link = `${window.location.origin}/?ref=${encodeURIComponent(clean)}`;
  if ($('refLinkInput')) $('refLinkInput').value = link;
  if ($('refCodeInline')) $('refCodeInline').textContent = clean;
  if ($('profRefCodeInput')) $('profRefCodeInput').value = clean;
}

function syncReferredByUI(profile) {
  const hasRef = Boolean(profile && profile.referredBy);
  if ($('applyRefCodeCard')) $('applyRefCodeCard').style.display = hasRef ? 'none' : 'flex';
  if ($('referredByBanner')) {
    $('referredByBanner').classList.toggle('hidden', !hasRef);
    if (hasRef) {
      if ($('referredByNameTxt')) $('referredByNameTxt').textContent = profile.referredByName || 'PlayWallPoint Member';
      if ($('referredByCodeTxt')) $('referredByCodeTxt').textContent = profile.referredByCode || 'Linked';
    }
  }
}

async function syncReferralAccount(user, manualCode = '', attempt = 1) {
  if (!user) return null;
  if (state.profile?.referralCode) {
    applyReferralCodeUI(state.profile.referralCode);
  }
  const refCode = manualCode
    ? String(manualCode).trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 32)
    : readStoredRefCode();

  try {
    const token = await user.getIdToken();
    const res = await fetch('/api/referral', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        refCode,
        manualApply: Boolean(manualCode),
        name: user.displayName || state.profile?.name || '',
        email: user.email || state.profile?.email || '',
      }),
    });
    const data = await res.json();
    if (res.ok && data.ok) {
      if (data.referralCode) applyReferralCodeUI(data.referralCode);
      if (data.referredBy) {
        clearStoredRefCode();
        syncReferredByUI({
          referredBy: data.referredBy,
          referredByCode: data.referredByCode,
          referredByName: data.referredByName,
        });
      }
      if (data.linkedNow) {
        showToast(data.refMessage || 'Referral code applied successfully!', 'success');
      } else if (manualCode && data.refStatus !== 'linked') {
        showToast(data.refMessage || 'Could not apply referral code', 'error');
      }
      return data;
    }
    if (manualCode) {
      showToast(data.error || 'Could not apply referral code', 'error');
    }
  } catch (err) {
    console.warn('[Referral sync warn]:', err && err.message);
    if (!manualCode && attempt < 3) {
      setTimeout(() => syncReferralAccount(user, '', attempt + 1), 2000 * attempt);
    } else if (manualCode) {
      showToast('Network error applying referral code. Please try again.', 'error');
    }
  }
  return null;
}

function renderReferralsUI() {
  const refs = state.referralsList || [];
  const earns = state.referralEarnings || [];
  const qualifiedCount = refs.filter((r) => r.status === 'qualified' || Number(r.withdrawalsCount || 0) > 0).length;
  const pendingCount = Math.max(0, refs.length - qualifiedCount);
  const totalEarned = earns.reduce((sum, e) => sum + Number(e.bonusGems || 0), 0) || Number(state.profile?.referralEarnedGems || 0);

  if ($('refKpiTotal')) $('refKpiTotal').textContent = String(refs.length);
  if ($('refKpiQualified')) $('refKpiQualified').textContent = String(qualifiedCount);
  if ($('refKpiPending')) $('refKpiPending').textContent = String(pendingCount);
  if ($('refKpiEarnings')) $('refKpiEarnings').textContent = `${fmtGems(totalEarned)} Gems`;
  if ($('refListCountBadge')) $('refListCountBadge').textContent = `${refs.length} ${refs.length === 1 ? 'entry' : 'entries'}`;
  if ($('refEarnCountBadge')) $('refEarnCountBadge').textContent = `${earns.length} ${earns.length === 1 ? 'bonus' : 'bonuses'}`;

  // Paginate Recent Referrals (10 per page: Prev 10 / Next 10)
  const totalRefPages = Math.max(1, Math.ceil(refs.length / REF_PAGE_SIZE));
  if (state.refListPage > totalRefPages) state.refListPage = totalRefPages;
  if (state.refListPage < 1) state.refListPage = 1;
  const rStart = (state.refListPage - 1) * REF_PAGE_SIZE;
  const rSlice = refs.slice(rStart, rStart + REF_PAGE_SIZE);

  const refBody = $('refListBody');
  if (refBody) {
    if (!rSlice.length) {
      refBody.innerHTML = '<tr><td colspan="5" style="text-align:center;color:var(--text-muted);padding:26px;">No referrals yet — share your invite link to start earning 10% forever!</td></tr>';
    } else {
      refBody.innerHTML = rSlice
        .map((r) => {
          const isQual = r.status === 'qualified' || Number(r.withdrawalsCount || 0) > 0;
          return `<tr>
            <td>
              <div style="font-weight:700;">${escapeHtml(r.name || 'Player')}</div>
              <div style="font-size:0.74rem;color:var(--text-muted);">${escapeHtml(r.emailMasked || '')}</div>
            </td>
            <td><span class="badge ${isQual ? 'badge-emerald' : 'badge-amber'}">${isQual ? 'Qualified (10% Active)' : 'Pending 1st Cashout'}</span></td>
            <td class="mono">${Number(r.withdrawalsCount || 0)}</td>
            <td class="mono" style="font-weight:800;color:var(--emerald);">+${fmtGems(r.earnedGems || 0)} Gems</td>
            <td style="font-size:0.78rem;color:var(--text-muted);">${fmtDate(r.joinedAt)}</td>
          </tr>`;
        })
        .join('');
    }
  }
  if ($('refListPageInfo')) {
    $('refListPageInfo').textContent = refs.length
      ? `Showing ${rStart + 1}–${Math.min(rStart + REF_PAGE_SIZE, refs.length)} of ${refs.length} (Page ${state.refListPage} / ${totalRefPages})`
      : 'Showing 0 of 0';
  }
  if ($('btnRefListPrev')) $('btnRefListPrev').disabled = state.refListPage <= 1;
  if ($('btnRefListNext')) $('btnRefListNext').disabled = state.refListPage >= totalRefPages;

  // Paginate Referral Earnings History (10 per page: Prev 10 / Next 10)
  const totalEarnPages = Math.max(1, Math.ceil(earns.length / REF_PAGE_SIZE));
  if (state.refEarnPage > totalEarnPages) state.refEarnPage = totalEarnPages;
  if (state.refEarnPage < 1) state.refEarnPage = 1;
  const eStart = (state.refEarnPage - 1) * REF_PAGE_SIZE;
  const eSlice = earns.slice(eStart, eStart + REF_PAGE_SIZE);

  const earnBody = $('refEarnBody');
  if (earnBody) {
    if (!eSlice.length) {
      earnBody.innerHTML = '<tr><td colspan="5" style="text-align:center;color:var(--text-muted);padding:26px;">No referral bonuses yet — bonuses credit automatically when your referrals complete approved withdrawals.</td></tr>';
    } else {
      earnBody.innerHTML = eSlice
        .map(
          (e) => `<tr>
            <td style="font-size:0.78rem;color:var(--text-muted);">${fmtDate(e.createdAt)}</td>
            <td style="font-weight:700;">${escapeHtml(e.referredName || 'Player')}</td>
            <td class="mono">${fmtGems(e.withdrawalGems || 0)} Gems</td>
            <td><span class="badge badge-indigo">${Number(e.ratePercent || 10)}%</span></td>
            <td class="mono" style="font-weight:800;color:var(--emerald);">+${fmtGems(e.bonusGems || 0)} Gems</td>
          </tr>`
        )
        .join('');
    }
  }
  if ($('refEarnPageInfo')) {
    $('refEarnPageInfo').textContent = earns.length
      ? `Showing ${eStart + 1}–${Math.min(eStart + REF_PAGE_SIZE, earns.length)} of ${earns.length} (Page ${state.refEarnPage} / ${totalEarnPages})`
      : 'Showing 0 of 0';
  }
  if ($('btnRefEarnPrev')) $('btnRefEarnPrev').disabled = state.refEarnPage <= 1;
  if ($('btnRefEarnNext')) $('btnRefEarnNext').disabled = state.refEarnPage >= totalEarnPages;
}

$('tabAuthLogin').addEventListener('click', () => setAuthMode(false));
$('tabAuthSignup').addEventListener('click', () => setAuthMode(true));

if ($('btnNavSignIn')) {
  $('btnNavSignIn').addEventListener('click', () => {
    setAuthMode(false);
    $('hero-auth-card').scrollIntoView({ behavior: 'smooth', block: 'center' });
    $('authEmail').focus();
  });
}

if ($('btnNavStart')) {
  $('btnNavStart').addEventListener('click', () => {
    setAuthMode(true);
    $('hero-auth-card').scrollIntoView({ behavior: 'smooth', block: 'center' });
    $('authName').focus();
  });
}

if ($('btnBottomCta')) {
  $('btnBottomCta').addEventListener('click', () => {
    setAuthMode(true);
    $('hero-auth-card').scrollIntoView({ behavior: 'smooth', block: 'center' });
    $('authName').focus();
  });
}

if ($('btnCalcStart')) {
  $('btnCalcStart').addEventListener('click', () => {
    setAuthMode(true);
    $('hero-auth-card').scrollIntoView({ behavior: 'smooth', block: 'center' });
    $('authName').focus();
  });
}

// Password show/hide toggle
if ($('btnTogglePass') && $('authPass')) {
  $('btnTogglePass').addEventListener('click', () => {
    const inp = $('authPass');
    const isPass = inp.type === 'password';
    inp.type = isPass ? 'text' : 'password';
    $('btnTogglePass').innerHTML = isPass
      ? '<i data-lucide="eye-off" style="width:17px;height:17px;"></i>'
      : '<i data-lucide="eye" style="width:17px;height:17px;"></i>';
    refreshIcons();
  });
}

// Interactive Gems Estimator Slider
if ($('calcGamesRange')) {
  const updateCalc = () => {
    const wk = Number($('calcGamesRange').value || 4);
    const monthly = wk * 4 * 300;
    if ($('calcGamesLabel')) $('calcGamesLabel').textContent = `${wk} ${wk === 1 ? 'Game' : 'Games'} / Week`;
    if ($('calcMonthlyGems')) $('calcMonthlyGems').textContent = `${monthly.toLocaleString()} Gems`;
  };
  $('calcGamesRange').addEventListener('input', updateCalc);
  updateCalc();
}

// Smooth scroll reveal for flagship polish
if ('IntersectionObserver' in window) {
  const io = new IntersectionObserver(
    (entries) => {
      entries.forEach((en) => {
        if (en.isIntersecting) {
          en.target.classList.add('in-view');
          io.unobserve(en.target);
        }
      });
    },
    { threshold: 0.12 }
  );
  document.querySelectorAll('.reveal').forEach((el) => io.observe(el));
} else {
  document.querySelectorAll('.reveal').forEach((el) => el.classList.add('in-view'));
}

$('btnGoogleSignIn').addEventListener('click', async () => {
  const typedRef = ($('authRefCode')?.value || '').trim();
  if (typedRef) saveStoredRefCode(typedRef);
  try {
    await signInWithPopup(auth, new GoogleAuthProvider());
  } catch (err) {
    showToast(err.message || 'Google Sign-In failed', 'error');
  }
});

$('authForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const email = $('authEmail').value.trim();
  const pass = $('authPass').value;
  const name = $('authName').value.trim();
  const typedRef = ($('authRefCode')?.value || '').trim();
  if (typedRef) saveStoredRefCode(typedRef);
  const btn = $('btnAuthSubmit');
  btn.disabled = true;
  try {
    if (state.isSignup) {
      const cred = await createUserWithEmailAndPassword(auth, email, pass);
      if (name) await updateProfile(cred.user, { displayName: name });
      showToast('Account created! Welcome to PlayWallPoint.', 'success');
    } else {
      await signInWithEmailAndPassword(auth, email, pass);
    }
  } catch (err) {
    showToast(err.message || 'Authentication failed', 'error');
  } finally {
    btn.disabled = false;
  }
});

[$('btnSidebarSignOut'), $('btnProfSignOut')].forEach((b) => {
  b.addEventListener('click', () => {
    try {
      localStorage.removeItem('pwp_logged_in');
      localStorage.removeItem('pwp_cached_gems');
      localStorage.removeItem('pwp_last_screen');
    } catch {}
    document.documentElement.removeAttribute('data-auth-boot');
    signOut(auth);
  });
});

[$('btnRefreshOffers'), $('btnRefreshWall')].forEach((b) => {
  if (b) b.addEventListener('click', () => {
    fetchOffers();
    showToast('Refreshing live offers...');
  });
});

// Listen to public settings even before login so Landing Support button works immediately
onValue(ref(db, 'settings/platform'), (snap) => {
  const p = snap.val();
  if (p && typeof p === 'object') {
    state.platformCfg = { ...state.platformCfg, ...p };
    syncSupportLinks();
  }
});

document.querySelectorAll('.js-tg-support').forEach((el) => {
  el.addEventListener('click', (e) => {
    const url = normalizeTelegramUrl(state.platformCfg.supportTelegram);
    if (!url) {
      e.preventDefault();
      showToast('Support Telegram is not configured by admin yet.', 'error');
    }
  });
});

function handleWallCardClick(cat) {
  if (state.offers && state.offers.length > 0) {
    state.selectedCat = cat || 'all';
    $('categoryPills').querySelectorAll('.pill-btn').forEach((x) => {
      x.classList.toggle('active', x.dataset.cat === state.selectedCat);
    });
    renderOffers();
    $('liveOffersWrap')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    return;
  }
  openWallView();
}

if ($('cardGaintWallMain')) $('cardGaintWallMain').addEventListener('click', () => handleWallCardClick('all'));
if ($('cardGaintWallGames')) $('cardGaintWallGames').addEventListener('click', () => handleWallCardClick('game'));
if ($('cardGaintWallSurveys')) $('cardGaintWallSurveys').addEventListener('click', () => handleWallCardClick('survey'));
if ($('btnBackToEarnGrid')) $('btnBackToEarnGrid').addEventListener('click', closeWallView);
if ($('btnReloadWallFrame')) {
  $('btnReloadWallFrame').addEventListener('click', () => {
    const f = $('gaintwallIframe');
    if (f && state.iframeUrl) {
      f.src = `${state.iframeUrl}${state.iframeUrl.includes('?') ? '&' : '?'}_r=${Date.now()}`;
      showToast('Refreshing live offers...', 'info');
    }
  });
}

$('offerSearch').addEventListener('input', renderOffers);
$('offerSort').addEventListener('change', renderOffers);
$('categoryPills').querySelectorAll('.pill-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    $('categoryPills').querySelectorAll('.pill-btn').forEach((x) => x.classList.remove('active'));
    btn.classList.add('active');
    state.selectedCat = btn.dataset.cat;
    renderOffers();
  });
});

$('btnCloseOfferModal').addEventListener('click', () => $('offerModal').classList.add('hidden'));
$('offerModal').addEventListener('click', (e) => {
  if (e.target === $('offerModal')) $('offerModal').classList.add('hidden');
});

// Privacy Policy, Terms & Anti-Fraud Modal
function openPolicyModal(e) {
  if (e) e.preventDefault();
  if ($('policyModal')) {
    $('policyModal').classList.remove('hidden');
    refreshIcons();
  }
}
function closePolicyModal() {
  if ($('policyModal')) $('policyModal').classList.add('hidden');
}
document.querySelectorAll('.js-open-policy').forEach((el) => {
  el.addEventListener('click', openPolicyModal);
});
if ($('btnClosePolicyModal')) $('btnClosePolicyModal').addEventListener('click', closePolicyModal);
if ($('btnAcceptPolicyModal')) $('btnAcceptPolicyModal').addEventListener('click', closePolicyModal);
if ($('policyModal')) {
  $('policyModal').addEventListener('click', (e) => {
    if (e.target === $('policyModal')) closePolicyModal();
  });
}

document.querySelectorAll('.method-card').forEach((btn) => {
  btn.addEventListener('click', () => {
    state.wdMethod = btn.dataset.method;
    updateWithdrawMethodUI();
  });
});

document.querySelectorAll('.wd-chip').forEach((btn) => {
  btn.addEventListener('click', () => {
    $('wdGems').value = btn.dataset.val;
    updateWithdrawPreview();
  });
});

$('btnWdMax').addEventListener('click', () => {
  const max = Number(state.profile?.gems || 0);
  $('wdGems').value = max > 0 ? max : '';
  updateWithdrawPreview();
});

$('wdGems').addEventListener('input', updateWithdrawPreview);

$('withdrawForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!state.user) return;
  const minReq = Math.max(1500, Number(state.wdMethod === 'binance' ? (state.payoutCfg.minBinanceGems || 1500) : (state.payoutCfg.minWithdrawGems || 1500)));
  const gemsAmt = Number($('wdGems').value || 0);
  if (gemsAmt < minReq) {
    showToast(`Minimum payout is ${minReq.toLocaleString()} Gems`, 'error');
    return;
  }

  const btn = $('btnSubmitWithdraw');
  btn.disabled = true;
  try {
    const token = await state.user.getIdToken();
    const res = await fetch('/api/withdraw', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        method: state.wdMethod,
        account: $('wdAccount').value.trim(),
        gems: gemsAmt,
        network: $('wdNetwork').value,
      }),
    });
    const data = await res.json();
    if (!res.ok || !data.ok) {
      showToast(data.error || 'Withdrawal failed', 'error');
      return;
    }
    showToast('Withdrawal request submitted! Admin will review & process shortly.', 'success');
    $('wdGems').value = '';
    updateWithdrawPreview();
  } catch {
    showToast('Network error submitting withdrawal', 'error');
  } finally {
    btn.disabled = false;
  }
});

$('activityFilterPills').querySelectorAll('.pill-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    $('activityFilterPills').querySelectorAll('.pill-btn').forEach((x) => x.classList.remove('active'));
    btn.classList.add('active');
    state.actFilter = btn.dataset.type;
    renderHistoryAndWithdrawals();
  });
});

$('btnCopyUid').addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText($('profUid').value);
    showToast('Tracking UID copied!', 'success');
  } catch {
    showToast('Unable to copy UID', 'error');
  }
});

// Instant cached Gems & active tab restore before Firebase Auth resolves
try {
  if (localStorage.getItem('pwp_logged_in') === '1') {
    const cg = localStorage.getItem('pwp_cached_gems');
    if (cg && $('topGems')) $('topGems').textContent = cg;
    const lastScr = localStorage.getItem('pwp_last_screen');
    if (lastScr && ['earn', 'wallet', 'referrals', 'activity', 'profile'].includes(lastScr)) {
      switchScreen(lastScr);
    } else {
      switchScreen('earn');
    }
  }
} catch {}

// Forgot Password on Login form
if ($('btnForgotPass')) {
  $('btnForgotPass').addEventListener('click', async () => {
    const email = ($('authEmail')?.value || '').trim();
    if (!email) {
      showToast('Enter your email address above first, then click Forgot Password', 'error');
      $('authEmail')?.focus();
      return;
    }
    try {
      await sendPasswordResetEmail(auth, email);
      showToast(`Password reset email sent to ${email}! Check your inbox/spam.`, 'success');
    } catch (err) {
      showToast(err.message || 'Could not send reset email', 'error');
    }
  });
}

// Profile: Save Full Name
if ($('profInfoForm')) {
  $('profInfoForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!state.user) return;
    const name = ($('profNameInput')?.value || '').trim().slice(0, 80);
    if (!name) return showToast('Enter your full name', 'error');
    const btn = $('btnSaveProfName');
    btn.disabled = true;
    try {
      await updateProfile(state.user, { displayName: name });
      await update(ref(db, `users/${state.user.uid}`), { name });
      showToast('Profile name updated!', 'success');
    } catch (err) {
      showToast(err.message || 'Failed to update name', 'error');
    } finally {
      btn.disabled = false;
    }
  });
}

// Profile: Telegram Contact Details
function openTgEditForm() {
  if ($('profTgForm')) $('profTgForm').classList.remove('hidden');
  if ($('profTgInput')) $('profTgInput').focus();
}
if ($('btnToggleTgForm')) $('btnToggleTgForm').addEventListener('click', openTgEditForm);
if ($('btnEditTgInline')) $('btnEditTgInline').addEventListener('click', openTgEditForm);
if ($('btnCancelTgForm')) {
  $('btnCancelTgForm').addEventListener('click', () => $('profTgForm')?.classList.add('hidden'));
}
if ($('profTgForm')) {
  $('profTgForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!state.user) return;
    let tg = ($('profTgInput')?.value || '').trim();
    if (tg) {
      tg = tg.replace(/^https?:\/\/(www\.)?t\.me\//i, '').replace(/^@+/, '').trim();
      if (tg) tg = `@${tg}`;
    }
    try {
      await update(ref(db, `users/${state.user.uid}`), { telegram: tg });
      $('profTgForm').classList.add('hidden');
      showToast(tg ? `Telegram ${tg} saved!` : 'Telegram removed', 'success');
    } catch (err) {
      showToast(err.message || 'Failed to save Telegram', 'error');
    }
  });
}
if ($('btnDeleteTgInline')) {
  $('btnDeleteTgInline').addEventListener('click', async () => {
    if (!state.user || !(state.profile?.telegram || '').trim()) return;
    if (!confirm('Remove your linked Telegram username?')) return;
    try {
      await update(ref(db, `users/${state.user.uid}`), { telegram: '' });
      showToast('Telegram removed', 'info');
    } catch (err) {
      showToast(err.message || 'Failed to remove Telegram', 'error');
    }
  });
}

// Profile: Change Password + Show/Hide Eye + Forgot Password Email
document.querySelectorAll('.js-pass-eye').forEach((btn) => {
  btn.addEventListener('click', () => {
    const inp = $(btn.dataset.target);
    if (!inp) return;
    const isPass = inp.type === 'password';
    inp.type = isPass ? 'text' : 'password';
    btn.innerHTML = isPass
      ? '<i data-lucide="eye-off" style="width:16px;height:16px;"></i>'
      : '<i data-lucide="eye" style="width:16px;height:16px;"></i>';
    refreshIcons();
  });
});

if ($('changePassForm')) {
  $('changePassForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!state.user) return;
    const curPass = $('curPassInput').value;
    const newPass = $('newPassInput').value;
    if (newPass.length < 6) return showToast('New password must be at least 6 characters', 'error');
    const hasPassProvider = (state.user.providerData || []).some((p) => p.providerId === 'password');
    if (!hasPassProvider) {
      return showToast('You signed in with Google. Click "Send Password Reset Email" below to set a password.', 'info');
    }
    const btn = $('btnUpdatePass');
    btn.disabled = true;
    try {
      const cred = EmailAuthProvider.credential(state.user.email, curPass);
      await reauthenticateWithCredential(state.user, cred);
      await updatePassword(state.user, newPass);
      $('curPassInput').value = '';
      $('newPassInput').value = '';
      showToast('Password updated successfully!', 'success');
    } catch (err) {
      const msg = (err.code === 'auth/wrong-password' || err.code === 'auth/invalid-credential')
        ? 'Current password is incorrect'
        : err.message || 'Failed to update password';
      showToast(msg, 'error');
    } finally {
      btn.disabled = false;
    }
  });
}

if ($('btnProfResetPass')) {
  $('btnProfResetPass').addEventListener('click', async () => {
    const email = state.user?.email;
    if (!email) return showToast('No email linked to this account', 'error');
    try {
      await sendPasswordResetEmail(auth, email);
      showToast(`Password reset email sent to ${email}! Check inbox & spam.`, 'success');
    } catch (err) {
      showToast(err.message || 'Could not send reset email', 'error');
    }
  });
}

// Referrals: Copy Link, Copy Code, Navigation & 10-per-page Pagination
if ($('btnCopyRefLink')) {
  $('btnCopyRefLink').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText($('refLinkInput').value);
      showToast('Referral link copied! Share & earn 10% forever.', 'success');
    } catch {
      showToast('Unable to copy link', 'error');
    }
  });
}
if ($('btnCopyProfRef')) {
  $('btnCopyProfRef').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText($('profRefCodeInput').value);
      showToast('Referral code copied!', 'success');
    } catch {
      showToast('Unable to copy code', 'error');
    }
  });
}
if ($('btnGoReferralsFromProf')) {
  $('btnGoReferralsFromProf').addEventListener('click', () => switchScreen('referrals'));
}
if ($('manualApplyRefForm')) {
  $('manualApplyRefForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!state.user) return;
    const code = ($('manualRefCodeInput')?.value || '').trim();
    if (!code) return showToast('Enter a referral code first', 'error');
    const btn = $('btnManualApplyRef');
    if (btn) btn.disabled = true;
    try {
      const out = await syncReferralAccount(state.user, code);
      if (out && out.linkedNow && $('manualRefCodeInput')) {
        $('manualRefCodeInput').value = '';
      }
    } finally {
      if (btn) btn.disabled = false;
    }
  });
}
if ($('btnRefListPrev')) {
  $('btnRefListPrev').addEventListener('click', () => {
    if (state.refListPage > 1) {
      state.refListPage -= 1;
      renderReferralsUI();
    }
  });
}
if ($('btnRefListNext')) {
  $('btnRefListNext').addEventListener('click', () => {
    state.refListPage += 1;
    renderReferralsUI();
  });
}
if ($('btnRefEarnPrev')) {
  $('btnRefEarnPrev').addEventListener('click', () => {
    if (state.refEarnPage > 1) {
      state.refEarnPage -= 1;
      renderReferralsUI();
    }
  });
}
if ($('btnRefEarnNext')) {
  $('btnRefEarnNext').addEventListener('click', () => {
    state.refEarnPage += 1;
    renderReferralsUI();
  });
}

onAuthStateChanged(auth, async (user) => {
  state.user = user;
  if (!user) {
    clearSubscriptions();
    try {
      localStorage.removeItem('pwp_logged_in');
      localStorage.removeItem('pwp_cached_gems');
    } catch {}
    document.documentElement.removeAttribute('data-auth-boot');
    $('authView').classList.remove('hidden');
    $('appShell').classList.add('hidden');
    refreshIcons();
    return;
  }

  try { localStorage.setItem('pwp_logged_in', '1'); } catch {}
  document.documentElement.setAttribute('data-auth-boot', 'in');
  $('authView').classList.add('hidden');
  $('appShell').classList.remove('hidden');
  const savedScr = (() => { try { return localStorage.getItem('pwp_last_screen'); } catch { return null; } })();
  if (savedScr && ['earn', 'wallet', 'referrals', 'activity', 'profile'].includes(savedScr)) {
    switchScreen(savedScr);
  } else {
    switchScreen('earn');
  }
  refreshIcons();

  attachListeners(user);
  fetchOffers();
  ensureUserProfile(user)
    .catch((err) => {
      console.warn('[Profile init warn]:', err && err.message);
    })
    .finally(() => {
      syncReferralAccount(user);
    });
});

document.addEventListener('DOMContentLoaded', refreshIcons);
