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
  offersMeta: { total: 0, offset: 0, limit: 100, hasMore: false, country: '' },
  offersLoading: false,
  selectedCat: 'all',
  selectedDevice: 'all',
  activeModalOffer: null,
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

function fmtGemsDisplay(n) {
  const num = Number(n) || 0;
  return num.toLocaleString('en-US', {
    minimumFractionDigits: Number.isInteger(num) ? 0 : 2,
    maximumFractionDigits: 2,
  });
}

function fmtGemsCompact(n) {
  const num = Number(n) || 0;
  if (num >= 100000) return `${(num / 1000).toFixed(1)}K`;
  if (num >= 10000) return `${(num / 1000).toFixed(2).replace(/\.00$/, '')}K`;
  return fmtGemsDisplay(num);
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
    progress: 'Progress',
    wallet: 'Cashout',
    referrals: 'Referrals',
    activity: 'Activity',
    profile: 'Profile',
  };
  if ($('pageTitle')) $('pageTitle').textContent = titles[name] || 'PlayWallPoint';

  ['earn', 'progress', 'wallet', 'referrals', 'activity', 'profile'].forEach((s) => {
    const el = $(`scr-${s}`);
    if (el) el.classList.toggle('hidden', s !== name);
  });

  document.querySelectorAll('[data-screen]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.screen === name);
  });
  if (name === 'progress') {
    renderProgressScreen();
  }
  refreshIcons();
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
  if ($('trAvailGems')) $('trAvailGems').textContent = `${fmtGems(gems)} Gems`;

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

function formatDeviceBadge(dev) {
  const d = String(dev || '').toLowerCase();
  if (d === 'android') return { label: 'Android', icon: 'smartphone' };
  if (d === 'ios') return { label: 'iOS', icon: 'apple' };
  if (d === 'desktop' || d === 'windows' || d === 'web') return { label: 'Desktop', icon: 'monitor' };
  return { label: 'All Devices', icon: 'globe' };
}

function formatCategoryBadge(cat) {
  const c = String(cat || 'offer').toLowerCase();
  if (c === 'game') return { label: 'Game', cls: 'cat-game' };
  if (c === 'app') return { label: 'App', cls: 'cat-app' };
  if (c === 'survey') return { label: 'Survey', cls: 'cat-survey' };
  return { label: 'Web Offer', cls: '' };
}

function matchesCategory(o, cat) {
  if (!cat || cat === 'all') return true;
  if (cat === 'multi') return Boolean(o.isMultiStep || (Array.isArray(o.steps) && o.steps.length > 1));
  if (o.primaryCategory === cat) return true;
  const joined = `${(o.categories || []).join(' ')}`.toLowerCase();
  return joined.includes(cat);
}

function matchesDevice(o, dev) {
  if (!dev || dev === 'all') return true;
  const list = Array.isArray(o.devices) ? o.devices.map((x) => String(x).toLowerCase()) : ['all'];
  if (list.includes('all')) return true;
  return list.includes(dev);
}

function getStartedStorageKey() {
  return state.user?.uid ? `pwp_started_offers_${state.user.uid}` : 'pwp_started_offers_guest';
}

function loadStartedOffersMap() {
  try {
    const raw = JSON.parse(localStorage.getItem(getStartedStorageKey()) || '{}');
    return raw && typeof raw === 'object' ? raw : {};
  } catch {
    return {};
  }
}

function saveStartedOffersMap(map) {
  try {
    const entries = Object.entries(map || {}).slice(-60);
    localStorage.setItem(getStartedStorageKey(), JSON.stringify(Object.fromEntries(entries)));
  } catch {}
}

function markOfferStarted(offer) {
  if (!offer || !offer.id) return;
  const map = loadStartedOffersMap();
  map[String(offer.id)] = {
    id: String(offer.id),
    name: String(offer.name || 'Offer'),
    description: String(offer.description || ''),
    icon: String(offer.icon || ''),
    url: String(offer.url || ''),
    gems: Number(offer.gems || 0),
    primaryCategory: offer.primaryCategory || 'offer',
    categories: Array.isArray(offer.categories) ? offer.categories : ['offer'],
    devices: Array.isArray(offer.devices) ? offer.devices : ['all'],
    steps: Array.isArray(offer.steps) ? offer.steps : [],
    stepCount: Number(offer.stepCount || (Array.isArray(offer.steps) ? offer.steps.length : 0)),
    isMultiStep: Boolean(offer.isMultiStep),
    startedAt: map[String(offer.id)]?.startedAt || Date.now(),
    lastOpenedAt: Date.now(),
  };
  saveStartedOffersMap(map);
  renderOffers();
  if (state.activeModalOffer && String(state.activeModalOffer.id) === String(offer.id)) {
    openOfferModal(offer);
  }
}

