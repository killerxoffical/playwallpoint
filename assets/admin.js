import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js';
import {
  getAuth,
  onAuthStateChanged,
  GoogleAuthProvider,
  signInWithPopup,
  signInWithEmailAndPassword,
  signOut,
} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js';
import {
  getDatabase,
  ref,
  onValue,
  get,
} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-database.js';

const firebaseConfig = {
  apiKey: 'AIzaSyDnxo9lZ0oPqrf95sh34Eq2WRxwVqeOSQ0',
  authDomain: 'playwallpoint.firebaseapp.com',
  databaseURL: 'https://playwallpoint-default-rtdb.firebaseio.com',
  projectId: 'playwallpoint',
  storageBucket: 'playwallpoint.firebasestorage.app',
  messagingSenderId: '538928471486',
  appId: '1:538928471486:web:136c46806044d14e5aadef',
};

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getDatabase(app);

const st = {
  user: null,
  users: [],
  withdrawals: [],
  postbacks: [],
  wdFilter: 'pending',
  unsubs: [],
};

const $ = (id) => document.getElementById(id);

function refreshIcons() {
  if (window.lucide && typeof window.lucide.createIcons === 'function') window.lucide.createIcons();
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function showToast(msg, type = 'info') {
  const w = $('toastContainer');
  if (!w) return;
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.textContent = msg;
  w.appendChild(el);
  setTimeout(() => el.remove(), 3500);
}

function switchTab(name) {
  const titles = {
    overview: 'Overview',
    withdrawals: 'Withdrawals',
    users: 'Users Directory',
    postbacks: 'Postback Logs',
    settings: 'Platform Settings',
  };
  $('admPageTitle').textContent = titles[name] || 'Admin';
  ['overview', 'withdrawals', 'users', 'postbacks', 'settings'].forEach((t) => {
    const el = $(`adm-${t}`);
    if (el) el.classList.toggle('hidden', t !== name);
  });
  document.querySelectorAll('[data-adm]').forEach((b) => {
    b.classList.toggle('active', b.dataset.adm === name);
  });
  refreshIcons();
}

async function callAdminApi(payload) {
  if (!st.user) throw new Error('Not signed in');
  const token = await st.user.getIdToken();
  const res = await fetch('/api/admin-action', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(payload),
  });
  const data = await res.json();
  if (!res.ok || !data.ok) throw new Error(data.error || 'Action failed');
  return data;
}

function renderOverview() {
  const totalGems = st.users.reduce((a, u) => a + (Number(u.gems) || 0), 0);
  const bdtRate = Number($('cfgGemBdt').value || 1);
  const approvedPbs = st.postbacks.filter((p) => p.status === 'approved');
  const usdRev = approvedPbs.reduce((a, p) => a + (Number(p.payoutUsd) || 0), 0);
  const pendingWds = st.withdrawals.filter((w) => w.status === 'pending');
  const pendingGems = pendingWds.reduce((a, w) => a + (Number(w.gems) || 0), 0);

  $('akUsers').textContent = String(st.users.length);
  $('akGems').textContent = `${totalGems.toFixed(2)} Gems`;
  $('akGemsBdt').textContent = `≈ ৳${(totalGems * bdtRate).toFixed(2)} BDT`;
  $('akUsdRev').textContent = `$${usdRev.toFixed(2)}`;
  $('akConvCount').textContent = `${approvedPbs.length} Approved Conversions`;
  $('akPendingWd').textContent = String(pendingWds.length);
  $('akPendingAmt').textContent = `${pendingGems.toFixed(2)} Gems Waiting`;
  $('admPendingBadge').textContent = `${pendingWds.length} Pending Payouts`;
}

function renderWithdrawals() {
  const list = st.withdrawals.filter((w) => st.wdFilter === 'all' || w.status === st.wdFilter);
  const body = $('admWdBody');
  if (!list.length) {
    body.innerHTML = '<tr><td colspan="6" style="text-align:center;color:var(--text-muted);padding:24px;">No withdrawals match this filter</td></tr>';
    return;
  }
  body.innerHTML = list
    .map((w) => {
      const cls = w.status === 'paid' ? 'badge-emerald' : w.status === 'rejected' ? 'badge-rose' : 'badge-amber';
      const acts =
        w.status === 'pending'
          ? `<div style="display:flex;gap:6px;">
               <button type="button" class="btn btn-emerald btn-sm act-wd" data-id="${escapeHtml(w.id)}" data-act="approve_withdraw">Pay</button>
               <button type="button" class="btn btn-danger btn-sm act-wd" data-id="${escapeHtml(w.id)}" data-act="reject_withdraw">Reject</button>
             </div>`
          : `<span style="font-size:0.76rem;color:var(--text-muted);">${escapeHtml(w.adminNote || 'Processed')}</span>`;
      return `<tr>
        <td>
          <div style="font-weight:700;">${escapeHtml(w.userName || 'User')}</div>
          <div style="font-size:0.74rem;color:var(--text-muted);">${escapeHtml(w.email || w.uid)}</div>
        </td>
        <td>
          <div><strong>${escapeHtml(w.methodLabel || w.method)}</strong> (${escapeHtml(w.network || '')})</div>
          <div class="mono" style="font-size:0.78rem;">${escapeHtml(w.account)}</div>
        </td>
        <td class="mono">${Number(w.gems || 0).toFixed(2)}</td>
        <td class="mono">${w.currency === 'USDT' ? `$${Number(w.payoutAmount || 0).toFixed(2)}` : `৳${Number(w.payoutAmount || 0).toFixed(2)}`}</td>
        <td><span class="badge ${cls}">${escapeHtml(w.status)}</span></td>
        <td>${acts}</td>
      </tr>`;
    })
    .join('');

  body.querySelectorAll('.act-wd').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const note = prompt(btn.dataset.act === 'approve_withdraw' ? 'Payment Reference / TrxID (optional):' : 'Reason for rejection:');
      if (note === null) return;
      btn.disabled = true;
      try {
        await callAdminApi({ action: btn.dataset.act, withdrawId: btn.dataset.id, note });
        showToast('Withdrawal updated!', 'success');
      } catch (err) {
        showToast(err.message, 'error');
      } finally {
        btn.disabled = false;
      }
    });
  });
}

