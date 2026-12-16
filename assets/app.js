import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js';
import { getAnalytics, isSupported } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-analytics.js';
import {
  getAuth,
  onAuthStateChanged,
  GoogleAuthProvider,
  signInWithPopup,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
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
  isSignup: false,
  screen: 'earn',
  payoutCfg: {
    gemToBdt: 1,
    gemsPerUsdt: 120,
    minWithdrawGems: 50,
    minBinanceGems: 120,
    methods: { bkash: true, nagad: true, rocket: true, binance: true },
  },
  platformCfg: {
    gaintwallPlacementId: '7f030b44dd856f4d874d691d38222eca',
    gaintwallApiKey: '',
    gaintwallOfferwallUrl: 'https://gaintwall.com/offerwall',
    notice: '',
  },
  offers: [],
  iframeUrl: '',
  selectedCat: 'all',
  wdMethod: 'bkash',
  history: [],
  withdrawals: [],
  actFilter: 'all',
  unsubs: [],
};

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
  setTimeout(() => {
    el.remove();
  }, 3800);
}

function fmtGems(n) {
  const num = Number(n) || 0;
  return Number.isInteger(num) ? `${num}.00` : num.toFixed(2);
}

function fmtDate(ms) {
  if (!ms) return '—';
  try {
    return new Date(Number(ms)).toLocaleString('en-GB', {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '—';
  }
}

function switchScreen(name) {
  state.screen = name;
  const titles = {
    earn: 'Earn Gems',
    wallet: 'Wallet & Cashout',
    activity: 'Activity Ledger',
    profile: 'Account & Help',
  };
  $('pageTitle').textContent = titles[name] || 'PlayWallPoint';

  ['earn', 'wallet', 'activity', 'profile'].forEach((s) => {
    const el = $(`scr-${s}`);
    if (el) el.classList.toggle('hidden', s !== name);
  });

  document.querySelectorAll('[data-screen]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.screen === name);
  });
  refreshIcons();
}

function renderBalanceAndRates() {
  const gems = Number(state.profile?.gems || 0);
  const earned = Number(state.profile?.totalEarned || 0);
  const completed = Number(state.profile?.completedOffers || 0);
  const bdtRate = Number(state.payoutCfg.gemToBdt || 1);
  const usdtRate = Number(state.payoutCfg.gemsPerUsdt || 120);

  if ($('topGems')) $('topGems').textContent = `${fmtGems(gems)} Gems`;
  if ($('kpiGems')) $('kpiGems').textContent = `${fmtGems(gems)} Gems`;
  if ($('kpiEarned')) $('kpiEarned').textContent = `${fmtGems(earned)} Gems`;
  if ($('kpiCompleted')) $('kpiCompleted').textContent = String(completed);

  // Rates ONLY inside Withdraw screen
  document.querySelectorAll('.wd-bdt-rate-hint').forEach((el) => {
    el.textContent = `1 Gem = ৳${bdtRate} BDT`;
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

  const minReq = isCrypto
    ? Number(state.payoutCfg.minBinanceGems || 120)
    : Number(state.payoutCfg.minWithdrawGems || 50);
  $('wdMinLabel').textContent = `${minReq} Gems`;
  updateWithdrawPreview();
}

function updateWithdrawPreview() {
  const gems = Number($('wdGems').value || 0);
  if (state.wdMethod === 'binance') {
    const usdt = gems > 0 ? (gems / Number(state.payoutCfg.gemsPerUsdt || 120)).toFixed(2) : '0.00';
    $('wdReceivePreview').textContent = `$${usdt} USDT`;
  } else {
    const bdt = gems > 0 ? (gems * Number(state.payoutCfg.gemToBdt || 1)).toFixed(2) : '0.00';
    $('wdReceivePreview').textContent = `৳${bdt} BDT`;
  }
}

function renderOffers() {
  const q = ($('offerSearch').value || '').trim().toLowerCase();
  const cat = state.selectedCat;
  const sortBy = $('offerSort').value;
  const grid = $('offersGrid');
  const empty = $('offersEmptyState');

  let list = state.offers.filter((o) => {
    if (cat !== 'all') {
      const joined = (o.categories || []).join(' ').toLowerCase() + ' ' + (o.name || '').toLowerCase();
      if (!joined.includes(cat)) return false;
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
    grid.innerHTML = '';
    empty.classList.remove('hidden');
    if (state.offers.length > 0) {
      $('offersEmptyTitle').textContent = 'No Matching Offers';
      $('offersEmptyDesc').textContent = 'Try another search term or switch the category filter.';
    } else {
      $('offersEmptyTitle').textContent = 'Open Full GaintWall Offerwall';
      $('offersEmptyDesc').textContent =
        'Launch the full GaintWall Offerwall to view all available tasks tailored to your device and earn Gems automatically.';
    }
    return;
  }

  empty.classList.add('hidden');
  grid.innerHTML = list
    .map(
      (o) => `
    <article class="offer-card" data-offer-id="${escapeHtml(o.id)}">
      <div>
        <div class="offer-head">
          <img class="offer-logo" src="${escapeHtml(o.icon || 'https://gaintwall.com/favicon.ico')}" alt="${escapeHtml(o.name)}" loading="lazy" onerror="this.style.visibility='hidden'" />
          <div style="min-width:0;flex:1;">
            <h3 class="offer-title">${escapeHtml(o.name)}</h3>
            <p class="offer-desc">${escapeHtml(o.description)}</p>
          </div>
        </div>
        <div style="display:flex;flex-wrap:wrap;gap:6px;margin-top:10px;">
          ${(o.categories || []).slice(0, 2).map((c) => `<span class="badge badge-indigo">${escapeHtml(c)}</span>`).join('')}
          ${(o.devices || []).slice(0, 2).map((d) => `<span class="badge badge-slate">${escapeHtml(d)}</span>`).join('')}
        </div>
      </div>
      <div class="offer-footer">
        <span class="reward-chip mono">+${fmtGems(o.gems)} Gems</span>
        <button type="button" class="btn btn-primary btn-sm btn-open-offer" data-id="${escapeHtml(o.id)}">Start Task</button>
      </div>
    </article>`
    )
    .join('');

  grid.querySelectorAll('.btn-open-offer').forEach((btn) => {
    btn.addEventListener('click', () => {
      const found = state.offers.find((x) => x.id === btn.dataset.id);
      if (found) openOfferModal(found);
    });
  });
}

function openOfferModal(offer) {
  $('omIcon').src = offer.icon || '';
  $('omTitle').textContent = offer.name;
  $('omBadge').textContent = `+${fmtGems(offer.gems)} Gems`;
  $('omDesc').textContent = offer.description || 'Complete all offer steps carefully to receive instant credit.';
  $('omStartBtn').href = offer.url || state.iframeUrl || '#';

  const evWrap = $('omEventsWrap');
  const evList = $('omEventsList');
  if (Array.isArray(offer.events) && offer.events.length) {
    evWrap.classList.remove('hidden');
    evList.innerHTML = offer.events
      .map(
        (ev) => `<div style="display:flex;justify-content:space-between;">
          <span>${escapeHtml(ev.name || ev.event_name || 'Step')}</span>
          <strong class="mono" style="color:var(--emerald);">+${fmtGems(ev.reward || ev.gems || 0)} Gems</strong>
        </div>`
      )
      .join('');
  } else {
    evWrap.classList.add('hidden');
  }
  $('offerModal').classList.remove('hidden');
}

function renderHistoryAndWithdrawals() {
  const wdList = state.history.filter((h) => h.type === 'withdraw');
  const wdBody = $('withdrawHistoryBody');
  if (!wdList.length) {
    wdBody.innerHTML = '<tr><td colspan="5" style="text-align:center;color:var(--text-muted);padding:24px;">No withdrawals yet</td></tr>';
  } else {
    wdBody.innerHTML = wdList
      .map((w) => {
        const badgeCls =
          w.status === 'paid' || w.status === 'approved'
            ? 'badge-emerald'
            : w.status === 'rejected'
            ? 'badge-rose'
            : 'badge-amber';
        return `<tr>
          <td><strong>${escapeHtml((w.offerName || '').split('(')[0].replace('Withdrawal', '').trim() || 'Payout')}</strong></td>
          <td class="mono" style="font-size:0.78rem;">${escapeHtml((w.offerName || '').match(/\(([^)]+)\)/)?.[1] || '—')}</td>
          <td class="mono">${fmtGems(Math.abs(w.gems || 0))}</td>
          <td class="mono">${w.currency === 'USDT' ? `$${Number(w.payoutAmount || 0).toFixed(2)}` : `৳${Number(w.payoutAmount || 0).toFixed(2)}`}</td>
          <td><span class="badge ${badgeCls}">${escapeHtml(w.status)}</span></td>
        </tr>`;
      })
      .join('');
  }

  const filtered = state.history.filter((h) => state.actFilter === 'all' || h.type === state.actFilter);
  const actBody = $('activityTableBody');
  if (!filtered.length) {
    actBody.innerHTML = '<tr><td colspan="5" style="text-align:center;color:var(--text-muted);padding:28px;">No activity yet</td></tr>';
    return;
  }
  actBody.innerHTML = filtered
    .map((h) => {
      const g = Number(h.gems || 0);
      const isPos = g >= 0;
      const badgeCls =
        h.status === 'approved' || h.status === 'paid'
          ? 'badge-emerald'
          : h.status === 'rejected'
          ? 'badge-rose'
          : 'badge-amber';
      return `<tr>
        <td>
          <div style="font-weight:700;">${escapeHtml(h.offerName || 'Activity')}</div>
          <div class="mono" style="font-size:0.72rem;color:var(--text-muted);">${escapeHtml(h.transactionId || h.id)}</div>
        </td>
        <td><span class="badge badge-slate">${escapeHtml(h.type || 'event')}</span></td>
        <td class="mono" style="font-weight:700;color:${isPos ? 'var(--emerald)' : 'var(--rose)'};">${isPos ? '+' : ''}${fmtGems(g)}</td>
        <td><span class="badge ${badgeCls}">${escapeHtml(h.status || 'approved')}</span></td>
        <td style="font-size:0.78rem;color:var(--text-muted);white-space:nowrap;">${fmtDate(h.createdAt)}</td>
      </tr>`;
    })
    .join('');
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
  const fallbackKey = state.platformCfg.gaintwallApiKey || state.platformCfg.gaintwallPlacementId || '';
  const baseUrl = state.platformCfg.gaintwallOfferwallUrl || 'https://gaintwall.com/offerwall';
  const wallUrl = state.iframeUrl || (fallbackKey ? `${baseUrl}?apiKey=${encodeURIComponent(fallbackKey)}&userId=${encodeURIComponent(uid)}` : '');
  state.iframeUrl = wallUrl;

  if (wallUrl) {
    $('btnOpenDirectWall').href = wallUrl;
    $('btnExternalWallLink').href = wallUrl;
    $('gaintwallIframe').src = wallUrl;
  }
  $('wallUidPreview').textContent = uid;
  renderOffers();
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
    console.warn('[ensureUserProfile write warn]:', e && e.message);
    // Fallback: update only mutable profile fields so rules never block login UI
    try {
      await update(uRef, { name: displayName, email, photoURL, lastLoginAt: now });
    } catch {}
  }
}

function attachListeners(user) {
  clearSubscriptions();

  const fallbackName = user.displayName || user.email?.split('@')[0] || 'Player';
  if ($('dashGreeting')) $('dashGreeting').textContent = `Welcome back, ${fallbackName}!`;
  $('profName').textContent = fallbackName;
  $('profEmail').textContent = user.email || '';
  $('profUid').value = user.uid;
  if (user.photoURL) $('profAvatar').src = user.photoURL;

  const uSub = onValue(ref(db, `users/${user.uid}`), (snap) => {
    state.profile = snap.val() || { gems: 0 };
    const resolvedName = state.profile.name || fallbackName;
    if ($('dashGreeting')) $('dashGreeting').textContent = `Welcome back, ${resolvedName}!`;
    $('profName').textContent = resolvedName;
    $('profEmail').textContent = state.profile.email || user.email || '';
    $('profUid').value = user.uid;
    if (user.photoURL || state.profile.photoURL) {
      $('profAvatar').src = user.photoURL || state.profile.photoURL;
    }
    renderBalanceAndRates();
  }, (err) => {
    console.warn('[RTDB user listener warn]:', err && err.message);
  });
  state.unsubs.push(uSub);

  const histQ = query(ref(db, `users/${user.uid}/history`), orderByChild('createdAt'), limitToLast(80));
  const hSub = onValue(histQ, (snap) => {
    const raw = snap.val() || {};
    state.history = Object.values(raw).sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0));
    renderHistoryAndWithdrawals();
  });
  state.unsubs.push(hSub);

  const setSub = onValue(ref(db, 'settings'), (snap) => {
    const s = snap.val() || {};
    if (s.payout) state.payoutCfg = { ...state.payoutCfg, ...s.payout };
    if (s.platform) {
      state.platformCfg = { ...state.platformCfg, ...s.platform };
      const notice = (state.platformCfg.notice || '').trim();
      $('siteNoticeBar').classList.toggle('hidden', !notice);
      $('siteNoticeText').textContent = notice;
    }
    renderBalanceAndRates();
    updateWithdrawMethodUI();
  });
  state.unsubs.push(setSub);

  const admSub = onValue(ref(db, `admins/${user.uid}`), (snap) => {
    $('sidebarAdminLink').classList.toggle('hidden', snap.val() !== true);
  });
  state.unsubs.push(admSub);
}

// Event Listeners
document.querySelectorAll('[data-screen]').forEach((el) => {
  el.addEventListener('click', () => switchScreen(el.dataset.screen));
});

$('btnQuickCashout').addEventListener('click', () => switchScreen('wallet'));
if ($('btnHeroWallet')) $('btnHeroWallet').addEventListener('click', () => switchScreen('wallet'));

function openAuthModal(signup = false) {
  setAuthMode(signup);
  const m = $('authModal');
  if (m) m.classList.remove('hidden');
}

function closeAuthModal() {
  const m = $('authModal');
  if (m) m.classList.add('hidden');
}

function setAuthMode(signup) {
  state.isSignup = Boolean(signup);
  $('tabAuthLogin').classList.toggle('active', !state.isSignup);
  $('tabAuthSignup').classList.toggle('active', state.isSignup);
  $('authNameWrap').classList.toggle('hidden', !state.isSignup);
  $('btnAuthSubmit').textContent = state.isSignup ? 'Create Free Account' : 'Sign In & Start Earning';
}

$('tabAuthLogin').addEventListener('click', () => setAuthMode(false));
$('tabAuthSignup').addEventListener('click', () => setAuthMode(true));

if ($('btnNavSignIn')) $('btnNavSignIn').addEventListener('click', () => openAuthModal(false));
if ($('btnNavStart')) $('btnNavStart').addEventListener('click', () => openAuthModal(true));
if ($('btnHeroStart')) $('btnHeroStart').addEventListener('click', () => openAuthModal(true));
document.querySelectorAll('.btn-open-auth-signup').forEach((b) => {
  b.addEventListener('click', () => openAuthModal(true));
});
if ($('btnCloseAuthModal')) $('btnCloseAuthModal').addEventListener('click', closeAuthModal);
if ($('authModal')) {
  $('authModal').addEventListener('click', (e) => {
    if (e.target === $('authModal')) closeAuthModal();
  });
}

async function handleGoogleAuth() {
  try {
    await signInWithPopup(auth, new GoogleAuthProvider());
    closeAuthModal();
  } catch (err) {
    showToast(err.message || 'Google Sign-In failed', 'error');
  }
}

$('btnGoogleSignIn').addEventListener('click', handleGoogleAuth);
if ($('btnHeroGoogle')) $('btnHeroGoogle').addEventListener('click', handleGoogleAuth);

$('authForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const email = $('authEmail').value.trim();
  const pass = $('authPass').value;
  const name = $('authName').value.trim();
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
  b.addEventListener('click', () => signOut(auth));
});

$('btnViewApiOffers').addEventListener('click', () => {
  $('btnViewApiOffers').classList.add('active');
  $('btnViewOfferwallFrame').classList.remove('active');
  $('apiOffersPanel').classList.remove('hidden');
  $('offerwallFramePanel').classList.add('hidden');
});

function showIframeMode() {
  $('btnViewOfferwallFrame').classList.add('active');
  $('btnViewApiOffers').classList.remove('active');
  $('offerwallFramePanel').classList.remove('hidden');
  $('apiOffersPanel').classList.add('hidden');
}
$('btnViewOfferwallFrame').addEventListener('click', showIframeMode);
$('btnSwitchToFrame').addEventListener('click', showIframeMode);
$('btnRefreshOffers').addEventListener('click', () => {
  fetchOffers();
  showToast('Refreshing offers...');
});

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
        gems: Number($('wdGems').value || 0),
        network: $('wdNetwork').value,
      }),
    });
    const data = await res.json();
    if (!res.ok || !data.ok) {
      showToast(data.error || 'Withdrawal failed', 'error');
      return;
    }
    showToast('Withdrawal submitted! Gems deducted securely.', 'success');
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

onAuthStateChanged(auth, async (user) => {
  state.user = user;
  if (!user) {
    clearSubscriptions();
    $('authView').classList.remove('hidden');
    $('appShell').classList.add('hidden');
    refreshIcons();
    return;
  }

  $('authView').classList.add('hidden');
  closeAuthModal();
  $('appShell').classList.remove('hidden');
  refreshIcons();

  // Attach listeners & load offers immediately so UI never blocks on RTDB sync
  attachListeners(user);
  fetchOffers();
  ensureUserProfile(user).catch((err) => {
    console.warn('[Profile init warn]:', err && err.message);
  });
});

document.addEventListener('DOMContentLoaded', refreshIcons);