function normalizeMatchStr(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function extractOfferHistoryBase(h) {
  const rawName = String(h?.offerName || '').trim();
  const ev = String(h?.eventName || '').trim();
  let base = rawName;
  let stepLabel = ev;
  if (rawName.includes(' - ')) {
    const idx = rawName.lastIndexOf(' - ');
    const left = rawName.slice(0, idx).trim();
    const right = rawName.slice(idx + 3).trim();
    if (left) base = left;
    if (!stepLabel && right) stepLabel = right;
  }
  return { base, stepLabel: stepLabel || rawName };
}

function computeOfferProgress(offer) {
  const offerId = String(offer?.id || '').trim();
  const offerNameNorm = normalizeMatchStr(offer?.name || '');
  const startedMap = loadStartedOffersMap();
  const startedRec = offerId ? startedMap[offerId] : null;

  const credits = (state.history || []).filter((h) => {
    if (!h || h.type !== 'offer_credit') return false;
    if (String(h.status || '').toLowerCase() === 'rejected') return false;
    if (offerId && h.offerId && String(h.offerId) === offerId) return true;
    const { base } = extractOfferHistoryBase(h);
    const baseNorm = normalizeMatchStr(base);
    if (offerNameNorm && baseNorm && (baseNorm === offerNameNorm || offerNameNorm.includes(baseNorm) || baseNorm.includes(offerNameNorm))) {
      return true;
    }
    return false;
  });

  const earnedGems = Math.round(credits.reduce((s, c) => s + Math.max(0, Number(c.gems || 0)), 0) * 100) / 100;
  const rawSteps = Array.isArray(offer?.steps) && offer.steps.length
    ? offer.steps
    : Array.isArray(offer?.events)
    ? offer.events
    : [];

  const stepMatches = new Map();
  const usedCredits = new Set();

  rawSteps.forEach((st, idx) => {
    const stTitle = typeof st === 'string'
      ? st.trim()
      : String(st?.title || st?.name || st?.event_name || st?.description || '').trim();
    const stNorm = normalizeMatchStr(stTitle);
    const stNums = stTitle.match(/\d+/g) || [];
    if (!stNorm) return;

    const matchIdx = credits.findIndex((c, ci) => {
      if (usedCredits.has(ci)) return false;
      const { stepLabel } = extractOfferHistoryBase(c);
      const evNorm = normalizeMatchStr(stepLabel);
      if (!evNorm) return false;
      if (evNorm === stNorm || evNorm.includes(stNorm) || stNorm.includes(evNorm)) return true;
      // Match numeric milestone like "Level 30" vs "Complete Level 30"
      if (stNums.length && /level|stage|day|tier|wager|deposit|gems|coins/i.test(stTitle)) {
        const evNums = stepLabel.match(/\d+/g) || [];
        if (evNums.length && stNums[0] === evNums[0] && (
          (/level/i.test(stTitle) && /level/i.test(stepLabel)) ||
          (/stage/i.test(stTitle) && /stage/i.test(stepLabel)) ||
          (/wager/i.test(stTitle) && /wager/i.test(stepLabel)) ||
          (/deposit/i.test(stTitle) && /deposit/i.test(stepLabel))
        )) {
          return true;
        }
      }
      return false;
    });

    if (matchIdx !== -1) {
      usedCredits.add(matchIdx);
      stepMatches.set(idx, {
        unlocked: true,
        gems: Number(credits[matchIdx].gems || 0),
        createdAt: credits[matchIdx].createdAt || 0,
        label: extractOfferHistoryBase(credits[matchIdx]).stepLabel,
      });
    }
  });

  const extraUnlocked = credits
    .filter((_, ci) => !usedCredits.has(ci))
    .map((c) => ({
      title: extractOfferHistoryBase(c).stepLabel || 'Milestone Completed',
      gems: Number(c.gems || 0),
      createdAt: c.createdAt || 0,
    }));

  const totalSteps = Math.max(rawSteps.length, credits.length, 1);
  const unlockedCount = stepMatches.size + extraUnlocked.length;
  const pct = totalSteps > 0 ? Math.min(100, Math.round((unlockedCount / totalSteps) * 100)) : 0;

  return {
    isStarted: Boolean(startedRec || credits.length > 0),
    startedAt: startedRec?.startedAt || (credits[credits.length - 1]?.createdAt || 0),
    totalSteps,
    unlockedCount,
    earnedGems,
    pct,
    stepMatches,
    extraUnlocked,
    credits,
  };
}

function getActiveProgressOffers() {
  const map = new Map();
  const startedMap = loadStartedOffersMap();

  // 1. Live offers that are started or have credits
  (state.offers || []).forEach((o) => {
    const prog = computeOfferProgress(o);
    if (prog.isStarted) {
      map.set(String(o.id), { offer: o, prog });
    }
  });

  // 2. Locally started offers not currently on loaded page
  Object.values(startedMap).forEach((s) => {
    if (!s || !s.id || map.has(String(s.id))) return;
    const prog = computeOfferProgress(s);
    map.set(String(s.id), { offer: s, prog });
  });

  // 3. History-only credited games (e.g., completed before API upgrade like Ball Sort)
  const histGroups = new Map();
  (state.history || []).forEach((h) => {
    if (!h || h.type !== 'offer_credit' || String(h.status || '').toLowerCase() === 'rejected') return;
    const { base } = extractOfferHistoryBase(h);
    const idKey = String(h.offerId || '').trim();
    const nameKey = normalizeMatchStr(base);
    // Check if already represented in map
    for (const { offer } of map.values()) {
      if (idKey && String(offer.id) === idKey) return;
      const oNorm = normalizeMatchStr(offer.name);
      if (nameKey && oNorm && (oNorm === nameKey || oNorm.includes(nameKey) || nameKey.includes(oNorm))) return;
    }
    const gKey = idKey || nameKey;
    if (!gKey) return;
    if (!histGroups.has(gKey)) {
      const iconFromCache = h.offerIcon || state.iconCache[idKey.toLowerCase()] || state.iconCache[base.toLowerCase()] || '';
      histGroups.set(gKey, {
        id: idKey || `hist_${gKey.replace(/\s+/g, '_')}`,
        name: base || h.offerName || 'Active Game',
        description: 'Track your unlocked milestones and earned Gems for this offer.',
        icon: iconFromCache,
        url: '',
        gems: 0,
        primaryCategory: 'game',
        categories: ['game'],
        devices: ['all'],
        steps: [],
        stepCount: 0,
        isMultiStep: true,
        isHistoryOnly: true,
      });
    }
    const grp = histGroups.get(gKey);
    grp.gems = Math.round((grp.gems + Math.max(0, Number(h.gems || 0))) * 100) / 100;
    if (!grp.icon && h.offerIcon) grp.icon = h.offerIcon;
  });

  histGroups.forEach((synOffer) => {
    const prog = computeOfferProgress(synOffer);
    map.set(String(synOffer.id), { offer: synOffer, prog });
  });

  return Array.from(map.values()).sort((a, b) => {
    if (b.prog.unlockedCount !== a.prog.unlockedCount) return b.prog.unlockedCount - a.prog.unlockedCount;
    return (b.prog.startedAt || 0) - (a.prog.startedAt || 0);
  });
}

function formatRegionLabel(code) {
  const c = String(code || '').trim().toUpperCase();
  if (!c || c === 'GLOBAL' || c === 'ALL') return 'Global';
  if (c === 'BD') return '🇧🇩 Bangladesh';
  try {
    const dn = new Intl.DisplayNames(['en'], { type: 'region' });
    const name = dn.of(c);
    if (name) return name;
  } catch {}
  return c;
}

function updateCategoryCounts() {
  const all = state.offers || [];
  const cats = ['all', 'game', 'app', 'offer', 'multi', 'survey'];
  cats.forEach((cat) => {
    const el = document.querySelector(`[data-cnt="${cat}"]`);
    if (!el) return;
    const count = cat === 'all' ? all.length : all.filter((o) => matchesCategory(o, cat)).length;
    el.textContent = String(count);
  });
}

function renderProgressScreen() {
  const active = getActiveProgressOffers();
  const badge = $('sidebarProgBadge');
  if (badge) {
    badge.textContent = String(active.length);
    badge.classList.toggle('hidden', active.length === 0);
  }

  const totalUnlocked = active.reduce((sum, x) => sum + Number(x.prog.unlockedCount || 0), 0);
  const totalEarned = Math.round(active.reduce((sum, x) => sum + Number(x.prog.earnedGems || 0), 0) * 100) / 100;

  if ($('progKpiGames')) $('progKpiGames').textContent = String(active.length);
  if ($('progKpiUnlocked')) $('progKpiUnlocked').textContent = String(totalUnlocked);
  if ($('progKpiEarned')) $('progKpiEarned').textContent = `${fmtGemsDisplay(totalEarned)} Gems`;

  const grid = $('progressOffersGrid');
  if (!grid) return;

  if (!active.length) {
    grid.innerHTML = `
      <div class="pwp-empty-state" style="grid-column:1/-1;">
        <div class="pwp-empty-icon"><i data-lucide="gamepad-2" style="width:26px;height:26px;"></i></div>
        <h3 style="margin:0 0 6px;font-size:1rem;font-weight:800;">No Active Games Yet</h3>
        <p style="margin:0 0 14px;font-size:0.83rem;color:var(--text-secondary);">Start any game or offer from the Earn tab to track unlocked milestones and remaining steps here.</p>
        <button id="btnEmptyGoEarn" type="button" class="btn btn-green btn-sm">Browse Games &amp; Offers</button>
      </div>`;
    if ($('btnEmptyGoEarn')) {
      $('btnEmptyGoEarn').addEventListener('click', () => switchScreen('earn'));
    }
    refreshIcons();
    return;
  }

  grid.innerHTML = active
    .map(({ offer, prog }) => {
      const thumbHtml = offer.icon
        ? `<img src="${escapeHtml(offer.icon)}" alt="${escapeHtml(offer.name)}" loading="lazy" onerror="this.style.display='none'" />`
        : `<i data-lucide="gamepad-2" style="width:22px;height:22px;color:#4f46e5;"></i>`;
      const stepSummary = prog.unlockedCount > 0
        ? `${prog.unlockedCount} of ${prog.totalSteps} Unlocked (${prog.pct}%)`
        : `Started • ${prog.totalSteps} ${prog.totalSteps === 1 ? 'Step' : 'Steps'}`;
      const earnedTxt = prog.earnedGems > 0
        ? `+${fmtGemsDisplay(prog.earnedGems)} Gems Earned`
        : `Up to +${fmtGemsCompact(offer.gems)} Gems`;

      return `
      <article class="pwp-prog-card" data-prog-id="${escapeHtml(offer.id)}" role="button" tabindex="0">
        <div class="pwp-prog-card-top">
          <div class="pwp-prog-thumb">${thumbHtml}</div>
          <div class="pwp-prog-meta">
            <div class="pwp-prog-name" title="${escapeHtml(offer.name)}">${escapeHtml(offer.name)}</div>
            <div class="pwp-prog-sub mono">${earnedTxt}</div>
          </div>
        </div>
        <div class="pwp-prog-bar-bg">
          <div class="pwp-prog-bar-fill" style="width:${Math.max(prog.pct, prog.unlockedCount > 0 ? 12 : 4)}%;"></div>
        </div>
        <div class="pwp-prog-card-foot">
          <span>${stepSummary}</span>
          <span style="color:#4f46e5;">View Milestones →</span>
        </div>
      </article>`;
    })
    .join('');

  grid.querySelectorAll('.pwp-prog-card').forEach((card) => {
    const open = () => {
      const found = active.find((x) => String(x.offer.id) === card.dataset.progId);
      if (found) openOfferModal(found.offer);
    };
    card.addEventListener('click', open);
    card.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        open();
      }
    });
  });
  refreshIcons();
}