function renderUsers() {
  const q = ($('admUserSearch').value || '').trim().toLowerCase();
  const list = st.users.filter((u) => {
    if (!q) return true;
    return `${u.name || ''} ${u.email || ''} ${u.uid || ''}`.toLowerCase().includes(q);
  });
  const body = $('admUsersBody');
  if (!list.length) {
    body.innerHTML = '<tr><td colspan="6" style="text-align:center;color:var(--text-muted);padding:24px;">No users found</td></tr>';
    return;
  }
  body.innerHTML = list
    .map(
      (u) => `<tr>
      <td>
        <div style="font-weight:700;">${escapeHtml(u.name || 'User')}</div>
        <div style="font-size:0.74rem;color:var(--text-muted);">${escapeHtml(u.email || '')}</div>
      </td>
      <td class="mono" style="font-size:0.74rem;">${escapeHtml(u.uid)}</td>
      <td class="mono" style="font-weight:700;">${Number(u.gems || 0).toFixed(2)}</td>
      <td class="mono">${Number(u.totalEarned || 0).toFixed(2)}</td>
      <td><span class="badge ${u.banned ? 'badge-rose' : 'badge-emerald'}">${u.banned ? 'Banned' : 'Active'}</span></td>
      <td>
        <div style="display:flex;gap:6px;">
          <button type="button" class="btn btn-outline btn-sm act-adj" data-uid="${escapeHtml(u.uid)}">+/- Gems</button>
          <button type="button" class="btn btn-danger btn-sm act-ban" data-uid="${escapeHtml(u.uid)}" data-banned="${u.banned ? '1' : '0'}">${u.banned ? 'Unban' : 'Ban'}</button>
        </div>
      </td>
    </tr>`
    )
    .join('');

  body.querySelectorAll('.act-adj').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const raw = prompt('Enter Gems delta (e.g. 50 to add, -20 to deduct):');
      if (!raw) return;
      const delta = Number(raw);
      if (!Number.isFinite(delta) || delta === 0) return showToast('Invalid amount', 'error');
      const reason = prompt('Reason note:') || 'Admin adjustment';
      try {
        await callAdminApi({ action: 'adjust_user_gems', targetUid: btn.dataset.uid, delta, reason });
        showToast('User balance updated!', 'success');
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
  });

  body.querySelectorAll('.act-ban').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const nextBan = btn.dataset.banned !== '1';
      try {
        await callAdminApi({ action: 'toggle_ban', targetUid: btn.dataset.uid, banned: nextBan });
        showToast(nextBan ? 'User banned' : 'User unbanned', 'success');
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
  });
}

function renderPostbacks() {
  const body = $('admPbBody');
  if (!st.postbacks.length) {
    body.innerHTML = '<tr><td colspan="7" style="text-align:center;color:var(--text-muted);padding:24px;">No postbacks received yet</td></tr>';
    return;
  }
  body.innerHTML = st.postbacks
    .slice(0, 120)
    .map((p) => {
      const cls = p.status === 'approved' ? 'badge-emerald' : p.status === 'rejected' ? 'badge-rose' : 'badge-amber';
      return `<tr>
        <td class="mono" style="font-size:0.75rem;">${escapeHtml(p.transactionId || p.id)}</td>
        <td class="mono" style="font-size:0.74rem;">${escapeHtml(p.uid)}</td>
        <td>${escapeHtml(p.offerName || p.offerId)}</td>
        <td class="mono">$${Number(p.payoutUsd || 0).toFixed(2)}</td>
        <td class="mono">${Number(p.rewardGems || 0).toFixed(2)}</td>
        <td><span class="badge ${cls}">${escapeHtml(p.status)}</span></td>
        <td style="font-size:0.76rem;color:var(--text-muted);">${new Date(Number(p.updatedAt || p.creditedAt || 0)).toLocaleString()}</td>
      </tr>`;
    })
    .join('');
}