function renderFeaturedOffers() {
  const sec = $('featuredOffersSection');
  const track = $('featuredOffersTrack');
  if (!sec || !track) return;

  const list = (state.offers || [])
    .filter((o) => o && o.gems > 0)
    .slice()
    .sort((a, b) => {
      const aScore = (a.icon ? 100000 : 0) + (a.primaryCategory === 'game' ? 2000 : 0) + (a.isMultiStep ? 1500 : 0) + Math.min(a.gems || 0, 5000);
      const bScore = (b.icon ? 100000 : 0) + (b.primaryCategory === 'game' ? 2000 : 0) + (b.isMultiStep ? 1500 : 0) + Math.min(b.gems || 0, 5000);
      return bScore - aScore || (b.gems || 0) - (a.gems || 0);
    })
    .slice(0, 14);

  if (!list.length) {
    sec.classList.add('hidden');
    track.innerHTML = '';
    return;
  }

  sec.classList.remove('hidden');
  track.innerHTML = list
    .map((o, idx) => {
      const thumbHtml = o.icon
        ? `<img src="${escapeHtml(o.icon)}" alt="${escapeHtml(o.name)}" loading="lazy" draggable="false" onerror="this.style.display='none'" />`
        : `<i data-lucide="gamepad-2" style="width:32px;height:32px;color:#4f46e5;"></i>`;
      const stepTag = o.stepCount > 1
        ? `<span class="pwp-feat-multi">${o.stepCount} Steps</span>`
        : '';
      const hotTag = idx < 4 ? `<span class="pwp-feat-hot">HOT</span>` : '';

      return `
      <article class="pwp-feat-card" data-offer-id="${escapeHtml(o.id)}" role="button" tabindex="0">
        <div class="pwp-feat-media">
          ${hotTag}
          ${thumbHtml}
          ${stepTag}
        </div>
        <div class="pwp-feat-body">
          <div class="pwp-feat-name" title="${escapeHtml(o.name)}">${escapeHtml(o.name)}</div>
          <div class="pwp-feat-cta">+${fmtGemsCompact(o.gems)} Gems</div>
        </div>
      </article>`;
    })
    .join('');

  track.querySelectorAll('.pwp-feat-card').forEach((card) => {
    const open = () => {
      if (Date.now() - Number(track.dataset.draggedAt || 0) < 250) return;
      const found = state.offers.find((x) => x.id === card.dataset.offerId);
      if (found) openOfferModal(found);
    };
    card.addEventListener('click', open);
    card.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        open();
      }
    });
  });
}

function renderOffers() {
  const grid = $('offersGrid');
  const metaEl = $('offersCountMeta');
  const loadWrap = $('offersLoadMoreWrap');
  const loadText = $('offersLoadMoreText');
  if (!grid) return;

  updateCategoryCounts();
  renderProgressScreen();
  renderFeaturedOffers();

  const totalLoaded = state.offers.length;
  const totalServer = Number(state.offersMeta?.total || totalLoaded);
  const country = state.offersMeta?.country || '';
  const regionLabel = formatRegionLabel(country);
  const plusCount = totalServer > 0 ? `${totalServer}+` : '0';

  if ($('dashLiveCountVal')) {
    $('dashLiveCountVal').textContent = totalServer > 0 ? `${plusCount} Offers` : '0 Offers';
  }
  if ($('offersRegionPill')) {
    $('offersRegionPill').textContent = totalServer > 0
      ? `${regionLabel} • ${plusCount}`
      : regionLabel;
  }

  const q = ($('offerSearch')?.value || '').trim().toLowerCase();
  const cat = state.selectedCat;
  const dev = state.selectedDevice;
  const sortBy = $('offerSort')?.value || 'high';

  if (!totalLoaded) {
    grid.innerHTML = '';
    if (loadWrap) loadWrap.classList.add('hidden');
    if (metaEl) metaEl.textContent = state.offersLoading ? 'Loading offers...' : '0 offers available';
    return;
  }

  let list = state.offers.filter((o) => {
    if (!matchesCategory(o, cat)) return false;
    if (!matchesDevice(o, dev)) return false;
    if (q) {
      const hay = `${o.name} ${o.description} ${(o.categories || []).join(' ')} ${(o.devices || []).join(' ')}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  if (sortBy === 'high') list.sort((a, b) => (b.gems || 0) - (a.gems || 0));
  else if (sortBy === 'low') list.sort((a, b) => (a.gems || 0) - (b.gems || 0));
  else if (sortBy === 'steps') list.sort((a, b) => (b.stepCount || 0) - (a.stepCount || 0) || (b.gems || 0) - (a.gems || 0));
  else if (sortBy === 'name') list.sort((a, b) => String(a.name).localeCompare(String(b.name)));

  if (metaEl) {
    metaEl.textContent = `${regionLabel} • ${totalServer}+ Offers (${list.length} shown)`;
  }

  if (!list.length) {
    grid.innerHTML = `
      <div class="pwp-empty-state" style="grid-column:1/-1;">
        <div class="pwp-empty-icon"><i data-lucide="search-x" style="width:24px;height:24px;"></i></div>
        <h3 style="margin:0 0 6px;font-size:0.98rem;font-weight:800;">No matching offers found</h3>
        <p style="margin:0;font-size:0.82rem;color:var(--text-secondary);">Try switching category, device filter, or clearing your search "${escapeHtml(q || cat)}".</p>
      </div>`;
    if (loadWrap) loadWrap.classList.toggle('hidden', !state.offersMeta?.hasMore);
    refreshIcons();
    return;
  }

  const bdtRate = Number(state.payoutCfg.gemToBdt || 1);

  grid.innerHTML = list
    .map((o) => {
      const prog = computeOfferProgress(o);
      const catInfo = formatCategoryBadge(o.primaryCategory);
      const devList = (Array.isArray(o.devices) && o.devices.length ? o.devices : ['all']).slice(0, 3);
      const devHtml = devList
        .map((d) => {
          const di = formatDeviceBadge(d);
          return `<span class="pwp-dev-chip">${escapeHtml(di.label)}</span>`;
        })
        .join('');
      const multiPill = o.stepCount > 1
        ? `<span class="pwp-multi-pill">${o.stepCount} Steps</span>`
        : '';
      const thumbHtml = o.icon
        ? `<img src="${escapeHtml(o.icon)}" alt="${escapeHtml(o.name)}" loading="lazy" onerror="this.style.display='none'" />`
        : `<i data-lucide="sparkles" style="width:24px;height:24px;color:#4f46e5;"></i>`;
      const takaVal = fmtGemsCompact((o.gems || 0) * bdtRate);

      const progBarHtml = prog.isStarted
        ? `<div class="pwp-card-prog-wrap">
             <div class="pwp-prog-bar-bg"><div class="pwp-prog-bar-fill" style="width:${Math.max(prog.pct, prog.unlockedCount > 0 ? 12 : 4)}%;"></div></div>
             <span class="pwp-card-prog-txt">${prog.unlockedCount}/${prog.totalSteps} Unlocked</span>
           </div>`
        : '';

      return `
      <article class="pwp-offer-row" data-offer-id="${escapeHtml(o.id)}" role="button" tabindex="0">
        <div class="pwp-offer-thumb">${thumbHtml}</div>
        <div class="pwp-offer-info">
          <div class="pwp-offer-title-line">
            <h3 class="pwp-offer-name" title="${escapeHtml(o.name)}">${escapeHtml(o.name)}</h3>
            ${multiPill}
          </div>
          <p class="pwp-offer-desc">${escapeHtml(o.description)}</p>
          <div class="pwp-offer-tags">
            <span class="pwp-dev-chip ${catInfo.cls}">${escapeHtml(catInfo.label)}</span>
            ${devHtml}
          </div>
          ${progBarHtml}
        </div>
        <div class="pwp-offer-reward-col">
          <span class="pwp-reward-btn">+${fmtGemsCompact(o.gems)} Gems</span>
          <span class="pwp-taka-hint mono">৳${takaVal}</span>
        </div>
      </article>`;
    })
    .join('');

  grid.querySelectorAll('.pwp-offer-row').forEach((card) => {
    const open = () => {
      const id = card.dataset.offerId;
      const found = state.offers.find((x) => String(x.id) === id);
      if (found) openOfferModal(found);
    };
    card.addEventListener('click', open);
    card.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        open();
      }
    });
  });

  if (loadWrap) {
    const hasMore = Boolean(state.offersMeta?.hasMore);
    loadWrap.classList.toggle('hidden', !hasMore);
    if (hasMore && loadText) {
      loadText.textContent = `Loaded ${totalLoaded} of ${totalServer}+ offers`;
    }
  }
  refreshIcons();
}

function openOfferModal(offer) {
  state.activeModalOffer = offer;
  const bdtRate = Number(state.payoutCfg.gemToBdt || 1);
  const totalTaka = (offer.gems || 0) * bdtRate;
  const prog = computeOfferProgress(offer);

  $('omIcon').src = offer.icon || '/assets/logo.png';
  $('omTitle').textContent = offer.name;
  $('omBadge').textContent = `+${fmtGemsDisplay(offer.gems)} Gems`;
  if ($('omFullCompleteNote')) {
    const stepPhrase = offer.stepCount > 1 ? 'Complete all steps' : 'Complete this offer';
    $('omFullCompleteNote').innerHTML = `
      <i data-lucide="trophy" style="width:14px;height:14px;flex-shrink:0;"></i>
      <span>${stepPhrase} to earn <strong>৳${fmtGemsDisplay(totalTaka)} Taka</strong> in total</span>`;
  }
  $('omDesc').textContent = offer.description || 'Complete the steps below on your device to earn Gems automatically.';

  const startBtn = $('omStartBtn');
  if (offer.url) {
    startBtn.href = offer.url;
    startBtn.classList.remove('hidden');
  } else {
    startBtn.href = '#';
    startBtn.classList.add('hidden');
  }
  if ($('omStartBtnLabel')) {
    $('omStartBtnLabel').textContent = prog.isStarted
      ? `Continue Offer • Earn +${fmtGemsCompact(offer.gems)} Gems`
      : `Start Offer • Earn +${fmtGemsCompact(offer.gems)} Gems`;
  }

  // Live Progress Box
  const progBox = $('omProgressBox');
  if (progBox) {
    if (prog.isStarted || prog.unlockedCount > 0) {
      progBox.classList.remove('hidden');
      if ($('omProgLabel')) {
        $('omProgLabel').textContent = `${prog.unlockedCount} of ${prog.totalSteps} Milestones Unlocked (${prog.pct}%)`;
      }
      if ($('omProgEarned')) {
        $('omProgEarned').textContent = `+${fmtGemsDisplay(prog.earnedGems)} Gems Earned`;
      }
      if ($('omProgBarFill')) {
        $('omProgBarFill').style.width = `${Math.max(prog.pct, prog.unlockedCount > 0 ? 10 : 3)}%`;
      }
    } else {
      progBox.classList.add('hidden');
    }
  }

  const pillsEl = $('omMetaPills');
  if (pillsEl) {
    const catInfo = formatCategoryBadge(offer.primaryCategory);
    const devPills = (Array.isArray(offer.devices) && offer.devices.length ? offer.devices : ['all'])
      .map((d) => `<span class="pwp-dev-chip">${escapeHtml(formatDeviceBadge(d).label)}</span>`)
      .join('');
    pillsEl.innerHTML = `<span class="pwp-dev-chip ${catInfo.cls}">${escapeHtml(catInfo.label)}</span>${devPills}`;
  }

  const evWrap = $('omEventsWrap');
  const evList = $('omEventsList');
  const rawSteps = Array.isArray(offer.steps) && offer.steps.length
    ? offer.steps
    : Array.isArray(offer.events)
    ? offer.events
    : [];

  const rowsHtml = [];

  let hasAnyExplicitStepReward = false;
  rawSteps.forEach((ev, idx) => {
    const isStr = typeof ev === 'string';
    const stepTitle = isStr
      ? ev.trim()
      : String(ev.title || ev.name || ev.event_name || ev.description || `Step ${idx + 1}`).trim();
    const stepReward = !isStr && ev
      ? Number(ev.gems ?? ev.payout_local ?? ev.reward ?? (ev.payout ? Number(ev.payout) * 60 : 0))
      : 0;
    if (Number.isFinite(stepReward) && stepReward > 0) hasAnyExplicitStepReward = true;
    const match = prog.stepMatches.get(idx);
    const isUnlocked = Boolean(match && match.unlocked);

    let badgeHtml = '';
    if (isUnlocked) {
      badgeHtml = match.gems > 0
        ? `<span class="pwp-om-step-reward is-unlocked">✓ +${fmtGemsDisplay(match.gems)} Gems</span>`
        : `<span class="pwp-om-step-reward is-unlocked">✓ Unlocked</span>`;
    } else if (Number.isFinite(stepReward) && stepReward > 0) {
      badgeHtml = `<span class="pwp-om-step-reward is-gems">+${fmtGemsDisplay(stepReward)} Gems</span>`;
    } else {
      badgeHtml = `<span class="pwp-om-step-reward is-pending">${prog.isStarted ? 'In Progress' : 'Reward'}</span>`;
    }

    rowsHtml.push(`
      <div class="pwp-om-step-row ${isUnlocked ? 'is-unlocked' : 'is-pending'}">
        <div class="pwp-om-step-left">
          <span class="pwp-om-step-num">${isUnlocked ? '✓' : idx + 1}</span>
          <span class="pwp-om-step-title">${escapeHtml(stepTitle)}</span>
        </div>
        ${badgeHtml}
      </div>`);
  });

  if ($('omStepsHint')) {
    $('omStepsHint').textContent = hasAnyExplicitStepReward
      ? 'Each milestone credits its listed Gems automatically when unlocked.'
      : `Rewards credit step-by-step automatically (Complete all for +${fmtGemsDisplay(offer.gems)} Gems total).`;
  }

  // Also display any unlocked history milestones that didn't match rawSteps verbatim
  prog.extraUnlocked.forEach((ex) => {
    rowsHtml.unshift(`
      <div class="pwp-om-step-row is-unlocked">
        <div class="pwp-om-step-left">
          <span class="pwp-om-step-num">✓</span>
          <span class="pwp-om-step-title">${escapeHtml(ex.title)}</span>
        </div>
        <span class="pwp-om-step-reward is-unlocked">✓ +${fmtGemsDisplay(ex.gems)} Gems</span>
      </div>`);
  });

  if (rowsHtml.length) {
    evWrap.classList.remove('hidden');
    if ($('omStepsCount')) {
      const doneSuffix = prog.unlockedCount > 0 ? `${prog.unlockedCount} Unlocked • ` : '';
      $('omStepsCount').textContent = `${doneSuffix}${rowsHtml.length} ${rowsHtml.length === 1 ? 'Step' : 'Steps'}`;
    }
    evList.innerHTML = rowsHtml.join('');
  } else {
    evWrap.classList.add('hidden');
  }
  $('offerModal').classList.remove('hidden');
  refreshIcons();
}

function bindDragScroll(trackEl, prevBtn, nextBtn) {
  if (!trackEl) return;
  let isDown = false;
  let startX = 0;
  let startScroll = 0;
  let moved = false;

  trackEl.addEventListener('mousedown', (e) => {
    if (e.button !== 0) return;
    isDown = true;
    moved = false;
    startX = e.pageX - trackEl.offsetLeft;
    startScroll = trackEl.scrollLeft;
  });

  const stopDrag = () => {
    if (!isDown) return;
    isDown = false;
    trackEl.classList.remove('is-dragging');
    if (moved) {
      trackEl.dataset.draggedAt = String(Date.now());
    }
  };

  window.addEventListener('mouseup', stopDrag);
  trackEl.addEventListener('mouseleave', stopDrag);

  trackEl.addEventListener('mousemove', (e) => {
    if (!isDown) return;
    const x = e.pageX - trackEl.offsetLeft;
    const walk = (x - startX) * 1.35;
    if (!moved && Math.abs(walk) > 6) {
      moved = true;
      trackEl.classList.add('is-dragging');
    }
    if (moved) {
      e.preventDefault();
      trackEl.scrollLeft = startScroll - walk;
    }
  });

  if (prevBtn) {
    prevBtn.addEventListener('click', () => {
      trackEl.scrollBy({ left: -380, behavior: 'smooth' });
    });
  }
  if (nextBtn) {
    nextBtn.addEventListener('click', () => {
      trackEl.scrollBy({ left: 380, behavior: 'smooth' });
    });
  }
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
  } else if (type === 'transfer_out') {
    title = rawName || 'Point Transfer Sent';
    reason = h.adminNote || 'Pending admin approval';
    typeLabel = 'Transfer Out';
    typeBadgeCls = 'badge-indigo';
    toneCls = 'is-wd';
    iconName = 'send';
  } else if (type === 'transfer_in') {
    title = rawName || 'Point Transfer Received';
    reason = h.adminNote || 'Credited by Admin';
    typeLabel = 'Transfer In';
    typeBadgeCls = 'badge-emerald';
    toneCls = 'is-earn';
    iconName = 'arrow-down-left';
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

  const trList = state.history.filter((h) => h.type === 'transfer_out' || h.type === 'transfer_in');
  const trBody = $('transferHistoryBody');
  if (trBody) {
    if (!trList.length) {
      trBody.innerHTML = '<tr><td colspan="4" style="text-align:center;color:var(--text-muted);padding:24px;">No transfers yet</td></tr>';
    } else {
      trBody.innerHTML = trList
        .map((t) => {
          const st = String(t.status || 'pending').toLowerCase();
          const badgeCls =
            st === 'approved' || st === 'paid'
              ? 'badge-emerald'
              : st === 'rejected'
              ? 'badge-rose'
              : st === 'frozen'
              ? 'badge-indigo'
              : 'badge-amber';
          const g = Number(t.gems || 0);
          const isPos = g >= 0;
          return `<tr>
            <td>
              <div style="font-weight:700;">${escapeHtml(t.offerName || (isPos ? 'Received Transfer' : 'Sent Transfer'))}</div>
              ${t.adminNote ? `<div style="font-size:0.74rem;color:var(--text-muted);">${escapeHtml(t.adminNote)}</div>` : ''}
            </td>
            <td class="mono" style="font-weight:700;color:${isPos ? 'var(--emerald)' : 'var(--rose)'};">${isPos ? '+' : ''}${fmtGems(g)}</td>
            <td class="mono" style="font-size:0.76rem;color:var(--text-muted);">${fmtDate(t.createdAt)}</td>
            <td><span class="badge ${badgeCls}">${escapeHtml(st)}</span></td>
          </tr>`;
        })
        .join('');
    }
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
        ? `<img src="${escapeHtml(info.iconUrl)}" alt="" loading="lazy" onerror="this.style.display='none'" />`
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

async function fetchOffers({ append = false } = {}) {
  if (!state.user || state.offersLoading) return;
  state.offersLoading = true;

  const skel = $('offersSkeleton');
  const errBox = $('offersErrorBox');
  const loadBtn = $('btnLoadMoreOffers');
  const limit = 100;
  const nextOffset = append ? state.offers.length : 0;

  if (!append) {
    if (errBox) errBox.classList.add('hidden');
    if (skel) skel.classList.remove('hidden');
    if ($('offersGrid')) $('offersGrid').innerHTML = '';
    if ($('offersLoadMoreWrap')) $('offersLoadMoreWrap').classList.add('hidden');
    if ($('offersCountMeta')) $('offersCountMeta').textContent = 'Syncing live offers...';
  } else if (loadBtn) {
    loadBtn.disabled = true;
    loadBtn.innerHTML = '<i data-lucide="refresh-cw" class="spin" style="width:15px;height:15px;"></i><span>Loading more...</span>';
    refreshIcons();
  }

  try {
    const token = await state.user.getIdToken();
    const res = await fetch(`/api/offers?limit=${limit}&offset=${nextOffset}`, {
      headers: { Authorization: `Bearer ${token}` },
      cache: 'no-store',
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) {
      throw new Error(data.error || 'Could not reach offer feed');
    }

    const incoming = Array.isArray(data.offers) ? data.offers : [];
    if (append) {
      const seen = new Set(state.offers.map((x) => x.id));
      incoming.forEach((item) => {
        if (item && item.id && !seen.has(item.id)) {
          seen.add(item.id);
          state.offers.push(item);
        }
      });
    } else {
      state.offers = incoming;
    }

    // Cache offer icons locally so Activity History resolves real game logos immediately
    let cacheDirty = false;
    incoming.forEach((o) => {
      if (o && o.icon) {
        const idKey = String(o.id || '').toLowerCase();
        const nameKey = String(o.name || '').trim().toLowerCase();
        if (idKey && !state.iconCache[idKey]) {
          state.iconCache[idKey] = o.icon;
          cacheDirty = true;
        }
        if (nameKey && !state.iconCache[nameKey]) {
          state.iconCache[nameKey] = o.icon;
          cacheDirty = true;
        }
      }
    });
    if (cacheDirty) saveIconCacheLocal();

    state.offersMeta = {
      total: Number(data.meta?.total || state.offers.length),
      offset: nextOffset,
      limit,
      hasMore: Boolean(data.meta?.hasMore) && incoming.length > 0,
      country: String(data.meta?.country || ''),
    };

    if (errBox) errBox.classList.add('hidden');
  } catch (err) {
    if (!append) {
      state.offers = [];
      state.offersMeta = { total: 0, offset: 0, limit, hasMore: false, country: '' };
      if (errBox) {
        errBox.classList.remove('hidden');
        if ($('offersErrorText')) {
          $('offersErrorText').textContent = err?.message || 'Please check your connection and try refreshing.';
        }
      }
    } else {
      showToast('Could not load more offers right now.', 'error');
    }
  } finally {
    state.offersLoading = false;
    if (skel) skel.classList.add('hidden');
    if (loadBtn) {
      loadBtn.disabled = false;
      loadBtn.innerHTML = '<i data-lucide="plus-circle" style="width:16px;height:16px;"></i><span>Load More Offers</span>';
    }
    renderOffers();
    renderHistoryAndWithdrawals();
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

      // Telegram Bot Chat ID status
      const tgChatId = String(state.profile.telegramChatId || '').trim();
      if ($('profTgBotStatus')) {
        $('profTgBotStatus').innerHTML = tgChatId
          ? `<span style="color:#16a34a;font-weight:700;">✅ Connected (Chat ID: ${escapeHtml(tgChatId)})</span>`
          : 'Not connected — Start @playwallpoint_bot, copy your Chat ID &amp; connect';
      }
      if ($('profTgChatIdInput') && document.activeElement !== $('profTgChatIdInput')) {
        $('profTgChatIdInput').value = tgChatId;
      }
      if ($('btnDisconnectTgBot')) {
        $('btnDisconnectTgBot').classList.toggle('hidden', !tgChatId);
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
      renderOffers();
      if (state.activeModalOffer && $('offerModal') && !$('offerModal').classList.contains('hidden')) {
        openOfferModal(state.activeModalOffer);
      }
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

if ($('transferForm')) {
  $('transferForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!state.user) return;
    const receiverUid = ($('trReceiverUid')?.value || '').trim();
    const gemsAmt = Number($('trGems')?.value || 0);
    const note = ($('trNote')?.value || '').trim();
    if (!receiverUid || receiverUid.length < 4) {
      showToast('Enter a valid Receiver UID', 'error');
      return;
    }
    if (!Number.isFinite(gemsAmt) || gemsAmt <= 0) {
      showToast('Enter a valid Gems amount', 'error');
      return;
    }
    const btn = $('btnSubmitTransfer');
    btn.disabled = true;
    try {
      const token = await state.user.getIdToken();
      const res = await fetch('/api/transfer', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ receiverUid, gems: gemsAmt, note }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        showToast(data.error || 'Transfer request failed', 'error');
        return;
      }
      showToast('Transfer request sent! Pending Admin approval.', 'success');
      $('trReceiverUid').value = '';
      $('trGems').value = '';
      if ($('trNote')) $('trNote').value = '';
    } catch {
      showToast('Network error submitting transfer', 'error');
    } finally {
      btn.disabled = false;
    }
  });
}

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

[$('btnRefreshOffers'), $('btnRetryOffers')].forEach((b) => {
  if (b) b.addEventListener('click', () => {
    fetchOffers({ append: false });
    showToast('Refreshing live offers...');
  });
});

if ($('btnLoadMoreOffers')) {
  $('btnLoadMoreOffers').addEventListener('click', () => {
    fetchOffers({ append: true });
  });
}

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

if ($('offerSearch')) $('offerSearch').addEventListener('input', renderOffers);
if ($('offerSort')) $('offerSort').addEventListener('change', renderOffers);
if ($('offerDeviceFilter')) {
  $('offerDeviceFilter').addEventListener('change', (e) => {
    state.selectedDevice = e.target.value || 'all';
    renderOffers();
  });
}
if ($('categoryPills')) {
  $('categoryPills').querySelectorAll('.pwp-cat-tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      $('categoryPills').querySelectorAll('.pwp-cat-tab').forEach((x) => x.classList.remove('active'));
      btn.classList.add('active');
      state.selectedCat = btn.dataset.cat;
      renderOffers();
    });
  });
}

$('btnCloseOfferModal').addEventListener('click', () => {
  state.activeModalOffer = null;
  $('offerModal').classList.add('hidden');
});
$('offerModal').addEventListener('click', (e) => {
  if (e.target === $('offerModal')) {
    state.activeModalOffer = null;
    $('offerModal').classList.add('hidden');
  }
});
if ($('omStartBtn')) {
  $('omStartBtn').addEventListener('click', () => {
    if (state.activeModalOffer) {
      markOfferStarted(state.activeModalOffer);
      showToast('Added to Progress tab! Track your milestones there anytime.', 'success');
    }
  });
}
if ($('btnProgExploreMore')) {
  $('btnProgExploreMore').addEventListener('click', () => switchScreen('earn'));
}
bindDragScroll($('featuredOffersTrack'), $('btnFeatPrev'), $('btnFeatNext'));
bindDragScroll($('categoryPills'));
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if ($('offerModal')) {
      state.activeModalOffer = null;
      $('offerModal').classList.add('hidden');
    }
    if ($('policyModal')) $('policyModal').classList.add('hidden');
  }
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

if ($('transferForm')) {
  $('transferForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!state.user) return;
    const receiverUid = ($('trReceiverUid')?.value || '').trim();
    const gemsAmt = Number($('trGems')?.value || 0);
    const note = ($('trNote')?.value || '').trim();
    if (!receiverUid || receiverUid.length < 4) {
      showToast('Enter a valid Receiver UID', 'error');
      return;
    }
    if (!Number.isFinite(gemsAmt) || gemsAmt <= 0) {
      showToast('Enter a valid Gems amount', 'error');
      return;
    }
    const btn = $('btnSubmitTransfer');
    btn.disabled = true;
    try {
      const token = await state.user.getIdToken();
      const res = await fetch('/api/transfer', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ receiverUid, gems: gemsAmt, note }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        showToast(data.error || 'Transfer request failed', 'error');
        return;
      }
      showToast('Transfer request sent! Pending Admin approval.', 'success');
      $('trReceiverUid').value = '';
      $('trGems').value = '';
      if ($('trNote')) $('trNote').value = '';
    } catch {
      showToast('Network error submitting transfer', 'error');
    } finally {
      btn.disabled = false;
    }
  });
}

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
    if (lastScr && ['earn', 'progress', 'wallet', 'referrals', 'activity', 'profile'].includes(lastScr)) {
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

// Profile: Telegram Bot Live Alerts (@playwallpoint_bot)
if ($('profTgBotForm')) {
  $('profTgBotForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!state.user) return;
    const chatId = ($('profTgChatIdInput')?.value || '').trim();
    if (!/^-?\d{5,20}$/.test(chatId)) {
      showToast('Please enter a valid numeric Chat ID from @playwallpoint_bot', 'error');
      return;
    }
    const btn = $('btnConnectTgBot');
    if (btn) {
      btn.disabled = true;
      btn.textContent = 'Connecting...';
    }
    try {
      const token = await state.user.getIdToken();
      const res = await fetch('/api/telegram-connect', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ action: 'connect', chatId }),
      });
      const data = await res.json();
      if (res.ok && data.ok) {
        showToast('Telegram Bot connected! Check @playwallpoint_bot for confirmation.', 'success');
      } else {
        showToast(data.error || 'Failed to connect Telegram Bot', 'error');
      }
    } catch (err) {
      showToast(err.message || 'Network error', 'error');
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = 'Connect';
      }
    }
  });
}
if ($('btnDisconnectTgBot')) {
  $('btnDisconnectTgBot').addEventListener('click', async () => {
    if (!state.user) return;
    if (!confirm('Disconnect Telegram Bot live quest alerts?')) return;
    const btn = $('btnDisconnectTgBot');
    if (btn) btn.disabled = true;
    try {
      const token = await state.user.getIdToken();
      const res = await fetch('/api/telegram-connect', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ action: 'disconnect' }),
      });
      const data = await res.json();
      if (res.ok && data.ok) {
        showToast('Telegram Bot disconnected', 'info');
      } else {
        showToast(data.error || 'Failed to disconnect', 'error');
      }
    } catch (err) {
      showToast(err.message || 'Network error', 'error');
    } finally {
      if (btn) btn.disabled = false;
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
  if (savedScr && ['earn', 'progress', 'wallet', 'referrals', 'activity', 'profile'].includes(savedScr)) {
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