function attachAdminData() {
  st.unsubs.forEach((f) => { try { f(); } catch {} });
  st.unsubs = [];

  st.unsubs.push(
    onValue(ref(db, 'users'), (snap) => {
      const raw = snap.val() || {};
      st.users = Object.values(raw).sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0));
      renderUsers();
      renderOverview();
    })
  );

  st.unsubs.push(
    onValue(ref(db, 'withdrawals'), (snap) => {
      const raw = snap.val() || {};
      st.withdrawals = Object.values(raw).sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0));
      renderWithdrawals();
      renderOverview();
    })
  );

  st.unsubs.push(
    onValue(ref(db, 'postbacks'), (snap) => {
      const raw = snap.val() || {};
      st.postbacks = Object.values(raw).sort((a, b) => Number(b.updatedAt || b.creditedAt || 0) - Number(a.updatedAt || a.creditedAt || 0));
      renderPostbacks();
      renderOverview();
    })
  );

  st.unsubs.push(
    onValue(ref(db, 'settings'), (snap) => {
      const s = snap.val() || {};
      if (s.payout) {
        $('cfgGemBdt').value = s.payout.gemToBdt ?? 1;
        $('cfgGemsUsdt').value = s.payout.gemsPerUsdt ?? 120;
        $('cfgMinWd').value = s.payout.minWithdrawGems ?? 50;
        $('cfgMinBinance').value = s.payout.minBinanceGems ?? 120;
        const m = s.payout.methods || {};
        $('chkBkash').checked = m.bkash !== false;
        $('chkNagad').checked = m.nagad !== false;
        $('chkRocket').checked = m.rocket !== false;
        $('chkBinance').checked = m.binance !== false;
      }
      if (s.platform) {
        $('cfgPlacementId').value = s.platform.gaintwallPlacementId || '7f030b44dd856f4d874d691d38222eca';
        $('cfgApiKey').value = s.platform.gaintwallApiKey || '';
        $('cfgOffersEp').value = s.platform.gaintwallOffersEndpoint || '';
        $('cfgNotice').value = s.platform.notice || '';
      }
    })
  );
}

document.querySelectorAll('[data-adm]').forEach((b) => {
  b.addEventListener('click', () => switchTab(b.dataset.adm));
});

$('wdFilterRow').querySelectorAll('.pill-btn').forEach((b) => {
  b.addEventListener('click', () => {
    $('wdFilterRow').querySelectorAll('.pill-btn').forEach((x) => x.classList.remove('active'));
    b.classList.add('active');
    st.wdFilter = b.dataset.wdStatus;
    renderWithdrawals();
  });
});

$('admUserSearch').addEventListener('input', renderUsers);

$('admSettingsForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    await callAdminApi({
      action: 'save_settings',
      payout: {
        gemToBdt: Number($('cfgGemBdt').value || 1),
        gemsPerUsdt: Number($('cfgGemsUsdt').value || 120),
        minWithdrawGems: Number($('cfgMinWd').value || 50),
        minBinanceGems: Number($('cfgMinBinance').value || 120),
        methods: {
          bkash: $('chkBkash').checked,
          nagad: $('chkNagad').checked,
          rocket: $('chkRocket').checked,
          binance: $('chkBinance').checked,
        },
      },
      platform: {
        gaintwallPlacementId: $('cfgPlacementId').value.trim(),
        gaintwallApiKey: $('cfgApiKey').value.trim(),
        gaintwallOffersEndpoint: $('cfgOffersEp').value.trim(),
        notice: $('cfgNotice').value.trim(),
      },
    });
    showToast('Platform settings saved!', 'success');
  } catch (err) {
    showToast(err.message, 'error');
  }
});

$('btnAdminGoogle').addEventListener('click', () => signInWithPopup(auth, new GoogleAuthProvider()).catch((e) => showToast(e.message, 'error')));
$('adminLoginForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    await signInWithEmailAndPassword(auth, $('admEmail').value.trim(), $('admPass').value);
  } catch (err) {
    showToast(err.message, 'error');
  }
});
$('btnAdmSignOut').addEventListener('click', () => signOut(auth));

onAuthStateChanged(auth, async (user) => {
  st.user = user;
  if (!user) {
    $('adminAuthView').classList.remove('hidden');
    $('adminShell').classList.add('hidden');
    refreshIcons();
    return;
  }
  const admSnap = await get(ref(db, `admins/${user.uid}`)).catch(() => null);
  const isDbAdmin = admSnap && admSnap.val() === true;
  if (!isDbAdmin) {
    $('adminAuthHint').innerHTML = `<span style="color:var(--rose);font-weight:700;">Access denied for ${escapeHtml(user.email || user.uid)}.</span> Add UID <code class="mono">${escapeHtml(user.uid)}</code> under <code>/admins</code> in Firebase RTDB = <code>true</code>.`;
    $('adminAuthView').classList.remove('hidden');
    $('adminShell').classList.add('hidden');
    return;
  }
  $('admIdentity').textContent = user.email || user.uid;
  $('adminAuthView').classList.add('hidden');
  $('adminShell').classList.remove('hidden');
  attachAdminData();
  refreshIcons();
});

document.addEventListener('DOMContentLoaded', refreshIcons);
