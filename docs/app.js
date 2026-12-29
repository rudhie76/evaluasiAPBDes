/* ==========================================================================
 * SISTEM EVALUASI APBDes KECAMATAN — Client Application (App.html)
 * Zero alert()/confirm()/prompt() • Validasi PDF Ketat • Chunked Base64 Upload
 * ========================================================================== */

const APP_CONST = {
  MAX_PDF_BYTES: 20 * 1024 * 1024, // 20 MB
  SINGLE_SHOT_LIMIT: 1.2 * 1024 * 1024, // <= 1.2 MB upload langsung
  CHUNK_SIZE_BYTES: 1024 * 1024 // 1 MB raw per chunk (~1.33 MB base64)
};

const STATE = {
  token: '',
  session: null, // { role: 'KECAMATAN', actor, login_at }
  loginInfo: null,
  view: 'dashboard',
  desaTab: 'daftar',
  tahap2Filter: 'all',
  bootstrap: null,
  activeEvalId: '',
  activeDetail: null,
  auditLogs: [],
  dirtyPenilaian: {},
  uploadCtx: {
    targetType: '',
    targetId: '',
    label: '',
    suggestedName: '',
    file: null,
    activeUploadId: '',
    cancelled: false,
    uploading: false
  },
  exceptionCtx: {
    targetType: '',
    targetId: '',
    label: ''
  },
  confirmResolver: null
};

/* ==========================================================================
 * UTILITIES & HYBRID API BRIDGE (GITHUB PAGES fetch <-> APPS SCRIPT)
 * ========================================================================== */

const API_STORAGE_KEY = 'apbdes_gas_web_app_url';

function normalizeGasUrl(url) {
  return String(url || '').trim().replace(/\?.*$/, '').replace(/#.*$/, '');
}

function getGasWebAppUrl() {
  // 1. Prioritas parameter ?api= di URL (berguna untuk tautan siap pakai)
  try {
    const params = new URLSearchParams(window.location.search);
    const fromQuery = normalizeGasUrl(params.get('api'));
    if (fromQuery && fromQuery.indexOf('https://script.google.com/') === 0) {
      localStorage.setItem(API_STORAGE_KEY, fromQuery);
      return fromQuery;
    }
  } catch (e) {}

  // 2. Prioritas config.js di repositori GitHub Pages
  const fromConfig = (window.APP_CONFIG && normalizeGasUrl(window.APP_CONFIG.GAS_WEB_APP_URL)) || '';
  if (fromConfig) return fromConfig;

  // 3. Fallback localStorage browser (dari modal Pengaturan URL Server)
  try {
    return normalizeGasUrl(localStorage.getItem(API_STORAGE_KEY));
  } catch (e) {
    return '';
  }
}

function updateLoginApiStatusBadge() {
  const el = document.getElementById('loginApiStatus');
  if (!el) return;
  if (typeof google !== 'undefined' && google.script && google.script.run) {
    el.innerHTML = 'Backend: <b style="color:var(--success);">Google Apps Script (langsung)</b>';
    const row = document.getElementById('loginApiConfigRow');
    if (row) {
      const btn = row.querySelector('button');
      if (btn) btn.style.display = 'none';
    }
    return;
  }
  const url = getGasWebAppUrl();
  if (url) {
    const shortUrl = url.replace(/^https:\/\/script\.google\.com\/macros\/s\//, '').slice(0, 14) + '.../exec';
    el.innerHTML = 'Backend: <b style="color:var(--success);">Terhubung</b> (<code>' + esc(shortUrl) + '</code>)';
  } else {
    el.innerHTML = 'Backend: <b style="color:var(--warning);">Belum diatur</b>';
  }
}

function openApiConfigModal() {
  document.getElementById('apiUrlInput').value = getGasWebAppUrl();
  document.getElementById('apiTestResult').style.display = 'none';
  openModal('modalApiConfig');
}

async function testApiConnection() {
  const url = normalizeGasUrl(document.getElementById('apiUrlInput').value);
  const resEl = document.getElementById('apiTestResult');
  resEl.style.display = 'flex';
  resEl.className = 'alert alert-info';
  resEl.innerHTML = '<div>Menguji koneksi ke server Apps Script...</div>';

  if (!url || url.indexOf('https://script.google.com/') !== 0 || !url.endsWith('/exec')) {
    resEl.className = 'alert alert-danger';
    resEl.innerHTML = '<div>URL tidak valid. Harus diawali <code>https://script.google.com/</code> dan diakhiri <code>/exec</code>.</div>';
    return;
  }

  try {
    const resp = await fetch(url + '?mode=health', { method: 'GET', redirect: 'follow' });
    const data = await resp.json();
    if (data && data.ok) {
      resEl.className = 'alert alert-success';
      resEl.innerHTML = '<div><b>Koneksi berhasil!</b> ' + esc(data.app || 'Backend aktif') + ' (' + esc(data.timestamp || '') + ').</div>';
    } else {
      throw new Error('Respons server tidak sesuai. Pastikan Code.gs sudah diperbarui dengan doPost/doGet terbaru.');
    }
  } catch (err) {
    resEl.className = 'alert alert-danger';
    resEl.innerHTML = '<div><b>Gagal terhubung:</b> ' + esc(err.message) + '<br><small>Pastikan Web App di-deploy dengan <b>Who has access: Anyone</b> dan sudah memakai <b>New version</b>.</small></div>';
  }
}

async function saveApiConfigFromModal(e) {
  e.preventDefault();
  const url = normalizeGasUrl(document.getElementById('apiUrlInput').value);
  if (!url || url.indexOf('https://script.google.com/') !== 0 || !url.endsWith('/exec')) {
    showToast('error', 'URL Tidak Valid', 'Gunakan URL Web App Apps Script yang berakhiran /exec.');
    return;
  }
  try { localStorage.setItem(API_STORAGE_KEY, url); } catch (ex) {}
  closeModal('modalApiConfig');
  updateLoginApiStatusBadge();
  showToast('success', 'URL Server Disimpan', 'Menghubungkan ulang ke backend...');
  await bootstrapAuthFlow();
}

function callGas(fnName) {
  const args = Array.prototype.slice.call(arguments, 1);

  // Mode 1: Berjalan langsung di dalam iframe Google Apps Script HtmlService
  if (typeof google !== 'undefined' && google.script && google.script.run) {
    return new Promise(function (resolve, reject) {
      const runner = google.script.run
        .withSuccessHandler(resolve)
        .withFailureHandler(function (err) {
          const msg = err && err.message ? err.message : String(err);
          if (msg.indexOf('AUTH_REQUIRED:') !== -1) {
            clearSessionAndShowLogin('Sesi Anda telah berakhir. Silakan login kembali.');
          }
          reject(new Error(msg.replace(/^AUTH_REQUIRED:\s*/, '')));
        });
      runner[fnName].apply(runner, args);
    });
  }

  // Mode 2: Berjalan dari GitHub Pages (fetch POST text/plain agar bebas CORS preflight)
  const gasUrl = getGasWebAppUrl();
  if (!gasUrl) {
    openApiConfigModal();
    return Promise.reject(new Error('URL Web App Backend Google Apps Script belum diatur. Silakan isi URL /exec terlebih dahulu.'));
  }

  return fetch(gasUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({ fn: fnName, args: args }),
    redirect: 'follow'
  })
    .then(function (resp) {
      if (!resp.ok) {
        throw new Error('HTTP ' + resp.status + ' dari server Google Apps Script.');
      }
      return resp.text();
    })
    .then(function (text) {
      let json;
      try {
        json = JSON.parse(text);
      } catch (e) {
        throw new Error('Respons server bukan JSON valid. Pastikan deployment Apps Script terbaru memiliki doPost() dan akses "Anyone".');
      }
      if (!json.ok) {
        const msg = json.error || 'Terjadi kesalahan pada server.';
        if (msg.indexOf('AUTH_REQUIRED:') !== -1) {
          clearSessionAndShowLogin('Sesi Anda telah berakhir. Silakan login kembali.');
        }
        throw new Error(msg.replace(/^AUTH_REQUIRED:\s*/, ''));
      }
      return json.result;
    });
}

function esc(str) {
  return String(str === null || str === undefined ? '' : str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function escAttr(str) {
  return esc(str).replace(/`/g, '&#96;');
}

function jsArg(str) {
  return escAttr(
    String(str === null || str === undefined ? '' : str)
      .replace(/\\/g, '\\\\')
      .replace(/'/g, "\\'")
      .replace(/\r?\n/g, ' ')
  );
}

function formatBytes(bytes) {
  const b = Number(bytes || 0);
  if (!b) return '-';
  if (b < 1024) return b + ' B';
  if (b < 1024 * 1024) return (b / 1024).toFixed(1) + ' KB';
  return (b / (1024 * 1024)).toFixed(2) + ' MB';
}

function formatDateId(iso) {
  if (!iso) return '-';
  const s = String(iso).slice(0, 10);
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return esc(iso);
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
  return Number(m[3]) + ' ' + months[Number(m[2]) - 1] + ' ' + m[1];
}

function todayIso() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return y + '-' + m + '-' + day;
}

function isDesa() { return false; }
function isKecamatan() { return true; }
function canEditEval() { return true; }

function getActor() {
  if (STATE.session && STATE.session.actor) return STATE.session.actor;
  const b = STATE.bootstrap;
  return (b && b.system && b.system.actor_default) || 'Tim Evaluasi Kecamatan';
}

function setLoading(show, text) {
  const el = document.getElementById('loadingOverlay');
  if (text) document.getElementById('loadingText').textContent = text;
  el.classList.toggle('open', Boolean(show));
}

function showToast(type, title, msg, duration) {
  const container = document.getElementById('toastContainer');
  const div = document.createElement('div');
  div.className = 'toast ' + (type || 'info');
  div.innerHTML =
    '<div class="toast-body">' +
      '<div class="toast-title">' + esc(title) + '</div>' +
      (msg ? '<div class="toast-msg">' + esc(msg) + '</div>' : '') +
    '</div>' +
    '<button style="border:none;background:none;cursor:pointer;font-size:16px;color:var(--text-muted);padding:0 2px;" onclick="this.parentElement.remove()">&times;</button>';
  container.appendChild(div);
  setTimeout(function () {
    if (div.parentElement) div.remove();
  }, duration || 4500);
}

function customConfirm(title, htmlMessage, okLabel, cancelLabel) {
  return new Promise(function (resolve) {
    STATE.confirmResolver = resolve;
    document.getElementById('confirmTitle').textContent = title || 'Konfirmasi';
    document.getElementById('confirmMessage').innerHTML = htmlMessage || '';
    document.getElementById('confirmOkBtn').textContent = okLabel || 'Ya, Lanjutkan';
    document.getElementById('confirmCancelBtn').textContent = cancelLabel || 'Batal';
    document.getElementById('customConfirmBackdrop').classList.add('open');
  });
}

function closeConfirmModal(result) {
  document.getElementById('customConfirmBackdrop').classList.remove('open');
  if (STATE.confirmResolver) {
    const fn = STATE.confirmResolver;
    STATE.confirmResolver = null;
    fn(Boolean(result));
  }
}

function openModal(id) {
  document.getElementById(id).classList.add('open');
}

function closeModal(id) {
  document.getElementById(id).classList.remove('open');
}

function toggleSidebar(open) {
  document.getElementById('sidebar').classList.toggle('open', open);
  document.getElementById('sidebarBackdrop').classList.toggle('open', open);
}

function toggleTheme() {
  const html = document.documentElement;
  const next = html.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
  html.setAttribute('data-theme', next);
  try { localStorage.setItem('apbdes_theme', next); } catch (e) {}
  updateThemeIcon(next);
}

function updateThemeIcon(theme) {
  const btn = document.getElementById('themeToggleBtn');
  if (theme === 'dark') {
    btn.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="18" height="18"><circle cx="12" cy="12" r="5"/><line x1="12" y1="1" x2="12" y2="3"/><line x1="12" y1="21" x2="12" y2="23"/><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"/><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"/><line x1="1" y1="12" x2="3" y2="12"/><line x1="21" y1="12" x2="23" y2="12"/><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"/><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"/></svg>';
  } else {
    btn.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="18" height="18"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>';
  }
}

/* ==========================================================================
 * INITIALIZATION, LOGIN PORTAL & ROLE-BASED NAVIGATION
 * ========================================================================== */

document.addEventListener('DOMContentLoaded', function () {
  try {
    const savedTheme = localStorage.getItem('apbdes_theme');
    if (savedTheme === 'dark') {
      document.documentElement.setAttribute('data-theme', 'dark');
      updateThemeIcon('dark');
    }
  } catch (e) {}

  setupDropzoneListeners();
  bootstrapAuthFlow();
});

async function bootstrapAuthFlow() {
  updateLoginApiStatusBadge();
  // Jika dibuka di GitHub Pages dan URL backend belum diatur, langsung tampilkan dialog konfigurasi
  const isGasNative = typeof google !== 'undefined' && google.script && google.script.run;
  if (!isGasNative && !getGasWebAppUrl()) {
    document.getElementById('appShell').style.display = 'none';
    document.getElementById('loginScreen').style.display = 'flex';
    openApiConfigModal();
    return;
  }

  setLoading(true, 'Menyiapkan Portal Evaluasi APBDes...');
  try {
    let savedToken = '';
    try { savedToken = sessionStorage.getItem('apbdes_session_token') || ''; } catch (e) {}

    if (savedToken) {
      const resumed = await callGas('resumeSession', savedToken);
      if (resumed && resumed.ok) {
        STATE.token = savedToken;
        STATE.session = resumed.session;
        STATE.bootstrap = resumed.data;
        enterAppShell();
        return;
      }
      try { sessionStorage.removeItem('apbdes_session_token'); } catch (e) {}
    }
    await showLoginScreen();
  } catch (err) {
    document.getElementById('appShell').style.display = 'none';
    document.getElementById('loginScreen').style.display = 'flex';
    const errBox = document.getElementById('loginErrorBox');
    errBox.innerHTML = '<div><b>Gagal terhubung ke backend:</b> ' + esc(err.message) + '</div>';
    errBox.style.display = 'flex';
    showToast('error', 'Gagal Memuat Sistem', err.message, 8000);
  } finally {
    setLoading(false);
  }
}

async function showLoginScreen(errorMsg) {
  updateLoginApiStatusBadge();
  document.getElementById('appShell').style.display = 'none';
  document.getElementById('loginScreen').style.display = 'flex';
  const errBox = document.getElementById('loginErrorBox');
  if (errorMsg) {
    errBox.innerHTML = '<div>' + esc(errorMsg) + '</div>';
    errBox.style.display = 'flex';
  } else {
    errBox.style.display = 'none';
  }
  document.getElementById('loginPin').value = '';

  const info = await callGas('getPublicLoginInfo');
  STATE.loginInfo = info;
  document.getElementById('loginKecName').textContent = info.nama_kecamatan || 'Kecamatan Waru';
  document.getElementById('loginKabName').textContent = 'Pemerintah ' + (info.nama_kabupaten || 'Kabupaten Penajam Paser Utara');
  document.getElementById('loginDefaultHint').style.display = info.kecamatan_pin_is_default ? 'flex' : 'none';
}

async function handleLoginSubmit(e) {
  e.preventDefault();
  const pin = document.getElementById('loginPin').value.trim();
  const operatorName = document.getElementById('loginOperatorName').value.trim();
  const errBox = document.getElementById('loginErrorBox');
  errBox.style.display = 'none';

  setLoading(true, 'Memverifikasi akses Tim Evaluasi Kecamatan...');
  try {
    const res = await callGas('loginPortal', {
      pin: pin,
      operator_name: operatorName
    });
    STATE.token = res.token;
    STATE.session = res.session;
    STATE.bootstrap = res.data;
    STATE.activeEvalId = '';
    STATE.activeDetail = null;
    try { sessionStorage.setItem('apbdes_session_token', res.token); } catch (ex) {}
    await enterAppShell();
    showToast('success', 'Berhasil Masuk', 'Masuk sebagai ' + res.session.actor + '.');
  } catch (err) {
    errBox.innerHTML = '<div><b>Login Gagal:</b> ' + esc(err.message) + '</div>';
    errBox.style.display = 'flex';
  } finally {
    setLoading(false);
  }
}

async function handleLogout() {
  const ok = await customConfirm('Keluar dari Aplikasi', 'Apakah Anda yakin ingin keluar dari sesi <b>' + esc(getActor()) + '</b>?', 'Ya, Keluar', 'Batal');
  if (!ok) return;
  try {
    if (STATE.token) await callGas('logoutPortal', STATE.token);
  } catch (e) {}
  await clearSessionAndShowLogin('');
}

async function clearSessionAndShowLogin(msg) {
  STATE.token = '';
  STATE.session = null;
  STATE.bootstrap = null;
  STATE.activeEvalId = '';
  STATE.activeDetail = null;
  STATE.dirtyPenilaian = {};
  try { sessionStorage.removeItem('apbdes_session_token'); } catch (e) {}
  setLoading(true, 'Kembali ke halaman masuk...');
  try { await showLoginScreen(msg); } catch (e) {}
  finally { setLoading(false); }
}

function applyRoleChrome() {
  document.getElementById('sidebarActorName').textContent = STATE.session ? STATE.session.actor : 'Tim Evaluasi Kecamatan';
  document.getElementById('sidebarRoleLabel').textContent = 'Tim Evaluasi RAPBDes';

  const pill = document.getElementById('topbarRolePill');
  pill.className = 'role-pill hide-sm role-kec';
  pill.textContent = 'Tim Evaluasi Kecamatan';

  document.getElementById('navLabelDesa').textContent = 'Desa, Tim & Regulasi';
  document.getElementById('navLabelTahap1').textContent = 'Tahap 1: Kelengkapan';
  document.getElementById('navLabelTahap2').textContent = 'Tahap 2: Lembar Kerja';
  document.getElementById('topbarPrimaryLabel').textContent = 'Desa / Evaluasi';
  switchDesaTab(STATE.desaTab || 'daftar');
}

function handleTopbarPrimaryAction() {
  openModalTambahDesa();
}

async function enterAppShell() {
  document.getElementById('loginScreen').style.display = 'none';
  document.getElementById('appShell').style.display = 'flex';
  applyRoleChrome();
  applySystemLinks();
  populateEvalSwitcher();

  const list = (STATE.bootstrap && STATE.bootstrap.evaluasi) || [];
  if (list.length > 0 && !STATE.activeEvalId) {
    STATE.activeEvalId = list[0].id_evaluasi;
  }
  document.getElementById('globalEvalSwitcher').value = STATE.activeEvalId || '';

  renderAllChromeBadges();
  renderDashboard();
  renderDesaView();

  if (STATE.activeEvalId) {
    STATE.activeDetail = await callGas('getEvaluasiDetail', STATE.activeEvalId, STATE.token);
    STATE.dirtyPenilaian = {};
    renderActiveEvalViews();
  }
  navigate('dashboard');
}

async function refreshAllData() {
  if (!STATE.token) return;
  setLoading(true, 'Memuat ulang data...');
  try {
    const data = await callGas('getBootstrapData', STATE.token);
    STATE.bootstrap = data;
    applySystemLinks();
    populateEvalSwitcher();

    if (!STATE.activeEvalId && data.evaluasi && data.evaluasi.length > 0) {
      STATE.activeEvalId = data.evaluasi[0].id_evaluasi;
    }
    document.getElementById('globalEvalSwitcher').value = STATE.activeEvalId || '';

    renderAllChromeBadges();
    renderDashboard();
    renderDesaView();

    if (STATE.activeEvalId) {
      STATE.activeDetail = await callGas('getEvaluasiDetail', STATE.activeEvalId, STATE.token);
      STATE.dirtyPenilaian = {};
      renderActiveEvalViews();
    }
  } catch (err) {
    showToast('error', 'Gagal Memuat Data', err.message, 8000);
  } finally {
    setLoading(false);
  }
}

async function handleInitSystem() {
  if (!isKecamatan()) return;
  const ok = await customConfirm(
    'Inisialisasi / Cek Sistem',
    'Sistem akan memeriksa keberadaan <b>Google Spreadsheet database</b>, folder induk <code>EVALUASI_APBDes_KECAMATAN</code>, dan repositori regulasi tanpa membuat duplikasi.',
    'Periksa & Sinkronkan'
  );
  if (!ok) return;
  setLoading(true, 'Menjalankan inisialisasi & verifikasi Drive...');
  try {
    const res = await callGas('initializeSystem', STATE.token);
    STATE.bootstrap = res.data;
    applySystemLinks();
    populateEvalSwitcher();
    renderAllChromeBadges();
    renderDashboard();
    renderDesaView();
    showToast('success', 'Inisialisasi Berhasil', res.systemInfo.seeded
      ? 'Database, folder Drive, dan data contoh 3 desa berhasil dibuat.'
      : 'Seluruh resource Google Drive & Sheets lengkap tanpa duplikasi.');
  } catch (err) {
    showToast('error', 'Gagal Inisialisasi', err.message);
  } finally {
    setLoading(false);
  }
}

function applySystemLinks() {
  const s = STATE.bootstrap && STATE.bootstrap.system;
  const t = STATE.bootstrap && STATE.bootstrap.teamSettings;
  if (s) {
    document.getElementById('linkSpreadsheet').href = s.spreadsheet_url || '#';
    document.getElementById('linkRootFolder').href = s.root_folder_url || '#';
  }
  if (t) {
    document.getElementById('sidebarKecName').textContent = t.nama_kecamatan || 'Pemerintah Kecamatan';
  }
}

function renderAllChromeBadges() {
  const b = STATE.bootstrap;
  if (!b) return;
  document.getElementById('badgeDesaCount').textContent = b.desa.length;
  const activeEv = STATE.activeDetail ? STATE.activeDetail.evaluasi : (b.evaluasi.find(e => e.id_evaluasi === STATE.activeEvalId) || null);
  document.getElementById('badgePdfPct').textContent = activeEv && activeEv.stats ? activeEv.stats.persen_pdf + '%' : '0%';
}

function populateEvalSwitcher() {
  const sel = document.getElementById('globalEvalSwitcher');
  const list = (STATE.bootstrap && STATE.bootstrap.evaluasi) || [];
  sel.innerHTML = list.length === 0
    ? '<option value="">-- Belum Ada Evaluasi --</option>'
    : list.map(function (ev) {
        return '<option value="' + escAttr(ev.id_evaluasi) + '">' +
          esc(ev.nama_desa) + ' • ' + esc(ev.jenis) + ' ' + esc(ev.tahun_anggaran) +
          '</option>';
      }).join('');
  if (STATE.activeEvalId) sel.value = STATE.activeEvalId;
}

async function selectEvaluasi(idEval, targetView) {
  if (!idEval || !STATE.token) return;
  STATE.activeEvalId = idEval;
  document.getElementById('globalEvalSwitcher').value = idEval;
  setLoading(true, 'Memuat data evaluasi desa...');
  try {
    STATE.activeDetail = await callGas('getEvaluasiDetail', idEval, STATE.token);
    STATE.dirtyPenilaian = {};
    renderAllChromeBadges();
    renderActiveEvalViews();
    if (targetView) navigate(targetView);
  } catch (err) {
    showToast('error', 'Gagal Membuka Evaluasi', err.message);
  } finally {
    setLoading(false);
  }
}

function navigate(view, subTab) {
  if (isDesa() && view === 'audit') {
    showToast('warning', 'Akses Terbatas', 'Log Audit penuh hanya untuk Tim Evaluasi Kecamatan.');
    return;
  }
  STATE.view = view;
  toggleSidebar(false);

  document.querySelectorAll('.view-panel').forEach(function (el) {
    el.classList.toggle('active', el.id === 'view-' + view);
  });
  document.querySelectorAll('.nav-btn').forEach(function (btn) {
    btn.classList.toggle('active', btn.getAttribute('data-view') === view);
  });

  const titles = {
    dashboard: ['Dashboard Evaluasi RAPBDes', 'Ringkasan antrean evaluasi, kelengkapan PDF & peringatan 3 hari BPD'],
    desa: ['Manajemen Desa, Tim & Regulasi', 'Auto-create folder Drive, susunan Tim Evaluasi & repositori Perbup/Perda'],
    tahap1: ['Tahap 1 — Verifikasi Kelengkapan & Legalitas', 'Checklist wajib PDF, aturan 3 hari BPD & narasi Langkah 1–5'],
    tahap2: ['Tahap 2 — Lembar Kerja Evaluasi RAPBDes', 'Penilaian butir 1.1–1.3 & 2.1.1–2.4.7 wajib alat verifikasi PDF'],
    laporan: ['Cetak & Ekspor Lembar Hasil Evaluasi', 'Format resmi Perbup, ekspor Word (.doc) & arsip ke Drive Hasil_Evaluasi'],
    audit: ['Log Audit Sistem', 'Jejak permanen unggahan PDF, revisi, pengecualian & pengesahan']
  };
  const t = titles[view] || titles.dashboard;
  document.getElementById('topbarTitle').textContent = t[0];
  document.getElementById('topbarSubtitle').textContent = t[1];

  if (view === 'desa') {
    if (desaMode) switchDesaTab('regulasi');
    else if (subTab) switchDesaTab(subTab);
  }
  if (view === 'audit') loadAuditLogs();
  if (view === 'tahap1' || view === 'tahap2' || view === 'laporan') renderActiveEvalViews();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function renderActiveEvalViews() {
  renderTahap1();
  renderTahap2();
  renderLaporan();
}

/* ==========================================================================
 * HELPER BADGES & PDF CELL COMPONENT
 * ========================================================================== */

function statusEvalBadge(status) {
  if (status === 'Disetujui Camat') return '<span class="badge badge-success">Disetujui Camat</span>';
  if (status === 'Perlu Perbaikan') return '<span class="badge badge-warning">Perlu Perbaikan</span>';
  if (status === 'Menunggu Evaluasi') return '<span class="badge badge-info">Menunggu Evaluasi</span>';
  if (status === 'Perbaikan Diajukan') return '<span class="badge badge-primary">Perbaikan Diajukan</span>';
  return '<span class="badge badge-muted">' + esc(status || 'Draft Desa') + '</span>';
}

function statusLengkapBadge(status) {
  return status === 'Lengkap'
    ? '<span class="badge badge-success">Lengkap</span>'
    : '<span class="badge badge-danger">Belum Lengkap</span>';
}

function bpdRuleBadge(schedule) {
  if (!schedule || schedule.selisih_bpd_hari === null || schedule.selisih_bpd_hari === undefined) {
    return '<span class="badge badge-muted">Tgl BPD belum diisi</span>';
  }
  const d = schedule.selisih_bpd_hari;
  if (schedule.terlambat_bpd) {
    return '<span class="badge badge-danger" title="Melebihi batas 3 hari pasca kesepakatan BPD">Terlambat (' + d + ' hr)</span>';
  }
  if (d < 0) {
    return '<span class="badge badge-warning">Cek tanggal (' + d + ' hr)</span>';
  }
  return '<span class="badge badge-success">Tepat waktu (' + d + ' hr)</span>';
}

function buildPdfSlotHtml(item, targetType, targetId, label, suggestedName, allowException, canUpload) {
  const editable = canUpload !== false;
  const showException = Boolean(allowException && isKecamatan());
  const hasPdf = Boolean(item.pdf_file_id);
  const revList = Array.isArray(item.riwayat_revisi) ? item.riwayat_revisi : [];
  const hasExc = Boolean(item.pengecualian_alasan && String(item.pengecualian_alasan).trim().length >= 10);

  let html = '<div class="pdf-box">';
  if (hasPdf) {
    html +=
      '<div class="pdf-file-chip">' +
        '<div class="pdf-file-name">' +
          '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="14" height="14"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>' +
          esc(item.pdf_nama_file || 'Dokumen.pdf') +
        '</div>' +
        '<div class="pdf-file-meta">' +
          formatBytes(item.pdf_size_bytes) + ' &bull; ' + esc(item.pdf_uploaded_at || '-') +
          (revList.length > 1 ? ' &bull; <b>v' + revList.length + '</b>' : '') +
        '</div>' +
      '</div>' +
      '<div class="pdf-actions">' +
        '<button type="button" class="btn btn-soft btn-xs" onclick="openPdfViewer(\'' + jsArg(item.pdf_file_id) + '\',\'' + jsArg(item.pdf_file_url) + '\',\'' + jsArg(item.pdf_nama_file || label) + '\',\'' + jsArg(formatBytes(item.pdf_size_bytes) + ' • ' + (item.pdf_uploaded_at || '')) + '\')">Preview</button>' +
        '<a class="btn btn-outline btn-xs" href="' + escAttr(item.pdf_file_url) + '" target="_blank" rel="noopener">Drive</a>' +
        (editable ? '<button type="button" class="btn btn-outline btn-xs" onclick="openUploadModal(\'' + targetType + '\',\'' + jsArg(targetId) + '\',\'' + jsArg(label) + '\',\'' + jsArg(suggestedName) + '\')">Ganti PDF</button>' : '') +
        (revList.length > 0 ? '<button type="button" class="btn btn-outline btn-xs" onclick="openRevisionModal(\'' + targetType + '\',\'' + jsArg(targetId) + '\')">Riwayat (' + revList.length + ')</button>' : '') +
      '</div>';
  } else if (hasExc) {
    html +=
      '<div class="exception-chip">' +
        '<b>Dikecualikan Resmi:</b> ' + esc(item.pengecualian_alasan) +
      '</div>' +
      '<div class="pdf-actions">' +
        (editable ? '<button type="button" class="btn btn-primary btn-xs" onclick="openUploadModal(\'' + targetType + '\',\'' + jsArg(targetId) + '\',\'' + jsArg(label) + '\',\'' + jsArg(suggestedName) + '\')">Unggah PDF</button>' : '') +
        (showException ? '<button type="button" class="btn btn-soft-warning btn-xs" onclick="openExceptionModal(\'' + targetType + '\',\'' + jsArg(targetId) + '\',\'' + jsArg(label) + '\',\'' + jsArg(item.pengecualian_alasan) + '\')">Edit Alasan</button>' : '') +
      '</div>';
  } else {
    html +=
      '<div class="empty-pdf-chip">' + (editable ? 'PDF Wajib Belum Diunggah' : 'Belum Ada PDF') + '</div>' +
      '<div class="pdf-actions">' +
        (editable ? '<button type="button" class="btn btn-primary btn-xs" onclick="openUploadModal(\'' + targetType + '\',\'' + jsArg(targetId) + '\',\'' + jsArg(label) + '\',\'' + jsArg(suggestedName) + '\')">Unggah PDF</button>' : '') +
        (showException ? '<button type="button" class="btn btn-soft-warning btn-xs" onclick="openExceptionModal(\'' + targetType + '\',\'' + jsArg(targetId) + '\',\'' + jsArg(label) + '\',\'\')">Pengecualian</button>' : '') +
      '</div>';
  }
  html += '</div>';
  return html;
}

function buildActiveEvalBanner(ev, currentStep) {
  const pct = ev.stats ? ev.stats.persen_pdf : 0;
  const sch = ev.schedule || {};
  const editable = canEditEval(ev);
  let roleActions = '';

  if (isKecamatan()) {
    roleActions += '<button class="btn btn-sm" style="background:#dc2626;color:#fff;" onclick="confirmDeleteEvaluasi(\'' + jsArg(ev.id_evaluasi) + '\',\'' + jsArg(ev.nama_desa + ' — ' + ev.jenis + ' TA ' + ev.tahun_anggaran) + '\')">Hapus</button>';
  }

  return (
    '<div class="eval-banner">' +
      '<div>' +
        '<h2>' + esc(ev.nama_desa) + ' &mdash; ' + esc(ev.jenis) + ' TA ' + esc(ev.tahun_anggaran) + '</h2>' +
        '<div class="eval-banner-meta">' +
          '<span class="eval-banner-badge">' + esc(ev.stats.status_kelengkapan) + ' (' + pct + '% PDF)</span>' +
          '<span class="eval-banner-badge">' + esc(ev.status_evaluasi) + '</span>' +
          (ev.revision_count > 0 ? '<span class="eval-banner-badge">Revisi #' + esc(ev.revision_count) + '</span>' : '') +
          (sch.selisih_bpd_hari !== null && sch.selisih_bpd_hari !== undefined
            ? '<span class="eval-banner-badge" style="background:' + (sch.terlambat_bpd ? 'rgba(239,68,68,0.85)' : 'rgba(16,185,129,0.75)') + ';">' +
                (sch.terlambat_bpd ? 'Terlambat ' + sch.hari_terlambat_bpd + ' hr dari aturan 3 hr BPD' : 'Tepat waktu (' + sch.selisih_bpd_hari + ' hr dari BPD)') +
              '</span>'
            : '') +
          '<span>Tgl Terima: <b>' + formatDateId(ev.tanggal_terima_dokumen) + '</b></span>' +
        '</div>' +
      '</div>' +
      '<div class="eval-banner-right">' +
        roleActions +
        (ev.folder_eval_url ? '<a class="btn btn-sm" style="background:rgba(255,255,255,0.2);color:#fff;border:1px solid rgba(255,255,255,0.35);" href="' + escAttr(ev.folder_eval_url) + '" target="_blank" rel="noopener">Folder Drive Desa</a>' : '') +
        '<button class="btn btn-sm" style="background:#fff;color:#1e3a8a;" onclick="refreshActiveEval()">Segarkan</button>' +
      '</div>' +
    '</div>' +
    buildRoleStatusNotice(ev) +
    '<div class="workflow-steps no-print">' +
      '<button class="step-pill ' + (currentStep === 1 ? 'active' : '') + '" onclick="navigate(\'tahap1\')"><span class="step-num">1</span> ' + (isDesa() ? 'Input Dokumen Desa' : 'Kelengkapan &amp; Legalitas') + '</button>' +
      '<button class="step-pill ' + (currentStep === 2 ? 'active' : '') + '" onclick="navigate(\'tahap2\')"><span class="step-num">2</span> ' + (isDesa() ? 'Bukti PDF (1.1–2.4.7)' : 'Lembar Kerja (1.1–2.4.7)') + '</button>' +
      '<button class="step-pill ' + (currentStep === 3 ? 'active' : '') + '" onclick="navigate(\'laporan\')"><span class="step-num">3</span> Cetak &amp; Hasil Evaluasi</button>' +
    '</div>'
  );
}

function buildRoleStatusNotice() {
  return '';
}

async function refreshActiveEval() {
  if (!STATE.activeEvalId) return;
  await selectEvaluasi(STATE.activeEvalId);
}

function emptyEvalStateHtml() {
  return '<div class="card"><div class="empty-state">' +
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>' +
    '<h3>Belum Ada Evaluasi Desa yang Dipilih</h3>' +
    '<p>Pilih evaluasi desa di menu kanan atas atau tambahkan desa &amp; evaluasi baru terlebih dahulu.</p>' +
    '<button class="btn btn-primary" onclick="openModalTambahDesa()">+ Tambah Desa / Evaluasi</button>' +
    '</div></div>';
}

/* ==========================================================================
 * RENDER: DASHBOARD
 * ========================================================================== */

function renderDashboard() {
  const b = STATE.bootstrap;
  if (!b) return;
  const s = b.summary;

  // Delay alert (aturan 3 hari BPD)
  const delayed = b.evaluasi.filter(e => e.schedule && e.schedule.terlambat_bpd);
  const alertEl = document.getElementById('dashboardDelayAlert');
  if (delayed.length > 0) {
    alertEl.innerHTML =
      '<div class="alert alert-danger">' +
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>' +
        '<div>' +
          '<strong>Peringatan Keterlambatan (Aturan 3 Hari Pasca Kesepakatan BPD):</strong> Terdapat <b>' + delayed.length + ' evaluasi desa</b> yang melewati batas penyampaian 3 hari: ' +
          delayed.map(function (d) {
            return '<button class="btn btn-soft-danger btn-xs" style="margin:2px 4px 0 0;" onclick="selectEvaluasi(\'' + escAttr(d.id_evaluasi) + '\',\'tahap1\')">' +
              esc(d.nama_desa) + ' (' + d.schedule.selisih_bpd_hari + ' hari)</button>';
          }).join('') +
        '</div>' +
      '</div>';
  } else {
    alertEl.innerHTML = '';
  }

  // KPI cards
  document.getElementById('dashboardKpis').innerHTML =
    '<div class="kpi-card">' +
      '<div><div class="kpi-label">Jumlah Desa Terdaftar</div><div class="kpi-value">' + s.total_desa + '</div><div class="kpi-meta">' + s.total_evaluasi + ' evaluasi RAPBDes</div></div>' +
      '<div class="kpi-icon"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="20" height="20"><path d="M3 21h18"/><path d="M5 21V7l7-4 7 4v14"/></svg></div>' +
    '</div>' +
    '<div class="kpi-card">' +
      '<div><div class="kpi-label">Rata-rata Kelengkapan PDF</div><div class="kpi-value">' + s.rata_persen_pdf + '%</div><div class="kpi-meta">Dari seluruh butir wajib</div></div>' +
      '<div class="kpi-icon"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="20" height="20"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg></div>' +
    '</div>' +
    '<div class="kpi-card kpi-warning">' +
      '<div><div class="kpi-label">Dalam Proses / Perbaikan</div><div class="kpi-value">' + (s.draft_count + s.perlu_perbaikan_count) + '</div><div class="kpi-meta">' + s.draft_count + ' draft &bull; ' + s.perlu_perbaikan_count + ' perbaikan</div></div>' +
      '<div class="kpi-icon"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="20" height="20"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg></div>' +
    '</div>' +
    '<div class="kpi-card kpi-success">' +
      '<div><div class="kpi-label">Lengkap / Disetujui</div><div class="kpi-value">' + s.lengkap_count + ' / ' + s.disetujui_count + '</div><div class="kpi-meta">' + s.belum_lengkap_count + ' belum lengkap PDF</div></div>' +
      '<div class="kpi-icon"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="20" height="20"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/></svg></div>' +
    '</div>' +
    '<div class="kpi-card kpi-danger">' +
      '<div><div class="kpi-label">Terlambat &gt; 3 Hari BPD</div><div class="kpi-value">' + s.terlambat_bpd_count + '</div><div class="kpi-meta">Perlu dicatat di item 1.1</div></div>' +
      '<div class="kpi-icon"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="20" height="20"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg></div>' +
    '</div>';

  // Table
  const filter = document.getElementById('filterStatusEval').value;
  const rows = b.evaluasi.filter(e => !filter || e.status_evaluasi === filter);
  const tbody = document.getElementById('dashboardEvalTbody');
  if (rows.length === 0) {
    tbody.innerHTML = '<tr><td colspan="7" style="text-align:center;padding:28px;color:var(--text-muted);">Tidak ada data evaluasi pada filter ini.</td></tr>';
  } else {
    tbody.innerHTML = rows.map(function (ev) {
      const pct = ev.stats.persen_pdf;
      const barCls = pct === 100 ? 'done' : (pct >= 50 ? '' : 'warn');
      return (
        '<tr>' +
          '<td><b>' + esc(ev.nama_desa) + '</b><div style="font-size:11.5px;color:var(--text-muted);">' + esc(ev.jenis) + ' &bull; TA ' + esc(ev.tahun_anggaran) + '</div></td>' +
          '<td><div style="font-size:12px;">BPD: <b>' + formatDateId(ev.tanggal_sepakat_bpd) + '</b></div><div style="font-size:12px;color:var(--text-muted);">Terima: ' + formatDateId(ev.tanggal_terima_dokumen) + '</div></td>' +
          '<td>' + bpdRuleBadge(ev.schedule) + '</td>' +
          '<td>' +
            '<div style="display:flex;justify-content:space-between;font-size:11.5px;margin-bottom:4px;">' +
              '<b>' + pct + '%</b><span>' + ev.stats.selesai_wajib + '/' + ev.stats.total_wajib + ' wajib</span>' +
            '</div>' +
            '<div class="progress-wrap"><div class="progress-fill ' + barCls + '" style="width:' + pct + '%;"></div></div>' +
            '<div style="margin-top:4px;">' + statusLengkapBadge(ev.stats.status_kelengkapan) + '</div>' +
          '</td>' +
          '<td>' + statusEvalBadge(ev.status_evaluasi) + '</td>' +
          '<td>' + (ev.folder_eval_url ? '<a class="btn btn-outline btn-xs" href="' + escAttr(ev.folder_eval_url) + '" target="_blank" rel="noopener">Buka Folder</a>' : '-') + '</td>' +
          '<td>' +
            '<div style="display:flex;gap:5px;flex-wrap:wrap;">' +
              '<button class="btn btn-soft btn-xs" onclick="selectEvaluasi(\'' + jsArg(ev.id_evaluasi) + '\',\'tahap1\')">Tahap 1</button>' +
              '<button class="btn btn-primary btn-xs" onclick="selectEvaluasi(\'' + jsArg(ev.id_evaluasi) + '\',\'tahap2\')">Evaluasi</button>' +
              '<button class="btn btn-outline btn-xs" onclick="selectEvaluasi(\'' + jsArg(ev.id_evaluasi) + '\',\'laporan\')">Cetak</button>' +
              (isKecamatan() ? '<button class="btn btn-soft-danger btn-xs" onclick="confirmDeleteEvaluasi(\'' + jsArg(ev.id_evaluasi) + '\',\'' + jsArg(ev.nama_desa + ' — ' + ev.jenis + ' TA ' + ev.tahun_anggaran) + '\')">Hapus</button>' : '') +
            '</div>' +
          '</td>' +
        '</tr>'
      );
    }).join('');
  }

  // Regulasi summary
  const regPct = s.regulasi_total > 0 ? Math.round((s.regulasi_terunggah / s.regulasi_total) * 100) : 0;
  document.getElementById('dashboardRegulasiSummary').innerHTML =
    '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">' +
      '<span>Regulasi Perbup / Perda terunggah</span>' +
      '<b>' + s.regulasi_terunggah + ' / ' + s.regulasi_total + ' PDF (' + regPct + '%)</b>' +
    '</div>' +
    '<div class="progress-wrap" style="margin-bottom:14px;"><div class="progress-fill ' + (regPct === 100 ? 'done' : '') + '" style="width:' + regPct + '%;"></div></div>' +
    '<div style="display:flex;flex-direction:column;gap:6px;">' +
      b.regulasiTim.map(function (r) {
        return '<div style="display:flex;justify-content:space-between;align-items:center;font-size:12.5px;gap:8px;padding:4px 0;border-bottom:1px solid var(--border);">' +
          '<span><b>' + esc(r.kode_item) + '</b> &mdash; ' + esc(r.nama_dokumen) + '</span>' +
          (r.pdf_file_id ? '<span class="badge badge-success">PDF Ada</span>' : '<span class="badge badge-muted">Kosong</span>') +
        '</div>';
      }).join('') +
    '</div>';

  // Audit summary
  const logs = (b.recentLogs || []).slice(0, 6);
  document.getElementById('dashboardAuditSummary').innerHTML = logs.length === 0
    ? '<div style="color:var(--text-muted);font-size:13px;">Belum ada aktivitas audit.</div>'
    : logs.map(function (l) {
        return '<div style="padding:7px 0;border-bottom:1px solid var(--border);font-size:12.5px;">' +
          '<div style="display:flex;justify-content:space-between;gap:8px;">' +
            '<span class="badge badge-primary">' + esc(l.aksi) + '</span>' +
            '<span style="color:var(--text-muted);font-size:11px;">' + esc(l.waktu) + '</span>' +
          '</div>' +
          '<div style="margin-top:4px;color:var(--text-secondary);">' + esc(l.detail) + '</div>' +
        '</div>';
      }).join('');
}

/* ==========================================================================
 * RENDER: DESA, TIM EVALUASI & REGULASI
 * ========================================================================== */

function switchDesaTab(tab) {
  STATE.desaTab = tab;
  document.querySelectorAll('[data-desatab]').forEach(function (btn) {
    btn.classList.toggle('active', btn.getAttribute('data-desatab') === tab);
  });
  ['daftar', 'tim', 'regulasi'].forEach(function (t) {
    document.getElementById('desatab-' + t).style.display = t === tab ? 'block' : 'none';
  });
}

function renderDesaView() {
  const b = STATE.bootstrap;
  if (!b) return;

  // Daftar Desa (dengan tombol Kode Akses untuk Kecamatan)
  document.getElementById('desaTableBody').innerHTML = b.desa.length === 0
    ? '<tr><td colspan="5" style="text-align:center;padding:24px;color:var(--text-muted);">Belum ada desa terdaftar.</td></tr>'
    : b.desa.map(function (d) {
        return '<tr>' +
          '<td><b>' + esc(d.nama_desa) + '</b><div style="font-size:11px;color:var(--text-muted);">' + esc(d.id_desa) + '</div></td>' +
          '<td>' + esc(d.tahun_aktif) + '</td>' +
          '<td><span class="badge badge-success">' + esc(d.status || 'Aktif') + '</span></td>' +
          '<td>' + (d.folder_url ? '<a class="btn btn-soft btn-xs" href="' + escAttr(d.folder_url) + '" target="_blank" rel="noopener">Buka Folder Drive</a>' : '-') + '</td>' +
          '<td style="white-space:nowrap;">' +
            '<button class="btn btn-primary btn-xs" onclick="openModalBuatEvaluasi(\'' + jsArg(d.id_desa) + '\')">+ Evaluasi Baru</button> ' +
            '<button class="btn btn-soft-danger btn-xs" onclick="confirmDeleteDesa(\'' + jsArg(d.id_desa) + '\',\'' + jsArg(d.nama_desa) + '\')">Hapus Desa</button>' +
          '</td>' +
        '</tr>';
      }).join('');

  // Team Settings
  const t = b.teamSettings || {};
  document.getElementById('setNamaKecamatan').value = t.nama_kecamatan || '';
  document.getElementById('setNamaKabupaten').value = t.nama_kabupaten || '';
  document.getElementById('setAlamatKantor').value = t.alamat_kantor || '';
  document.getElementById('setTahunDefault').value = t.tahun_default || new Date().getFullYear();
  document.getElementById('setKetuaTim').value = t.ketua_tim || '';
  document.getElementById('setJabatanKetua').value = t.jabatan_ketua || '';
  document.getElementById('setNipKetua').value = t.nip_ketua || '';
  document.getElementById('setSekretarisTim').value = t.sekretaris_tim || '';
  document.getElementById('setJabatanSekretaris').value = t.jabatan_sekretaris || '';
  document.getElementById('setAnggotaTim').value = t.anggota_tim || '';

  // Regulasi Tim Table (Read-only untuk Desa!)
  const kecMode = isKecamatan();
  document.getElementById('regulasiTableBody').innerHTML = b.regulasiTim.map(function (r) {
    const sug = r.kode_item + '_' + r.nama_dokumen.replace(/[^a-zA-Z0-9]+/g, '_').slice(0, 40) + '.pdf';
    if (!kecMode) {
      return '<tr>' +
        '<td><span class="badge badge-primary">' + esc(r.kode_item) + '</span></td>' +
        '<td style="min-width:210px;"><b>' + esc(r.nama_dokumen) + '</b></td>' +
        '<td>' + esc(r.nomor_dokumen || '-') + '<div style="font-size:11.5px;color:var(--text-muted);">' + formatDateId(r.tanggal_dokumen) + '</div></td>' +
        '<td>' + buildPdfSlotHtml(r, 'checklist', r.id_eval_doc, r.kode_item + ' — ' + r.nama_dokumen, sug, false, false) + '</td>' +
        '<td>' + esc(r.catatan || '-') + '</td>' +
        '<td><span class="badge badge-muted">Acuan</span></td>' +
      '</tr>';
    }
    return '<tr>' +
      '<td><span class="badge badge-primary">' + esc(r.kode_item) + '</span></td>' +
      '<td style="min-width:210px;"><b>' + esc(r.nama_dokumen) + '</b></td>' +
      '<td style="min-width:170px;">' +
        '<input type="text" class="form-control" style="margin-bottom:5px;padding:5px 8px;" id="reg_no_' + escAttr(r.id_eval_doc) + '" value="' + escAttr(r.nomor_dokumen) + '" placeholder="Nomor Perbup/Perda">' +
        '<input type="date" class="form-control" style="padding:5px 8px;" id="reg_dt_' + escAttr(r.id_eval_doc) + '" value="' + escAttr(r.tanggal_dokumen) + '">' +
      '</td>' +
      '<td>' + buildPdfSlotHtml(r, 'checklist', r.id_eval_doc, r.kode_item + ' — ' + r.nama_dokumen, sug, false, true) + '</td>' +
      '<td style="min-width:160px;"><textarea class="form-control" rows="2" id="reg_ct_' + escAttr(r.id_eval_doc) + '" placeholder="Catatan regulasi...">' + esc(r.catatan) + '</textarea></td>' +
      '<td><button class="btn btn-outline btn-sm" onclick="saveChecklistMeta(\'' + jsArg(r.id_eval_doc) + '\', true)">Simpan</button></td>' +
    '</tr>';
  }).join('');
}

async function handleSaveTeamSettings(e) {
  e.preventDefault();
  setLoading(true, 'Menyimpan pengaturan Tim Evaluasi...');
  try {
    const res = await callGas('saveTeamSettings', {
      nama_kecamatan: document.getElementById('setNamaKecamatan').value,
      nama_kabupaten: document.getElementById('setNamaKabupaten').value,
      alamat_kantor: document.getElementById('setAlamatKantor').value,
      tahun_default: document.getElementById('setTahunDefault').value,
      ketua_tim: document.getElementById('setKetuaTim').value,
      jabatan_ketua: document.getElementById('setJabatanKetua').value,
      nip_ketua: document.getElementById('setNipKetua').value,
      sekretaris_tim: document.getElementById('setSekretarisTim').value,
      jabatan_sekretaris: document.getElementById('setJabatanSekretaris').value,
      anggota_tim: document.getElementById('setAnggotaTim').value
    }, STATE.token);
    STATE.bootstrap.teamSettings = res.teamSettings;
    applySystemLinks();
    renderLaporan();
    showToast('success', 'Tersimpan', 'Susunan Tim Evaluasi & kop surat berhasil diperbarui.');
  } catch (err) {
    showToast('error', 'Gagal Menyimpan', err.message);
  } finally {
    setLoading(false);
  }
}

async function handleChangeKecamatanPin(e) {
  e.preventDefault();
  const oldPin = document.getElementById('kecOldPin').value.trim();
  const newPin = document.getElementById('kecNewPin').value.trim();
  setLoading(true, 'Memperbarui kode akses Kecamatan...');
  try {
    await callGas('changeKecamatanPin', oldPin, newPin, STATE.token);
    document.getElementById('kecOldPin').value = '';
    document.getElementById('kecNewPin').value = '';
    showToast('success', 'Kode Akses Diperbarui', 'PIN Tim Evaluasi Kecamatan berhasil diganti.');
  } catch (err) {
    showToast('error', 'Gagal Mengganti PIN', err.message);
  } finally {
    setLoading(false);
  }
}

/* ==========================================================================
 * MODALS: TAMBAH DESA & BUAT EVALUASI
 * ========================================================================== */

function openModalTambahDesa() {
  const th = (STATE.bootstrap && STATE.bootstrap.teamSettings && STATE.bootstrap.teamSettings.tahun_default) || new Date().getFullYear();
  document.getElementById('tdNamaDesa').value = '';
  document.getElementById('tdTahun').value = th;
  document.getElementById('tdTglBpd').value = '';
  document.getElementById('tdTglTerima').value = todayIso();
  document.getElementById('tdBuatEval').checked = true;
  document.getElementById('tdEvalExtra').style.display = 'block';
  openModal('modalTambahDesa');
}

async function submitTambahDesa(e) {
  e.preventDefault();
  setLoading(true, 'Menambahkan desa & membuat folder Drive otomatis...');
  try {
    const res = await callGas('createDesa', {
      nama_desa: document.getElementById('tdNamaDesa').value,
      tahun_aktif: document.getElementById('tdTahun').value,
      buat_evaluasi: document.getElementById('tdBuatEval').checked,
      jenis_awal: document.getElementById('tdJenis').value,
      tanggal_sepakat_bpd: document.getElementById('tdTglBpd').value,
      tanggal_terima_dokumen: document.getElementById('tdTglTerima').value
    }, STATE.token);
    closeModal('modalTambahDesa');
    STATE.bootstrap = res.data;
    populateEvalSwitcher();
    renderDashboard();
    renderDesaView();
    if (res.evaluasi) {
      await selectEvaluasi(res.evaluasi.id_evaluasi, 'tahap1');
    }
    showToast('success', 'Desa & Folder Drive Dibuat', 'Folder desa + 4 sub-folder PDF & kode akses desa otomatis aktif.');
  } catch (err) {
    showToast('error', 'Gagal Menambah Desa', err.message, 6000);
  } finally {
    setLoading(false);
  }
}

function openModalBuatEvaluasi(preselectIdDesa) {
  const desaList = (STATE.bootstrap && STATE.bootstrap.desa) || [];
  if (desaList.length === 0) {
    openModalTambahDesa();
    return;
  }
  const sel = document.getElementById('beIdDesa');
  sel.innerHTML = desaList.map(function (d) {
    return '<option value="' + escAttr(d.id_desa) + '">' + esc(d.nama_desa) + '</option>';
  }).join('');
  if (preselectIdDesa) sel.value = preselectIdDesa;
  document.getElementById('beTahun').value = (STATE.bootstrap.teamSettings && STATE.bootstrap.teamSettings.tahun_default) || new Date().getFullYear();
  document.getElementById('beTglBpd').value = '';
  document.getElementById('beTglTerima').value = todayIso();
  document.getElementById('beCatatan').value = '';
  openModal('modalBuatEvaluasi');
}

async function submitBuatEvaluasi(e) {
  e.preventDefault();
  setLoading(true, 'Membuat sesi evaluasi & sub-folder PDF...');
  try {
    const res = await callGas('createEvaluasi', {
      id_desa: document.getElementById('beIdDesa').value,
      jenis: document.getElementById('beJenis').value,
      tahun_anggaran: document.getElementById('beTahun').value,
      tanggal_sepakat_bpd: document.getElementById('beTglBpd').value,
      tanggal_terima_dokumen: document.getElementById('beTglTerima').value,
      catatan_umum: document.getElementById('beCatatan').value
    }, STATE.token);
    closeModal('modalBuatEvaluasi');
    STATE.bootstrap = res.data;
    populateEvalSwitcher();
    renderDashboard();
    await selectEvaluasi(res.evaluasi.id_evaluasi, 'tahap1');
    showToast('success', 'Evaluasi Baru Siap', 'Checklist dokumen, 23 butir lembar kerja & folder Drive berhasil dibuat.');
  } catch (err) {
    showToast('error', 'Gagal Membuat Evaluasi', err.message, 6000);
  } finally {
    setLoading(false);
  }
}

/* ==========================================================================
 * RENDER: TAHAP 1 — KELENGKAPAN, ADMINISTRASI & LEGALITAS
 * ========================================================================== */

function renderTahap1() {
  const container = document.getElementById('tahap1Container');
  if (!STATE.activeDetail) {
    container.innerHTML = emptyEvalStateHtml();
    return;
  }
  const d = STATE.activeDetail;
  const ev = d.evaluasi;
  const sch = ev.schedule || {};
  const stats = ev.stats;
  const kes = d.kesimpulan || {};

  const utama = d.checklist.filter(x => x.kategori === 'Utama');
  const penDesa = d.checklist.filter(x => x.kategori === 'Penunjang_Desa');
  const penTim = d.checklist.filter(x => x.kategori === 'Penunjang_Tim');

  const isLengkap = stats.status_kelengkapan === 'Lengkap';
  const editable = canEditEval(ev);
  const desaMode = isDesa();

  let timeAlertHtml = '';
  if (!isLengkap) {
    timeAlertHtml = '<div class="alert alert-warning">' +
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>' +
      '<div><strong>Status Kelengkapan: Belum Lengkap (' + stats.missing_items.length + ' PDF wajib kosong).</strong> Waktu evaluasi Kecamatan (20 hari kerja) akan <b>dihitung ulang otomatis</b> setelah seluruh PDF dokumen wajib dinyatakan lengkap.</div>' +
    '</div>';
  } else {
    timeAlertHtml = '<div class="alert alert-success">' +
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/></svg>' +
      '<div><strong>Dokumen Lengkap!</strong> Mulai hitung evaluasi: <b>' + formatDateId(sch.tanggal_mulai_hitung_eval) + '</b> &bull; Batas akhir evaluasi Kecamatan: <b>' + formatDateId(sch.tanggal_batas_evaluasi) + '</b>' +
        (sch.sisa_hari_evaluasi !== null ? ' (' + (sch.sisa_hari_evaluasi >= 0 ? 'sisa ' + sch.sisa_hari_evaluasi + ' hari' : 'lewat ' + Math.abs(sch.sisa_hari_evaluasi) + ' hari') + ')' : '') +
      '</div>' +
    '</div>';
  }

  container.innerHTML =
    buildActiveEvalBanner(ev, 1) +
    timeAlertHtml +

    // Metadata & Aturan 3 Hari BPD
    '<div class="card">' +
      '<div class="card-header">' +
        '<div><h3 class="card-title">Identitas Pengajuan &amp; Perhitungan Aturan 3 Hari BPD</h3>' +
        '<div class="card-subtitle">Status otomatis "Belum Lengkap" apabila terdapat PDF wajib yang belum diunggah</div></div>' +
        bpdRuleBadge(sch) +
      '</div>' +
      '<form class="card-body" onsubmit="saveEvalMetaForm(event)">' +
        '<div class="grid-3">' +
          '<div class="form-group"><label class="form-label">Tanggal Sepakat BPD</label><input type="date" id="metaTglBpd" class="form-control" value="' + escAttr(ev.tanggal_sepakat_bpd) + '"' + (editable ? '' : ' disabled') + '></div>' +
          '<div class="form-group"><label class="form-label">' + (desaMode ? 'Tanggal Penyampaian Dokumen' : 'Tanggal Terima di Kecamatan') + '</label><input type="date" id="metaTglTerima" class="form-control" value="' + escAttr(ev.tanggal_terima_dokumen) + '"' + (editable ? '' : ' disabled') + '></div>' +
          '<div class="form-group"><label class="form-label">Tanggal Evaluasi (Kecamatan)</label><input type="date" id="metaTglEval" class="form-control" value="' + escAttr(ev.tanggal_evaluasi) + '"' + (isKecamatan() ? '' : ' disabled') + '></div>' +
        '</div>' +
        '<div class="grid-2">' +
          '<div class="form-group"><label class="form-label">Catatan Umum Pengajuan</label><textarea id="metaCatatan" class="form-control" rows="2"' + (editable ? '' : ' disabled') + '>' + esc(ev.catatan_umum) + '</textarea></div>' +
          '<div style="background:var(--bg-subtle);border:1px solid var(--border);border-radius:10px;padding:12px 14px;font-size:12.5px;">' +
            '<div style="font-weight:700;margin-bottom:6px;">Ringkasan Kelengkapan &amp; Waktu</div>' +
            '<div>&bull; Selisih Penyampaian vs BPD: <b>' + (sch.selisih_bpd_hari !== null && sch.selisih_bpd_hari !== undefined ? sch.selisih_bpd_hari + ' hari' : 'Belum dihitung') + '</b> (batas 3 hari)</div>' +
            '<div>&bull; Dokumen Utama: <b>' + stats.doc_utama_done + '/' + stats.doc_utama_total + '</b> PDF terverifikasi</div>' +
            '<div>&bull; Dokumen Penunjang Desa: <b>' + stats.doc_penunjang_done + '/' + stats.doc_penunjang_total + '</b> PDF terverifikasi</div>' +
            '<div>&bull; Lembar Kerja (1.1–2.4.7): <b>' + stats.penilaian_pdf_done + '/' + stats.penilaian_total + '</b> PDF alat verifikasi</div>' +
          '</div>' +
        '</div>' +
        (editable ? '<div style="display:flex;justify-content:flex-end;gap:10px;"><button type="submit" class="btn btn-primary btn-sm">Simpan Tanggal &amp; Hitung Ulang</button></div>' : '') +
      '</form>' +
    '</div>' +

    // Checklist Dokumen Utama (E.1.b.1)
    buildChecklistCard('1. Dokumen Utama — Disampaikan oleh Desa (Wajib PDF)', 'a) Rancangan Perdes APB Desa yang telah disepakati BPD; dan/atau b) Rancangan Perdes Perubahan APB Desa', utama, true, '', editable, ev.jenis) +
    // Checklist Dokumen Penunjang Desa (E.1.b.2.a)
    buildChecklistCard('2.a. Dokumen Penunjang — Disampaikan oleh Desa (8 Item Resmi)', 'Wajib PDF sesuai jenis evaluasi (APBDes Murni / Perubahan APBDes)', penDesa, true, '', editable, ev.jenis) +
    // Checklist Dokumen Penunjang Tim Evaluasi (E.1.b.2.b — Read-only untuk Desa!)
    buildChecklistCard(
      '2.b. Dokumen Penunjang — Disiapkan oleh Tim Evaluasi Kecamatan (7 Regulasi)',
      'Perbup/Perda Kabupaten acuan evaluasi (otomatis terhubung ke butir 2.3.2, 2.3.5, 2.3.6 & 2.3.7)',
      penTim,
      false,
      isKecamatan() ? '<button class="btn btn-soft btn-xs" onclick="handleSyncRegulasi()">Sinkron Regulasi &amp; Lembar Kerja</button>' : '<span class="badge badge-muted">Disiapkan Tim Kecamatan</span>',
      isKecamatan(),
      ev.jenis
    ) +

    // Narasi Langkah 1-5 & Kesimpulan Administrasi (Desa hanya lihat)
    (desaMode
      ? '<div class="card"><div class="card-header"><h3 class="card-title">Lanjut Lengkapi Bukti PDF Tahap 2 atau Kirim Pengajuan</h3></div>' +
          '<div class="card-body" style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;">' +
            '<div style="font-size:13px;color:var(--text-secondary);">Pastikan seluruh Dokumen Utama &amp; Penunjang Desa yang berlaku di atas sudah berupa file <b>.pdf</b> yang valid.</div>' +
            '<div style="display:flex;gap:8px;flex-wrap:wrap;">' +
              '<button class="btn btn-outline btn-sm" onclick="navigate(\'tahap2\')">Lanjut Tahap 2: Bukti PDF &rarr;</button>' +
              (editable ? '<button class="btn btn-success btn-sm" onclick="openSubmitDesaModal()">' + (ev.status_evaluasi === 'Perlu Perbaikan' ? 'Kirim Ulang Perbaikan' : 'Kirim ke Kecamatan') + '</button>' : '') +
            '</div>' +
          '</div></div>'
      : '<div class="card">' +
          '<div class="card-header"><h3 class="card-title">Evaluasi Administrasi &amp; Legalitas — Langkah 1 s/d 5 (Tim Kecamatan)</h3></div>' +
          '<div class="card-body">' +
            '<div class="alert alert-info" style="font-size:12px;"><div><b>Fokus Penelitian (Bagian E.2.a):</b> (1) Kepatuhan kelengkapan penyampaian dokumen; (2) Kepatuhan penyajian informasi dalam Rancangan Perdes; (3) Konsistensi penggunaan dokumen &amp; informasi; (4) Kesesuaian teknis penyusunan Peraturan Desa.</div></div>' +
            '<div class="form-group">' +
              '<label class="form-label">Narasi Pelaksanaan Tahap 1 (Langkah 1 s/d 5)</label>' +
              '<textarea id="t1Narasi" class="form-control" rows="7">' + esc(kes.narasi_tahap_1 || '') + '</textarea>' +
            '</div>' +
            '<div class="form-group">' +
              '<label class="form-label">Kesimpulan penilaian aspek Administrasi dan Legalitas:</label>' +
              '<textarea id="t1KesimpulanAdmin" class="form-control" rows="3" placeholder="Tuliskan kesimpulan pemeriksaan kelengkapan, administrasi, legalitas, dan tenggat waktu 3 hari BPD...">' + esc(kes.kesimpulan_admin_legalitas || '') + '</textarea>' +
            '</div>' +
            '<div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;">' +
              '<button class="btn btn-outline btn-sm" onclick="saveNarasiTahap1()">Simpan Narasi &amp; Kesimpulan Tahap 1</button>' +
              '<button class="btn btn-primary btn-sm" onclick="navigate(\'tahap2\')">Lanjut ke Tahap 2: Lembar Kerja &rarr;</button>' +
            '</div>' +
          '</div>' +
        '</div>');
}

function buildChecklistCard(title, subtitle, items, allowException, headerActionHtml, canEditRow, jenisEval) {
  const editable = canEditRow !== false;
  const rowsHtml = items.map(function (it) {
    const isApp = it.is_applicable !== false;
    const scopeNote = !isApp
      ? '<div style="margin-top:4px;"><span class="badge badge-muted">Khusus ' + esc(it.berlaku_untuk) + ' (Opsional)</span></div>'
      : (it.berlaku_untuk && it.berlaku_untuk !== 'ALL'
          ? '<div style="margin-top:4px;"><span class="badge badge-info">Wajib ' + esc(it.berlaku_untuk) + '</span></div>'
          : '');
    const sug = it.kode_item + '_' + it.nama_dokumen.replace(/[^a-zA-Z0-9]+/g, '_').slice(0, 40) + '.pdf';
    const idSafe = escAttr(it.id_eval_doc);
    return '<tr' + (!isApp ? ' style="opacity:0.68;"' : '') + '>' +
      '<td><span class="badge ' + (isApp ? 'badge-primary' : 'badge-muted') + '">' + esc(it.kode_item) + '</span></td>' +
      '<td style="min-width:220px;"><b>' + esc(it.nama_dokumen) + '</b>' + scopeNote + '</td>' +
      '<td style="min-width:165px;">' +
        (editable
          ? '<input type="text" class="form-control" style="margin-bottom:5px;padding:5px 8px;" id="chk_no_' + idSafe + '" value="' + escAttr(it.nomor_dokumen) + '" placeholder="Nomor dokumen">' +
            '<input type="date" class="form-control" style="padding:5px 8px;" id="chk_dt_' + idSafe + '" value="' + escAttr(it.tanggal_dokumen) + '">'
          : '<div>' + esc(it.nomor_dokumen || '-') + '</div><div style="font-size:11.5px;color:var(--text-muted);">' + formatDateId(it.tanggal_dokumen) + '</div>') +
      '</td>' +
      '<td style="min-width:105px;">' +
        (editable
          ? '<select class="form-control" style="padding:5px 8px;" id="chk_lp_' + idSafe + '">' +
              '<option value="Belum"' + (it.lampiran_lengkap === 'Belum' ? ' selected' : '') + '>Belum</option>' +
              '<option value="Ya"' + (it.lampiran_lengkap === 'Ya' ? ' selected' : '') + '>Ya</option>' +
              '<option value="Nihil"' + (it.lampiran_lengkap === 'Nihil' ? ' selected' : '') + '>Nihil</option>' +
            '</select>'
          : '<span class="badge badge-muted">' + esc(it.lampiran_lengkap || '-') + '</span>') +
      '</td>' +
      '<td>' + (!isApp && !it.pdf_file_id
        ? '<div class="locked-chip" style="text-align:center;">Tidak berlaku untuk ' + esc(jenisEval || 'jenis ini') + '</div>' +
          (editable ? '<div class="pdf-actions" style="margin-top:4px;"><button type="button" class="btn btn-outline btn-xs" onclick="openUploadModal(\'checklist\',\'' + jsArg(it.id_eval_doc) + '\',\'' + jsArg(it.kode_item + ' — ' + it.nama_dokumen) + '\',\'' + jsArg(sug) + '\')">Unggah Opsional</button></div>' : '')
        : buildPdfSlotHtml(it, 'checklist', it.id_eval_doc, it.kode_item + ' — ' + it.nama_dokumen, sug, allowException && isApp, editable)) +
      '</td>' +
      '<td style="min-width:155px;">' + (editable
        ? '<textarea class="form-control" rows="2" id="chk_ct_' + idSafe + '" placeholder="Catatan...">' + esc(it.catatan) + '</textarea>'
        : '<div style="font-size:12px;">' + esc(it.catatan || '-') + '</div>') +
      '</td>' +
      '<td>' + (editable ? '<button class="btn btn-outline btn-xs" onclick="saveChecklistMeta(\'' + jsArg(it.id_eval_doc) + '\', false)">Simpan</button>' : '<span class="badge badge-muted">Terkunci</span>') + '</td>' +
    '</tr>';
  }).join('');

  return '<div class="card">' +
    '<div class="card-header">' +
      '<div><h3 class="card-title">' + esc(title) + '</h3><div class="card-subtitle">' + esc(subtitle) + '</div></div>' +
      (headerActionHtml || '') +
    '</div>' +
    '<div class="table-wrap">' +
      '<table class="data-table">' +
        '<thead><tr><th>Kode</th><th>Nama Dokumen</th><th>Nomor &amp; Tanggal</th><th>Lampiran</th><th>File PDF Alat Verifikasi</th><th>Catatan</th><th>Aksi</th></tr></thead>' +
        '<tbody>' + rowsHtml + '</tbody>' +
      '</table>' +
    '</div>' +
  '</div>';
}

async function saveEvalMetaForm(e) {
  e.preventDefault();
  setLoading(true, 'Menyimpan metadata & menghitung ulang aturan 3 hari...');
  try {
    const res = await callGas('updateEvaluasiMeta', {
      id_evaluasi: STATE.activeEvalId,
      tanggal_sepakat_bpd: document.getElementById('metaTglBpd').value,
      tanggal_terima_dokumen: document.getElementById('metaTglTerima').value,
      tanggal_evaluasi: document.getElementById('metaTglEval').value,
      catatan_umum: document.getElementById('metaCatatan').value
    }, STATE.token);
    STATE.activeDetail = res.detail;
    await refreshBootstrapQuiet();
    renderAllChromeBadges();
    renderActiveEvalViews();
    showToast('success', 'Tersimpan', 'Tanggal & kalkulasi aturan 3 hari BPD berhasil diperbarui.');
  } catch (err) {
    showToast('error', 'Gagal Menyimpan', err.message);
  } finally {
    setLoading(false);
  }
}

async function saveChecklistMeta(idDoc, isGlobalReg) {
  const prefix = isGlobalReg ? 'reg_' : 'chk_';
  const payload = {
    id_eval_doc: idDoc,
    nomor_dokumen: document.getElementById(prefix + 'no_' + idDoc).value,
    tanggal_dokumen: document.getElementById(prefix + 'dt_' + idDoc).value,
    catatan: document.getElementById(prefix + 'ct_' + idDoc).value
  };
  if (!isGlobalReg) {
    payload.lampiran_lengkap = document.getElementById('chk_lp_' + idDoc).value;
  }
  setLoading(true, 'Menyimpan detail dokumen...');
  try {
    const res = await callGas('saveChecklistItem', payload, STATE.token);
    if (isGlobalReg && res.regulasiTim) {
      STATE.bootstrap.regulasiTim = res.regulasiTim;
      renderDesaView();
      renderDashboard();
    } else if (res.detail) {
      STATE.activeDetail = res.detail;
      await refreshBootstrapQuiet();
      renderAllChromeBadges();
      renderActiveEvalViews();
    }
    showToast('success', 'Tersimpan', 'Metadata dokumen checklist berhasil diperbarui.');
  } catch (err) {
    showToast('error', 'Gagal Menyimpan', err.message);
  } finally {
    setLoading(false);
  }
}

async function handleSyncRegulasi() {
  setLoading(true, 'Menyinkronkan PDF regulasi Tim Evaluasi...');
  try {
    const res = await callGas('syncRegulasiToEvaluasi', STATE.activeEvalId, STATE.token);
    STATE.activeDetail = res.detail;
    renderActiveEvalViews();
    showToast('success', 'Sinkronisasi Selesai', res.synced + ' dokumen regulasi PDF berhasil disinkronkan.');
  } catch (err) {
    showToast('error', 'Gagal Sinkronisasi', err.message);
  } finally {
    setLoading(false);
  }
}

async function saveNarasiTahap1() {
  const d = STATE.activeDetail;
  const k = d.kesimpulan || {};
  setLoading(true, 'Menyimpan narasi & kesimpulan Tahap 1...');
  try {
    const res = await callGas('saveKesimpulanPengesahan', {
      id_evaluasi: STATE.activeEvalId,
      narasi_tahap_1: document.getElementById('t1Narasi').value,
      kesimpulan_admin_legalitas: document.getElementById('t1KesimpulanAdmin').value,
      kesimpulan_kebijakan_struktur: k.kesimpulan_kebijakan_struktur || '',
      hasil_evaluasi: k.hasil_evaluasi || '',
      tanggal_evaluasi: k.tanggal_evaluasi || d.evaluasi.tanggal_evaluasi || todayIso(),
      nama_ketua_tim: k.nama_ketua_tim || d.evaluasi.ketua_tim,
      jabatan_ketua_tim: k.jabatan_ketua_tim || (STATE.bootstrap.teamSettings.jabatan_ketua || ''),
      tanda_tangan_ref: k.tanda_tangan_ref || ''
    }, STATE.token);
    if (res.ok) {
      STATE.activeDetail = res.detail;
      if (res.bootstrap) STATE.bootstrap = res.bootstrap;
      renderDashboard();
      renderActiveEvalViews();
      showToast('success', 'Tersimpan', 'Narasi Langkah 1–4 & Kesimpulan Administrasi tersimpan.');
    }
  } catch (err) {
    showToast('error', 'Gagal Menyimpan', err.message);
  } finally {
    setLoading(false);
  }
}

/* ==========================================================================
 * RENDER: TAHAP 2 — LEMBAR KERJA EVALUASI (1.1–1.3 & 2.1.1–2.4.7)
 * ========================================================================== */

const OFFICIAL_PENILAIAN_TEMPLATES = [
  { bagian: '1_Administrasi_Legalitas', sub: '1. Aspek Administrasi dan Legalitas', kode: '1.1', aspek: 'Apakah semua dokumen evaluasi telah diterima dari Desa secara lengkap', alat_verifikasi_wajib: 'Rekap kelengkapan Dokumen Utama & Penunjang yang disampaikan Desa (PDF Tanda Terima / Pengantar)', keterangan_standar: 'Diperiksa dari kelengkapan checklist Dokumen Utama dan Dokumen Penunjang Desa.', sumber_input: 'Desa', berlaku_untuk: 'ALL', ref_regulasi: '' },
  { bagian: '1_Administrasi_Legalitas', sub: '1. Aspek Administrasi dan Legalitas', kode: '1.2', aspek: 'Apakah pengajuan Rancangan Perdes tentang APB Desa atau Rancangan Perdes tentang Perubahan APB Desa dilakukan tepat waktu', alat_verifikasi_wajib: 'Keputusan hasil Musyawarah BPD Pembahasan dan Penyepakatan Perdes tentang APB Desa/Perubahan APB Desa (lihat tanggal keputusan)', keterangan_standar: 'Berdasarkan aturan, 3 hari setelah disepakati bersama. Perdes tentang APB Desa/Perdes tentang Perubahan APB Desa harus diajukan kepada Bupati/Walikota atau camat untuk dievaluasi.', sumber_input: 'Desa', berlaku_untuk: 'ALL', ref_regulasi: '' },
  { bagian: '1_Administrasi_Legalitas', sub: '1. Aspek Administrasi dan Legalitas', kode: '1.3', aspek: 'Apakah BPD telah menyepakati Rancangan Perdes tentang APB Desa/Rancangan Perdes tentang Perubahan APB Desa', alat_verifikasi_wajib: 'Keputusan hasil Musyawarah BPD Pembahasan dan Penyepakatan Perdes tentang APB Desa/Perubahan APB Desa', keterangan_standar: 'Berdasarkan Permendagri mengenai BPD.', sumber_input: 'Desa', berlaku_untuk: 'ALL', ref_regulasi: '' },

  { bagian: '2_Kebijakan_Struktur', sub: '2.1 Umum', kode: '2.1.1', aspek: 'Apakah Rancangan Perdes tentang APBDes/Perubahan APB Desa disusun berdasarkan RKPDesa/RKPDesa Perubahan tahun berkenaan', alat_verifikasi_wajib: 'RKP Desa atau RKP Perubahan tahun berkenaan', keterangan_standar: '', sumber_input: 'Desa', berlaku_untuk: 'ALL', ref_regulasi: '' },
  { bagian: '2_Kebijakan_Struktur', sub: '2.1 Umum', kode: '2.1.2', aspek: 'Apakah penempatan pos Pendapatan telah sesuai dengan peraturan Perundang-undangan', alat_verifikasi_wajib: 'Lampiran pos Pendapatan pada Rancangan Perdes APBDes/Perubahan (PDF)', keterangan_standar: '', sumber_input: 'Desa', berlaku_untuk: 'ALL', ref_regulasi: '' },

  { bagian: '2_Kebijakan_Struktur', sub: '2.2 Pendapatan', kode: '2.2.1', aspek: 'Apakah estimasi pendapatan rasional dan realistis', alat_verifikasi_wajib: 'Rincian estimasi Pendapatan pada Rancangan Perdes APBDes/Perubahan (PDF)', keterangan_standar: '', sumber_input: 'Desa', berlaku_untuk: 'ALL', ref_regulasi: '' },
  { bagian: '2_Kebijakan_Struktur', sub: '2.2 Pendapatan', kode: '2.2.2', aspek: 'Apakah estimasi pendapatan Desa yang bersumber dari Pendapatan Asli Desa rasional dan realistis, serta didapatkan secara legal dan telah diatur dalam Peraturan Desa', alat_verifikasi_wajib: 'Perdes terkait PADesa (misal: Perdes tentang Pungutan, dll)', keterangan_standar: '', sumber_input: 'Desa', berlaku_untuk: 'ALL', ref_regulasi: '' },
  { bagian: '2_Kebijakan_Struktur', sub: '2.2 Pendapatan', kode: '2.2.3', aspek: 'Apakah estimasi pendapatan Desa yang bersumber dari Dana Transfer rasional dan realistis', alat_verifikasi_wajib: 'Bukti pagu / rincian Dana Transfer (DD, ADD, PBH, Bantuan Keuangan) dalam PDF', keterangan_standar: '', sumber_input: 'Desa', berlaku_untuk: 'ALL', ref_regulasi: '' },

  { bagian: '2_Kebijakan_Struktur', sub: '2.3 Belanja', kode: '2.3.1', aspek: 'Apakah penempatan pos Belanja telah sesuai dengan peraturan Perundang-undangan', alat_verifikasi_wajib: 'Lampiran pos Belanja pada Rancangan Perdes APBDes/Perubahan (PDF)', keterangan_standar: '', sumber_input: 'Desa', berlaku_untuk: 'ALL', ref_regulasi: '' },
  { bagian: '2_Kebijakan_Struktur', sub: '2.3 Belanja', kode: '2.3.2', aspek: 'Semua kegiatan Belanja Desa telah sesuai dengan Kewenangan Desa', alat_verifikasi_wajib: 'Perbup tentang Daftar Inventaris Kewenangan Desa', keterangan_standar: 'Otomatis merujuk PDF regulasi Tim Evaluasi (PT2).', sumber_input: 'Tim Evaluasi', berlaku_untuk: 'ALL', ref_regulasi: 'PT2' },
  { bagian: '2_Kebijakan_Struktur', sub: '2.3 Belanja', kode: '2.3.3', aspek: 'Apakah ada program/kegiatan yang dilakukan lebih dari 1 (satu) tahun anggaran (multiyears)', alat_verifikasi_wajib: 'Daftar / Dokumen Kegiatan Multiyears atau Surat Keterangan Nihil (PDF)', keterangan_standar: '', sumber_input: 'Desa', berlaku_untuk: 'ALL', ref_regulasi: '' },
  { bagian: '2_Kebijakan_Struktur', sub: '2.3 Belanja', kode: '2.3.4', aspek: 'Apakah Belanja Desa yang ditetapkan dalam APB Desa paling banyak 30% dipergunakan untuk: 1. siltap dan tunjangan Kades dan perangkat Desa; 2. operasional Pemerintahan Desa; 3. tunjangan dan operasional BPD; 4. insentif rukun tetangga', alat_verifikasi_wajib: 'Kertas kerja perhitungan batas maksimal 30% Belanja Desa (PDF)', keterangan_standar: 'Hitung proporsi total 4 komponen terhadap total Belanja APB Desa (maks. 30%).', sumber_input: 'Desa', berlaku_untuk: 'ALL', ref_regulasi: '' },
  { bagian: '2_Kebijakan_Struktur', sub: '2.3 Belanja', kode: '2.3.5', aspek: 'Siltap, tunjangan dan operasional untuk Kepala Desa dan Perangkat Desa sesuai yang ditetapkan dalam peraturan Bupati.', alat_verifikasi_wajib: 'Peraturan Bupati tentang ADD atau Perbup tentang Penetapan Siltap Kepala Desa dan Perangkat Desa', keterangan_standar: 'Otomatis merujuk PDF regulasi Tim Evaluasi (PT5).', sumber_input: 'Tim Evaluasi', berlaku_untuk: 'ALL', ref_regulasi: 'PT5' },
  { bagian: '2_Kebijakan_Struktur', sub: '2.3 Belanja', kode: '2.3.6', aspek: 'Besaran Tunjangan dan Operasional untuk Anggota BPD, serta insentif RT dianggarkan sesuai yang ditetapkan dalam peraturan Bupati.', alat_verifikasi_wajib: 'Peraturan Bupati tentang ADD atau Perbup tentang Penetapan Siltap Kepala Desa dan Perangkat Desa', keterangan_standar: 'Otomatis merujuk PDF regulasi Tim Evaluasi (PT5).', sumber_input: 'Tim Evaluasi', berlaku_untuk: 'ALL', ref_regulasi: 'PT5' },
  { bagian: '2_Kebijakan_Struktur', sub: '2.3 Belanja', kode: '2.3.7', aspek: 'Alokasi belanja dengan output yang akan dihasilkan logis karena telah memperhitungkan tingkat kemahalan dan geografis (Standar Harga)', alat_verifikasi_wajib: 'Standar Harga yang ditetapkan Kabupaten', keterangan_standar: 'Otomatis merujuk PDF regulasi Tim Evaluasi (PT6).', sumber_input: 'Tim Evaluasi', berlaku_untuk: 'ALL', ref_regulasi: 'PT6' },

  { bagian: '2_Kebijakan_Struktur', sub: '2.4 Pembiayaan', kode: '2.4.1', aspek: 'Apakah penempatan pos Pembiayaan telah sesuai dengan peraturan Perundang-undangan', alat_verifikasi_wajib: 'Lampiran pos Pembiayaan pada Rancangan Perdes APBDes/Perubahan (PDF)', keterangan_standar: '', sumber_input: 'Desa', berlaku_untuk: 'ALL', ref_regulasi: '' },
  { bagian: '2_Kebijakan_Struktur', sub: '2.4 Pembiayaan', kode: '2.4.2', aspek: 'Apakah ada pos pengeluaran pembiayaan untuk pembentukan Dana Cadangan', alat_verifikasi_wajib: 'Rincian pos pengeluaran pembiayaan / keterangan ada atau nihil (PDF)', keterangan_standar: '', sumber_input: 'Desa', berlaku_untuk: 'ALL', ref_regulasi: '' },
  { bagian: '2_Kebijakan_Struktur', sub: '2.4 Pembiayaan', kode: '2.4.3', aspek: 'Apakah Pembentukan Dana Cadangan telah ditetapkan dengan Peraturan Desa', alat_verifikasi_wajib: 'Peraturan Desa tentang Dana Cadangan', keterangan_standar: 'Apabila tidak membentuk Dana Cadangan, beri alasan pengecualian resmi atau surat nihil.', sumber_input: 'Desa', berlaku_untuk: 'ALL', ref_regulasi: '' },
  { bagian: '2_Kebijakan_Struktur', sub: '2.4 Pembiayaan', kode: '2.4.4', aspek: 'Apakah ada pos pengeluaran pembiayaan untuk penyertaan modal pada BUMDes', alat_verifikasi_wajib: 'Rincian pos penyertaan modal BUMDes / keterangan ada atau nihil (PDF)', keterangan_standar: '', sumber_input: 'Desa', berlaku_untuk: 'ALL', ref_regulasi: '' },
  { bagian: '2_Kebijakan_Struktur', sub: '2.4 Pembiayaan', kode: '2.4.5', aspek: 'Apakah penyertaan modal pada BUMDes, telah sesuai dengan peraturan perundang-undangan dan ditetapkan melalui Peraturan Desa dan memenuhi nilai kelayakan usaha', alat_verifikasi_wajib: 'Peraturan Desa tentang Pembentukan BUMDes dan hasil analisa kelayakan usaha', keterangan_standar: 'Apabila tidak ada penyertaan modal BUMDes tahun ini, beri alasan pengecualian resmi atau surat nihil.', sumber_input: 'Desa', berlaku_untuk: 'ALL', ref_regulasi: '' },
  { bagian: '2_Kebijakan_Struktur', sub: '2.4 Pembiayaan', kode: '2.4.6', aspek: 'Pada evaluasi Perubahan APB Desa, pada pos penerimaan pembiayaan terdapat SiLPA tahun anggaran sebelumnya', alat_verifikasi_wajib: 'Lampiran pos penerimaan pembiayaan SiLPA & LRA/LPPDes tahun sebelumnya (PDF)', keterangan_standar: 'Khusus evaluasi Perubahan APB Desa.', sumber_input: 'Desa', berlaku_untuk: 'Perubahan APBDes', ref_regulasi: '' },
  { bagian: '2_Kebijakan_Struktur', sub: '2.4 Pembiayaan', kode: '2.4.7', aspek: 'Pada evaluasi Perubahan APB Desa, apakah SiLPA tahun sebelumnya telah digunakan seluruhnya.', alat_verifikasi_wajib: 'Kertas kerja penggunaan seluruh SiLPA pada Perubahan APB Desa (PDF)', keterangan_standar: 'Khusus evaluasi Perubahan APB Desa.', sumber_input: 'Desa', berlaku_untuk: 'Perubahan APBDes', ref_regulasi: '' }
];

const OFFICIAL_PENILAIAN_MAP = {};
OFFICIAL_PENILAIAN_TEMPLATES.forEach(function (tpl, idx) {
  OFFICIAL_PENILAIAN_MAP[tpl.kode] = Object.assign({ _order: idx }, tpl);
});

function recoverPenilaianKodeClient(row) {
  const rawKode = String(row && row.kode !== null && row.kode !== undefined ? row.kode : '').trim();
  if (Object.prototype.hasOwnProperty.call(OFFICIAL_PENILAIAN_MAP, rawKode)) return rawKode;
  const idPen = String(row && row.id_penilaian ? row.id_penilaian : '').trim();
  const usIdx = idPen.lastIndexOf('_');
  if (usIdx !== -1) {
    const suffix = idPen.slice(usIdx + 1).trim();
    if (Object.prototype.hasOwnProperty.call(OFFICIAL_PENILAIAN_MAP, suffix)) return suffix;
  }
  return rawKode;
}

function isItemApplicableClient(berlakuUntuk, jenisEvaluasi) {
  const scope = String(berlakuUntuk || 'ALL').trim();
  if (!scope || scope === 'ALL') return true;
  const isPerubahan = String(jenisEvaluasi || '').toLowerCase().indexOf('perubahan') !== -1;
  if (scope === 'Perubahan APBDes') return isPerubahan;
  if (scope === 'APBDes') return !isPerubahan;
  return true;
}

/**
 * Menormalkan baris Lembar Kerja agar kebal terhadap konversi otomatis
 * Google Sheets (mis. "2.1.1" -> Date "2001-01-02" atau "1.1" -> Number)
 * serta memastikan seluruh 22 butir Template 1 & 2 selalu tampil urut.
 */
function normalizePenilaianRows(rawRows, jenisEvaluasi, idEvaluasi) {
  const rows = Array.isArray(rawRows) ? rawRows : [];
  const presentMap = {};
  let recoveredCount = 0;
  const normalized = [];

  rows.forEach(function (r) {
    const rawKode = String(r && r.kode !== null && r.kode !== undefined ? r.kode : '').trim();
    const kode = recoverPenilaianKodeClient(r);
    if (kode && rawKode !== kode) recoveredCount++;
    const tpl = OFFICIAL_PENILAIAN_MAP[kode] || null;
    const berlaku = (r && r.berlaku_untuk) || (tpl && tpl.berlaku_untuk) || 'ALL';
    const item = Object.assign({}, r, {
      kode: kode,
      bagian: (tpl && tpl.bagian) || (r && r.bagian) || '2_Kebijakan_Struktur',
      sub: (tpl && tpl.sub) || (r && r.sub) || ((r && r.bagian === '1_Administrasi_Legalitas') ? '1. Aspek Administrasi dan Legalitas' : '2. Aspek Kebijakan dan Struktur'),
      aspek: (r && r.aspek) || (tpl && tpl.aspek) || '',
      alat_verifikasi_wajib: (r && r.alat_verifikasi_wajib) || (tpl && tpl.alat_verifikasi_wajib) || '',
      keterangan_standar: (r && r.keterangan_standar) || (tpl && tpl.keterangan_standar) || '',
      sumber_input: (r && r.sumber_input) || (tpl && tpl.sumber_input) || 'Desa',
      berlaku_untuk: berlaku,
      ref_regulasi: (r && r.ref_regulasi) || (tpl && tpl.ref_regulasi) || '',
      is_applicable: isItemApplicableClient(berlaku, jenisEvaluasi),
      _order: tpl ? tpl._order : 999
    });
    if (kode && Object.prototype.hasOwnProperty.call(OFFICIAL_PENILAIAN_MAP, kode)) {
      presentMap[kode] = true;
    }
    normalized.push(item);
  });

  let missingTemplateCount = 0;
  OFFICIAL_PENILAIAN_TEMPLATES.forEach(function (tpl, idx) {
    if (!presentMap[tpl.kode]) {
      missingTemplateCount++;
      normalized.push(Object.assign({}, tpl, {
        id_penilaian: (idEvaluasi || 'TPL') + '_' + tpl.kode,
        id_evaluasi: idEvaluasi || '',
        kesesuaian: '',
        pdf_file_id: '',
        pdf_file_url: '',
        pdf_nama_file: '',
        pdf_uploaded_at: '',
        keterangan: '',
        pdf_size_bytes: 0,
        pengecualian_alasan: '',
        riwayat_revisi: [],
        is_applicable: isItemApplicableClient(tpl.berlaku_untuk, jenisEvaluasi),
        _isPlaceholder: true,
        _order: idx
      }));
    }
  });

  normalized.sort(function (a, b) { return a._order - b._order; });
  return {
    rows: normalized,
    recoveredCount: recoveredCount,
    missingTemplateCount: missingTemplateCount
  };
}

function setTahap2Filter(val) {
  STATE.tahap2Filter = val;
  renderTahap2();
}

function setYnValue(idPen, val) {
  const p = STATE.activeDetail.penilaian.find(x => x.id_penilaian === idPen);
  if (!p) return;
  p.kesesuaian = p.kesesuaian === val ? '' : val;
  STATE.dirtyPenilaian[idPen] = {
    id_penilaian: idPen,
    kesesuaian: p.kesesuaian,
    keterangan: p.keterangan
  };
  const yesBtn = document.getElementById('yn_y_' + idPen);
  const noBtn = document.getElementById('yn_n_' + idPen);
  if (yesBtn && noBtn) {
    yesBtn.className = 'yn-btn' + (p.kesesuaian === 'Ya' ? ' active-yes' : '');
    noBtn.className = 'yn-btn' + (p.kesesuaian === 'Tidak' ? ' active-no' : '');
  }
  updateDirtyButtonLabel();
}

function onKetPenChange(idPen, val) {
  const p = STATE.activeDetail.penilaian.find(x => x.id_penilaian === idPen);
  if (!p) return;
  p.keterangan = val;
  STATE.dirtyPenilaian[idPen] = {
    id_penilaian: idPen,
    kesesuaian: p.kesesuaian,
    keterangan: val
  };
  updateDirtyButtonLabel();
}

function updateDirtyButtonLabel() {
  const count = Object.keys(STATE.dirtyPenilaian).length;
  const btn = document.getElementById('btnSaveBatchPenilaian');
  if (btn) {
    btn.textContent = count > 0
      ? 'Simpan ' + count + ' Perubahan Lembar Kerja'
      : 'Simpan Semua Lembar Kerja';
  }
}

async function saveBatchPenilaian() {
  const items = Object.keys(STATE.dirtyPenilaian).map(k => STATE.dirtyPenilaian[k]);
  if (items.length === 0) {
    showToast('info', 'Tidak Ada Perubahan', 'Semua butir penilaian sudah tersimpan.');
    return;
  }
  setLoading(true, 'Menyimpan ' + items.length + ' perubahan Lembar Kerja...');
  try {
    const res = await callGas('savePenilaianBatch', STATE.activeEvalId, items, STATE.token);
    STATE.activeDetail = res.detail;
    STATE.dirtyPenilaian = {};
    await refreshBootstrapQuiet();
    renderAllChromeBadges();
    renderActiveEvalViews();
    showToast('success', 'Lembar Kerja Tersimpan', items.length + ' butir penilaian berhasil disimpan ke database.');
  } catch (err) {
    showToast('error', 'Gagal Menyimpan', err.message);
  } finally {
    setLoading(false);
  }
}

function renderTahap2() {
  const container = document.getElementById('tahap2Container');
  if (!STATE.activeDetail) {
    container.innerHTML = emptyEvalStateHtml();
    return;
  }
  const d = STATE.activeDetail;
  const ev = d.evaluasi;
  const stats = ev.stats;
  const kes = d.kesimpulan || {};
  const flt = STATE.tahap2Filter;

  const normResult = normalizePenilaianRows(d.penilaian, ev.jenis, ev.id_evaluasi);
  const allPen = normResult.rows;

  const counts = {
    all: allPen.length,
    bag1: allPen.filter(p => p.bagian === '1_Administrasi_Legalitas').length,
    '2.1': allPen.filter(p => String(p.kode || '').indexOf('2.1.') === 0).length,
    '2.2': allPen.filter(p => String(p.kode || '').indexOf('2.2.') === 0).length,
    '2.3': allPen.filter(p => String(p.kode || '').indexOf('2.3.') === 0).length,
    '2.4': allPen.filter(p => String(p.kode || '').indexOf('2.4.') === 0).length,
    missing_pdf: allPen.filter(p => p.is_applicable !== false && !p.pdf_file_id && !(p.pengecualian_alasan && p.pengecualian_alasan.length >= 10)).length,
    unassessed: allPen.filter(p => p.is_applicable !== false && p.kesesuaian !== 'Ya' && p.kesesuaian !== 'Tidak').length
  };

  const filtered = allPen.filter(function (p) {
    const kodeStr = String(p.kode || '').trim();
    if (flt === 'bag1') return p.bagian === '1_Administrasi_Legalitas';
    if (flt === '2.1') return kodeStr.indexOf('2.1.') === 0;
    if (flt === '2.2') return kodeStr.indexOf('2.2.') === 0;
    if (flt === '2.3') return kodeStr.indexOf('2.3.') === 0;
    if (flt === '2.4') return kodeStr.indexOf('2.4.') === 0;
    if (flt === 'missing_pdf') return p.is_applicable !== false && !p.pdf_file_id && !(p.pengecualian_alasan && p.pengecualian_alasan.length >= 10);
    if (flt === 'unassessed') return p.is_applicable !== false && p.kesesuaian !== 'Ya' && p.kesesuaian !== 'Tidak';
    return true;
  });

  let lastSub = '';
  const desaMode = isDesa();
  const editable = canEditEval(ev);
  const rowsHtml = filtered.length === 0
    ? '<tr><td colspan="5" style="text-align:center;padding:24px;color:var(--text-muted);">Tidak ada butir pada filter ini.</td></tr>'
    : filtered.map(function (p) {
        let headerRow = '';
        if (p.sub !== lastSub) {
          lastSub = p.sub;
          headerRow = '<tr class="sub-header-row"><td colspan="5">' + esc(p.sub) + '</td></tr>';
        }
        const kodeStr = String(p.kode || '').trim();
        const alatStr = String(p.alat_verifikasi_wajib || '');
        const sug = kodeStr + '_' + alatStr.replace(/[^a-zA-Z0-9]+/g, '_').slice(0, 40) + '.pdf';
        const idSafe = escAttr(p.id_penilaian);
        const isPlaceholder = Boolean(p._isPlaceholder);
        const isTimOwned = p.sumber_input === 'Tim Evaluasi';
        const isApp = p.is_applicable !== false;
        const canUploadHere = editable && !isPlaceholder && (!desaMode || !isTimOwned);
        const ownerBadge = isTimOwned
          ? '<span class="badge badge-success" style="margin-left:4px;">Tim Kec. (' + esc(p.ref_regulasi || 'Regulasi') + ')</span>'
          : '<span class="badge badge-info" style="margin-left:4px;">Input Desa</span>';
        const scopeBadge = !isApp ? ' <span class="badge badge-muted">Khusus ' + esc(p.berlaku_untuk) + '</span>' : '';
        const aspectHtml = kodeStr === '2.3.4'
          ? 'Apakah Belanja Desa yang ditetapkan dalam APB Desa paling banyak 30% dipergunakan untuk:' +
            '<ol style="margin:4px 0 0 18px;padding:0;font-weight:500;">' +
              '<li>siltap dan tunjangan Kades dan perangkat Desa;</li>' +
              '<li>operasional Pemerintahan Desa;</li>' +
              '<li>tunjangan dan operasional BPD;</li>' +
              '<li>insentif rukun tetangga</li>' +
            '</ol>'
          : esc(p.aspek);

        const kesCell = isPlaceholder
          ? '<span class="badge badge-warning">Perlu Sinkron</span>'
          : (desaMode
              ? (p.kesesuaian === 'Ya'
                  ? '<span class="badge badge-success">Sesuai (Ya)</span>'
                  : p.kesesuaian === 'Tidak'
                    ? '<span class="badge badge-danger">Tidak Sesuai</span>'
                    : '<span class="badge badge-muted">' + (isApp ? 'Menunggu' : 'Opsional') + '</span>')
              : '<div class="yn-group">' +
                  '<button type="button" id="yn_y_' + idSafe + '" class="yn-btn ' + (p.kesesuaian === 'Ya' ? 'active-yes' : '') + '" onclick="setYnValue(\'' + idSafe + '\',\'Ya\')">Ya</button>' +
                  '<button type="button" id="yn_n_' + idSafe + '" class="yn-btn ' + (p.kesesuaian === 'Tidak' ? 'active-no' : '') + '" onclick="setYnValue(\'' + idSafe + '\',\'Tidak\')">Tidak</button>' +
                '</div>');

        const pdfHtml = isPlaceholder
          ? '<div class="locked-chip" style="text-align:center;">Menunggu sinkronisasi baris sheet (perbarui <code>Code.gs</code>)</div>'
          : ((!isApp && !p.pdf_file_id)
              ? '<div class="locked-chip" style="text-align:center;">Tidak wajib (Khusus Perubahan APBDes)</div>' +
                (canUploadHere ? '<div class="pdf-actions" style="margin-top:4px;"><button type="button" class="btn btn-outline btn-xs" onclick="openUploadModal(\'penilaian\',\'' + jsArg(p.id_penilaian) + '\',\'' + jsArg(kodeStr + ' — ' + alatStr) + '\',\'' + jsArg(sug) + '\')">Unggah Opsional</button></div>' : '')
              : buildPdfSlotHtml(p, 'penilaian', p.id_penilaian, kodeStr + ' — ' + alatStr, sug, true, canUploadHere));

        return headerRow +
          '<tr' + (!isApp ? ' style="opacity:0.7;"' : '') + '>' +
            '<td style="width:68px;"><span class="badge ' + (isApp ? 'badge-primary' : 'badge-muted') + '">' + esc(kodeStr) + '</span></td>' +
            '<td style="min-width:270px;">' +
              '<div style="font-weight:600;line-height:1.4;">' + aspectHtml + '</div>' +
              '<div style="font-size:11.5px;color:var(--text-muted);margin-top:5px;"><b>Alat Verifikasi:</b> ' + esc(alatStr) + ownerBadge + scopeBadge + '</div>' +
              (p.keterangan_standar ? '<div style="font-size:11px;color:var(--primary);margin-top:3px;"><i>Panduan: ' + esc(p.keterangan_standar) + '</i></div>' : '') +
            '</td>' +
            '<td style="width:128px;">' + kesCell + '</td>' +
            '<td>' + pdfHtml + '</td>' +
            '<td style="min-width:190px;">' +
              (editable && !isPlaceholder
                ? '<textarea class="form-control" rows="3" placeholder="' + (desaMode ? (isTimOwned ? 'Regulasi disiapkan Kecamatan...' : 'Tanggapan / keterangan bukti desa...') : 'Catatan temuan / keterangan resmi...') + '" oninput="onKetPenChange(\'' + idSafe + '\', this.value)">' + esc(p.keterangan) + '</textarea>'
                : '<div style="font-size:12.5px;">' + esc(p.keterangan || '-') + '</div>') +
            '</td>' +
          '</tr>';
      }).join('');

  const syncNotice = (normResult.recoveredCount > 0 || normResult.missingTemplateCount > 0)
    ? '<div class="alert alert-info">' +
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/></svg>' +
        '<div><strong>Penyesuaian Otomatis Template 1 &amp; 2:</strong> ' +
        (normResult.recoveredCount > 0 ? normResult.recoveredCount + ' kode butir (yang terkonversi format tanggal/angka oleh Google Sheets) telah dipulihkan otomatis. ' : '') +
        (normResult.missingTemplateCount > 0 ? normResult.missingTemplateCount + ' butir Template 1 &amp; 2 belum tersimpan di sheet. ' : '') +
        'Pastikan <code>Code.gs</code> terbaru sudah di-deploy sebagai <b>New version</b> di Apps Script agar tersimpan permanen sebagai teks murni.</div>' +
      '</div>'
    : '';

  const dirtyCount = Object.keys(STATE.dirtyPenilaian).length;
  const gateAlert = !stats.can_approve
    ? '<div class="alert alert-warning">' +
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>' +
        '<div><strong>Finalisasi "Untuk disetujui Camat" masih terkunci:</strong> Terdapat <b>' + stats.missing_items.length + ' PDF wajib</b> belum terverifikasi dan <b>' + stats.unassessed_items.length + ' butir</b> belum dinilai Ya/Tidak.</div>' +
      '</div>'
    : '<div class="alert alert-success">' +
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/></svg>' +
        '<div><strong>Seluruh syarat verifikasi terpenuhi!</strong> Evaluasi siap difinalisasi sebagai <b>"Untuk disetujui Camat"</b>.</div>' +
      '</div>';

  container.innerHTML =
    buildActiveEvalBanner(ev, 2) +
    syncNotice +
    gateAlert +

    '<div class="card">' +
      '<div class="card-header">' +
        '<div>' +
          '<h3 class="card-title">' + (desaMode ? 'Unggah PDF Alat Verifikasi (1.1–1.3 &amp; 2.1.1–2.4.7)' : 'Lembar Kerja Evaluasi (Butir 1.1–1.3 &amp; 2.1.1–2.4.7)') + '</h3>' +
          '<div class="card-subtitle">Dinilai: <b>' + stats.penilaian_assessed + '/' + stats.penilaian_total + '</b> (Ya: ' + stats.penilaian_ya + ', Tidak: ' + stats.penilaian_tidak + ') &bull; PDF Verifikasi: <b>' + stats.penilaian_pdf_done + '/' + stats.penilaian_total + '</b></div>' +
        '</div>' +
        '<div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;">' +
          (editable ? '<button id="btnSaveBatchPenilaian" class="btn btn-primary btn-sm" onclick="saveBatchPenilaian()">' +
            (dirtyCount > 0 ? 'Simpan ' + dirtyCount + ' Perubahan' : (desaMode ? 'Simpan Catatan Desa' : 'Simpan Semua Lembar Kerja')) +
          '</button>' : '<span class="badge badge-muted">Terkunci (Read-Only)</span>') +
        '</div>' +
      '</div>' +
      '<div class="tabs">' +
        [['all', 'Semua (' + counts.all + ')'], ['bag1', '1. Admin & Legalitas (' + counts.bag1 + ')'], ['2.1', '2.1 Umum (' + counts['2.1'] + ')'], ['2.2', '2.2 Pendapatan (' + counts['2.2'] + ')'], ['2.3', '2.3 Belanja (' + counts['2.3'] + ')'], ['2.4', '2.4 Pembiayaan (' + counts['2.4'] + ')'], ['missing_pdf', 'PDF Kosong (' + counts.missing_pdf + ')'], ['unassessed', 'Belum Dinilai (' + counts.unassessed + ')']].map(function (t) {
          return '<button class="tab-btn ' + (flt === t[0] ? 'active' : '') + '" onclick="setTahap2Filter(\'' + t[0] + '\')">' + t[1] + '</button>';
        }).join('') +
      '</div>' +
      '<div class="table-wrap">' +
        '<table class="data-table">' +
          '<thead><tr><th>Kode</th><th>Aspek Evaluasi &amp; Alat Verifikasi Wajib</th><th>Kesesuaian</th><th>Alat Verifikasi (PDF Wajib)</th><th>Keterangan / Catatan</th></tr></thead>' +
          '<tbody>' + rowsHtml + '</tbody>' +
        '</table>' +
      '</div>' +
    '</div>' +

    // Bawah: Desa kirim pengajuan | Kecamatan kesimpulan & pengesahan
    (desaMode
      ? '<div class="card"><div class="card-header"><h3 class="card-title">Status &amp; Pengiriman Pengajuan ke Tim Evaluasi Kecamatan</h3></div>' +
          '<div class="card-body">' +
            '<div class="grid-2" style="margin-bottom:12px;">' +
              '<div class="locked-chip">Hasil Evaluasi Kecamatan: <b>' + esc(kes.hasil_evaluasi || 'Belum Ditetapkan') + '</b></div>' +
              '<div class="locked-chip">Kesimpulan Kebijakan: ' + esc(kes.kesimpulan_kebijakan_struktur || '-') + '</div>' +
            '</div>' +
            '<div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;">' +
              '<button type="button" class="btn btn-outline btn-sm" onclick="navigate(\'laporan\')">Lihat Pratinjau Cetak &rarr;</button>' +
              (editable ? '<button type="button" class="btn btn-success" onclick="openSubmitDesaModal()">' + (ev.status_evaluasi === 'Perlu Perbaikan' ? 'Kirim Ulang Perbaikan ke Kecamatan' : 'Kirim Pengajuan ke Kecamatan') + '</button>' : '') +
            '</div>' +
          '</div></div>'
      : '<div class="card">' +
          '<div class="card-header"><h3 class="card-title">Kesimpulan Penilaian &amp; Pengesahan Hasil Evaluasi</h3></div>' +
          '<form class="card-body" onsubmit="submitKesimpulanPengesahan(event)">' +
            '<div class="grid-2">' +
              '<div class="form-group">' +
                '<label class="form-label">Kesimpulan Administrasi &amp; Legalitas</label>' +
                '<textarea id="kesAdmin" class="form-control" rows="3">' + esc(kes.kesimpulan_admin_legalitas || '') + '</textarea>' +
              '</div>' +
              '<div class="form-group">' +
                '<label class="form-label">Kesimpulan Kebijakan &amp; Struktur APBDes</label>' +
                '<textarea id="kesKebijakan" class="form-control" rows="3" placeholder="Ringkasan temuan pendapatan, belanja (termasuk batas 30%), dan pembiayaan (BUMDes/SiLPA)...">' + esc(kes.kesimpulan_kebijakan_struktur || '') + '</textarea>' +
              '</div>' +
            '</div>' +
            '<div class="grid-3">' +
              '<div class="form-group">' +
                '<label class="form-label">Pilihan Hasil Evaluasi</label>' +
                '<select id="kesHasil" class="form-control">' +
                  '<option value="">-- Masih Draft --</option>' +
                  '<option value="Untuk Diperbaiki Desa"' + (kes.hasil_evaluasi === 'Untuk Diperbaiki Desa' ? ' selected' : '') + '>Untuk Diperbaiki Desa</option>' +
                  '<option value="Untuk disetujui Camat"' + (kes.hasil_evaluasi === 'Untuk disetujui Camat' ? ' selected' : '') + '>Untuk disetujui Camat</option>' +
                '</select>' +
              '</div>' +
              '<div class="form-group">' +
                '<label class="form-label">Evaluasi Dilakukan Tanggal</label>' +
                '<input type="date" id="kesTgl" class="form-control" value="' + escAttr(kes.tanggal_evaluasi || ev.tanggal_evaluasi || todayIso()) + '">' +
              '</div>' +
              '<div class="form-group">' +
                '<label class="form-label">Nama Ketua Tim (Camat)</label>' +
                '<input type="text" id="kesKetua" class="form-control" value="' + escAttr(kes.nama_ketua_tim || ev.ketua_tim || '') + '">' +
              '</div>' +
            '</div>' +
            '<div class="grid-2">' +
              '<div class="form-group">' +
                '<label class="form-label">Jabatan Ketua Tim</label>' +
                '<input type="text" id="kesJabatan" class="form-control" value="' + escAttr(kes.jabatan_ketua_tim || STATE.bootstrap.teamSettings.jabatan_ketua || '') + '">' +
              '</div>' +
              '<div class="form-group">' +
                '<label class="form-label">Referensi Tanda Tangan / Pengesahan (opsional)</label>' +
                '<input type="text" id="kesTtdRef" class="form-control" value="' + escAttr(kes.tanda_tangan_ref || '') + '" placeholder="Mis: Disahkan secara elektronik / No. Berita Acara">' +
              '</div>' +
            '</div>' +
            '<div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;">' +
              '<div style="display:flex;gap:8px;flex-wrap:wrap;">' +
                '<button type="button" class="btn btn-outline btn-sm" onclick="navigate(\'laporan\')">Lihat Pratinjau Cetak &rarr;</button>' +
              '</div>' +
              '<button type="submit" class="btn btn-success">Simpan Kesimpulan &amp; Hasil Evaluasi</button>' +
            '</div>' +
          '</form>' +
        '</div>');
}

async function submitKesimpulanPengesahan(e) {
  e.preventDefault();
  // Simpan dulu perubahan penilaian yang belum tersimpan bila ada
  if (Object.keys(STATE.dirtyPenilaian).length > 0) {
    await saveBatchPenilaian();
  }
  const hasil = document.getElementById('kesHasil').value;
  setLoading(true, 'Memvalidasi kelengkapan PDF & menyimpan kesimpulan...');
  try {
    const res = await callGas('saveKesimpulanPengesahan', {
      id_evaluasi: STATE.activeEvalId,
      narasi_tahap_1: STATE.activeDetail.kesimpulan.narasi_tahap_1 || '',
      kesimpulan_admin_legalitas: document.getElementById('kesAdmin').value,
      kesimpulan_kebijakan_struktur: document.getElementById('kesKebijakan').value,
      hasil_evaluasi: hasil,
      tanggal_evaluasi: document.getElementById('kesTgl').value,
      nama_ketua_tim: document.getElementById('kesKetua').value,
      jabatan_ketua_tim: document.getElementById('kesJabatan').value,
      tanda_tangan_ref: document.getElementById('kesTtdRef').value
    }, STATE.token);

    if (res.blocked) {
      showBlockedFinalizationModal(res.message, res.missing_items || [], res.unassessed_items || []);
      return;
    }

    STATE.activeDetail = res.detail;
    if (res.bootstrap) STATE.bootstrap = res.bootstrap;
    renderAllChromeBadges();
    renderDashboard();
    renderActiveEvalViews();
    showToast('success', 'Kesimpulan Disimpan', 'Hasil evaluasi: ' + (hasil || 'Draft') + ' berhasil disimpan & dicatat di Log Audit.');
  } catch (err) {
    showToast('error', 'Gagal Menyimpan', err.message);
  } finally {
    setLoading(false);
  }
}

function showBlockedFinalizationModal(message, missingItems, unassessedItems) {
  let html = '<div class="alert alert-danger"><div><b>' + esc(message) + '</b></div></div>';
  if (missingItems.length > 0) {
    html += '<h4 style="margin:12px 0 8px;">Daftar Dokumen / Butir Wajib Tanpa PDF (' + missingItems.length + ')</h4>' +
      '<div class="table-wrap"><table class="data-table"><thead><tr><th>Kode</th><th>Kategori</th><th>Alat Verifikasi Wajib</th><th>Aksi Cepat</th></tr></thead><tbody>' +
      missingItems.map(function (m) {
        const sug = m.kode + '_' + m.label.replace(/[^a-zA-Z0-9]+/g, '_').slice(0, 38) + '.pdf';
        return '<tr>' +
          '<td><span class="badge badge-danger">' + esc(m.kode) + '</span></td>' +
          '<td>' + esc(m.kategori) + '</td>' +
          '<td>' + esc(m.label) + '</td>' +
          '<td style="white-space:nowrap;">' +
            '<button class="btn btn-primary btn-xs" onclick="closeModal(\'modalBlockedFinal\');openUploadModal(\'' + jsArg(m.type) + '\',\'' + jsArg(m.id) + '\',\'' + jsArg(m.kode + ' — ' + m.label) + '\',\'' + jsArg(sug) + '\')">Unggah PDF</button> ' +
            '<button class="btn btn-soft-warning btn-xs" onclick="closeModal(\'modalBlockedFinal\');openExceptionModal(\'' + jsArg(m.type) + '\',\'' + jsArg(m.id) + '\',\'' + jsArg(m.kode + ' — ' + m.label) + '\',\'\')">Pengecualian</button>' +
          '</td>' +
        '</tr>';
      }).join('') +
      '</tbody></table></div>';
  }
  if (unassessedItems.length > 0) {
    html += '<h4 style="margin:14px 0 8px;">Butir Penilaian Belum Dipilih Ya/Tidak (' + unassessedItems.length + ')</h4>' +
      '<div style="display:flex;flex-wrap:wrap;gap:6px;">' +
      unassessedItems.map(u => '<span class="badge badge-warning">' + esc(u.kode) + '</span>').join('') +
      '</div>';
  }
  document.getElementById('blockedFinalBody').innerHTML = html;
  openModal('modalBlockedFinal');
}

/* ==========================================================================
 * RENDER: CETAK / LEMBAR HASIL EVALUASI & EKSPOR
 * ========================================================================== */

function renderLaporan() {
  const container = document.getElementById('laporanContainer');
  if (!STATE.activeDetail) {
    container.innerHTML = emptyEvalStateHtml();
    return;
  }
  const d = STATE.activeDetail;
  const ev = d.evaluasi;
  const sch = ev.schedule || {};
  const kes = d.kesimpulan || {};
  const t = d.teamSettings || STATE.bootstrap.teamSettings || {};

  if (!STATE.printMode) STATE.printMode = 'resmi'; // Default: Persis Foto Resmi Perbup
  if (STATE.printShowPdfLinks === undefined) STATE.printShowPdfLinks = false;

  const isResmi = STATE.printMode === 'resmi';
  const showPdf = Boolean(STATE.printShowPdfLinks);

  const officialSheetHtml = buildOfficialPrintSheetHtml(ev, d.penilaian, kes, t, showPdf);

  let fullSheetHtml = officialSheetHtml;
  if (!isResmi) {
    const docRows = d.checklist.filter(c => c.kategori !== 'Penunjang_Tim');
    const regRows = d.checklist.filter(c => c.kategori === 'Penunjang_Tim');
    fullSheetHtml =
      '<div id="printArea" class="print-sheet">' +
        '<div class="kop-surat">' +
          '<h3>PEMERINTAH ' + esc((t.nama_kabupaten || 'KABUPATEN PENAJAM PASER UTARA').toUpperCase()) + '</h3>' +
          '<h2>' + esc((t.nama_kecamatan || 'KECAMATAN WARU').toUpperCase()) + '</h2>' +
          '<p>' + esc(t.alamat_kantor || '') + ' &bull; Tim Evaluasi Rancangan Perdes APBDes</p>' +
        '</div>' +
        '<div style="text-align:center;margin-bottom:14px;">' +
          '<div style="font-size:14.5px;font-weight:800;text-transform:uppercase;text-decoration:underline;">LEMBAR HASIL EVALUASI RANCANGAN PERATURAN DESA</div>' +
          '<div style="font-size:12.5px;font-weight:700;margin-top:3px;">TENTANG ' + esc(ev.jenis.toUpperCase()) + ' TAHUN ANGGARAN ' + esc(ev.tahun_anggaran) + '</div>' +
        '</div>' +
        '<table class="report-meta-table" style="width:100%;margin-bottom:12px;">' +
          '<tr><td style="width:190px;"><b>Nama Desa</b></td><td style="width:10px;">:</td><td>' + esc(ev.nama_desa) + '</td><td style="width:180px;"><b>Tanggal Sepakat BPD</b></td><td style="width:10px;">:</td><td>' + formatDateId(ev.tanggal_sepakat_bpd) + '</td></tr>' +
          '<tr><td><b>Jenis / TA</b></td><td>:</td><td>' + esc(ev.jenis) + ' / TA ' + esc(ev.tahun_anggaran) + '</td><td><b>Tanggal Terima Dokumen</b></td><td>:</td><td>' + formatDateId(ev.tanggal_terima_dokumen) + '</td></tr>' +
          '<tr><td><b>Status Kelengkapan PDF</b></td><td>:</td><td><b>' + esc(ev.stats.status_kelengkapan) + ' (' + ev.stats.persen_pdf + '%)</b></td><td><b>Aturan 3 Hari BPD</b></td><td>:</td><td>' + (sch.selisih_bpd_hari !== null && sch.selisih_bpd_hari !== undefined ? sch.selisih_bpd_hari + ' hari (' + (sch.terlambat_bpd ? 'Terlambat' : 'Tepat Waktu') + ')' : '-') + '</td></tr>' +
          '<tr><td><b>Ketua Tim Evaluasi</b></td><td>:</td><td>' + esc(ev.ketua_tim) + '</td><td><b>Sekretaris Tim</b></td><td>:</td><td>' + esc(ev.sekretaris_tim) + '</td></tr>' +
        '</table>' +

        '<div class="report-section-title">I. Pelaksanaan Tahap 1 — Narasi Langkah 1 s/d 5 &amp; Daftar Dokumen Evaluasi</div>' +
        '<div style="font-size:11px;white-space:pre-line;line-height:1.5;margin-bottom:10px;">' + esc(kes.narasi_tahap_1 || '-') + '</div>' +
        '<table class="report-table">' +
          '<thead><tr><th style="width:45px;">Kode</th><th>Kategori / Nama Dokumen (Inputan Desa)</th><th style="width:145px;">Nomor &amp; Tanggal</th><th style="width:65px;">Lampiran</th><th>Tautan PDF</th></tr></thead>' +
          '<tbody>' +
            docRows.map(function (c) {
              const isApp = c.is_applicable !== false;
              const pdfTxt = c.pdf_file_url
                ? '<a href="' + escAttr(c.pdf_file_url) + '" target="_blank" rel="noopener">' + esc(c.pdf_nama_file || 'Lihat PDF') + '</a>'
                : (!isApp ? '<i>Tidak berlaku (' + esc(c.berlaku_untuk) + ')</i>' : (c.pengecualian_alasan ? '<i>Dikecualikan: ' + esc(c.pengecualian_alasan) + '</i>' : '<span>Belum ada PDF</span>'));
              return '<tr>' +
                '<td>' + esc(c.kode_item) + '</td>' +
                '<td><b>' + esc(c.kategori === 'Utama' ? 'Dokumen Utama' : 'Penunjang Desa') + '</b><br>' + esc(c.nama_dokumen) + '</td>' +
                '<td>' + esc(c.nomor_dokumen || '-') + '<br>' + formatDateId(c.tanggal_dokumen) + '</td>' +
                '<td>' + esc(isApp ? (c.lampiran_lengkap || '-') : 'N/A') + '</td>' +
                '<td>' + pdfTxt + '</td>' +
              '</tr>';
            }).join('') +
          '</tbody>' +
        '</table>' +

        '<div class="report-section-title">II. Dokumen Penunjang — Disiapkan oleh Tim Evaluasi Kecamatan (7 Regulasi)</div>' +
        '<table class="report-table">' +
          '<thead><tr><th style="width:45px;">Kode</th><th>Regulasi Acuan</th><th style="width:155px;">Nomor &amp; Tanggal</th><th>Tautan PDF</th></tr></thead>' +
          '<tbody>' +
            regRows.map(function (r) {
              return '<tr><td>' + esc(r.kode_item) + '</td><td>' + esc(r.nama_dokumen) + '</td><td>' + esc(r.nomor_dokumen || '-') + '<br>' + formatDateId(r.tanggal_dokumen) + '</td><td>' +
                (r.pdf_file_url ? '<a href="' + escAttr(r.pdf_file_url) + '" target="_blank" rel="noopener">' + esc(r.pdf_nama_file) + '</a>' : 'Belum diunggah') + '</td></tr>';
            }).join('') +
          '</tbody>' +
        '</table>' +

        '<div class="report-section-title">III. Lembar Kerja Evaluasi Kebijakan dan Struktur APB Desa/Perubahan APB Desa</div>' +
        '<div class="official-sheet" style="padding:0;border:none;box-shadow:none;">' +
          buildOfficialWorksheetInnerHtml(ev, d.penilaian, kes, t, true) +
        '</div>' +
      '</div>';
  }

  container.innerHTML =
    buildActiveEvalBanner(ev, 3) +
    '<div class="card no-print">' +
      '<div class="card-body" style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;">' +
        '<div style="display:flex;flex-direction:column;gap:7px;">' +
          '<b>Pilih Format Cetak &amp; Ekspor</b>' +
          '<div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;">' +
            '<button type="button" class="btn btn-sm ' + (isResmi ? 'btn-primary' : 'btn-outline') + '" onclick="setPrintMode(\'resmi\')">Format Resmi Perbup (Persis Foto)</button>' +
            '<button type="button" class="btn btn-sm ' + (!isResmi ? 'btn-primary' : 'btn-outline') + '" onclick="setPrintMode(\'lengkap\')">Format Lengkap + Kop &amp; Lampiran</button>' +
            (isResmi
              ? '<label style="display:inline-flex;align-items:center;gap:6px;font-size:12.5px;margin-left:6px;cursor:pointer;">' +
                  '<input type="checkbox" ' + (showPdf ? 'checked' : '') + ' onchange="togglePrintPdfLinks(this.checked)">' +
                  'Sertakan tautan PDF di Alat Verifikasi' +
                '</label>'
              : '') +
          '</div>' +
        '</div>' +
        '<div style="display:flex;gap:8px;flex-wrap:wrap;">' +
          '<button class="btn btn-primary btn-sm" onclick="window.print()">Cetak / Simpan PDF</button>' +
          '<button class="btn btn-outline btn-sm" onclick="exportToDocx()">Ekspor Word (.doc)</button>' +
          (isKecamatan() ? '<button class="btn btn-success btn-sm" onclick="handleArchiveToDrive()">Arsipkan ke Drive</button>' : '') +
        '</div>' +
      '</div>' +
    '</div>' +
    fullSheetHtml;
}

function setPrintMode(mode) {
  STATE.printMode = mode;
  renderLaporan();
}

function togglePrintPdfLinks(checked) {
  STATE.printShowPdfLinks = Boolean(checked);
  renderLaporan();
}

function buildOfficialPrintSheetHtml(ev, penilaianRows, kes, t, showPdfLinks) {
  return '<div id="printArea" class="official-sheet">' +
    buildOfficialWorksheetInnerHtml(ev, penilaianRows, kes, t, showPdfLinks) +
  '</div>';
}

function buildOfficialWorksheetInnerHtml(ev, penilaianRows, kes, t, showPdfLinks) {
  // Teks resmi kolom Alat Verifikasi & Keterangan sesuai foto lampiran Perbup PPU
  const officialAlat = {
    '1.1': '',
    '1.2': 'Keputusan hasil Musyawarah BPD Pembahasan dan Penyepakatan Perdes tentang APB Desa/Perubahan APB Desa (lihat tanggal keputusan)',
    '1.3': 'Keputusan hasil Musyawarah BPD Pembahasan dan Penyepakatan Perdes tentang APB Desa/Perubahan APB Desa',
    '2.1.1': 'RKP Desa atau RKP Perubahan tahun berkenaan',
    '2.1.2': '',
    '2.2.1': '',
    '2.2.2': 'Perdes terkait PADesa (misal: Perdes tentang Pungutan, dll)',
    '2.2.3': '',
    '2.3.1': '',
    '2.3.2': 'Perbup tentang Daftar Inventaris Kewenangan Desa',
    '2.3.3': '',
    '2.3.4': '',
    '2.3.5': 'Peraturan Bupati tentang ADD atau Perbup tentang Penetapan Siltap Kepala Desa dan Perangkat Desa',
    '2.3.6': 'Peraturan Bupati tentang ADD atau Perbup tentang Penetapan Siltap Kepala Desa dan Perangkat Desa',
    '2.3.7': 'Standar Harga yang ditetapkan Kabupaten',
    '2.4.1': '',
    '2.4.2': '',
    '2.4.3': 'Peraturan Desa tentang Dana Cadangan',
    '2.4.4': '',
    '2.4.5': 'Peraturan Desa tentang Pembentukan BUMDes dan hasil analisa kelayakan usaha',
    '2.4.6': '',
    '2.4.7': ''
  };

  const officialKet = {
    '1.2': 'Berdasarkan aturan, 3 hari setelah disepakati bersama. Perdes tentang APB Desa/Perdes tentang Perubahan APB Desa harus diajukan kepada Bupati/Walikota atau camat untuk dievaluasi',
    '1.3': 'Berdasarkan Permendagri mengenai BPD'
  };

  const normalizedRows = normalizePenilaianRows(penilaianRows, ev.jenis, ev.id_evaluasi).rows;
  const bag1 = normalizedRows.filter(p => p.bagian === '1_Administrasi_Legalitas');
  const bag2 = normalizedRows.filter(p => p.bagian === '2_Kebijakan_Struktur');

  function formatAspekHtml(p) {
    if (p.kode === '2.3.4') {
      return 'Apakah Belanja Desa yang ditetapkan dalam APB Desa paling banyak 30% dipergunakan untuk:' +
        '<ol class="official-list">' +
          '<li>siltap dan tunjangan Kades dan perangkat Desa;</li>' +
          '<li>operasional Pemerintahan Desa;</li>' +
          '<li>tunjangan dan operasional BPD;</li>' +
          '<li>insentif rukun tetangga</li>' +
        '</ol>';
    }
    return esc(p.aspek);
  }

  function renderRow(p) {
    const alatText = Object.prototype.hasOwnProperty.call(officialAlat, p.kode)
      ? officialAlat[p.kode]
      : (p.alat_verifikasi_wajib || '');
    let alatCell = esc(alatText);
    if (showPdfLinks && p.pdf_file_url) {
      alatCell += (alatCell ? '<br>' : '') +
        '<a class="official-pdf-link" href="' + escAttr(p.pdf_file_url) + '" target="_blank" rel="noopener">[' + esc(p.pdf_nama_file || 'PDF') + ']</a>';
    } else if (showPdfLinks && p.pengecualian_alasan) {
      alatCell += (alatCell ? '<br>' : '') + '<i>[Pengecualian Resmi]</i>';
    }

    const ketParts = [];
    if (officialKet[p.kode]) ketParts.push(officialKet[p.kode]);
    if (p.keterangan && String(p.keterangan).trim()) ketParts.push(String(p.keterangan).trim());
    if (p.pengecualian_alasan && String(p.pengecualian_alasan).trim()) {
      ketParts.push('[Pengecualian: ' + String(p.pengecualian_alasan).trim() + ']');
    }

    return '<tr>' +
      '<td>' + esc(p.kode) + '</td>' +
      '<td>' + formatAspekHtml(p) + '</td>' +
      '<td class="col-yn">' + (p.kesesuaian === 'Ya' ? '&#10003;' : '') + '</td>' +
      '<td class="col-yn">' + (p.kesesuaian === 'Tidak' ? '&#10003;' : '') + '</td>' +
      '<td>' + alatCell + '</td>' +
      '<td>' + esc(ketParts.join(' — ')) + '</td>' +
    '</tr>';
  }

  let body = '<tr><td>1</td><td>Aspek Administrasi dan Legalitas</td><td></td><td></td><td></td><td></td></tr>';
  body += bag1.map(renderRow).join('');
  body += '<tr><td colspan="6" class="official-conclusion-cell">' +
    'Kesimpulan penilaian aspek Administrasi dan Legalitas:' +
    (kes.kesimpulan_admin_legalitas ? '<div style="margin-top:4px;">' + esc(kes.kesimpulan_admin_legalitas) + '</div>' : '') +
  '</td></tr>';

  body += '<tr><td>2</td><td>Aspek Kebijakan dan Struktur APB Desa/Perubahan APB Desa</td><td></td><td></td><td></td><td></td></tr>';
  let lastSub = '';
  bag2.forEach(function (p) {
    if (p.sub && p.sub !== lastSub) {
      lastSub = p.sub;
      const m = p.sub.match(/^(\d+\.\d+)\s+(.*)$/);
      body += '<tr><td>' + esc(m ? m[1] : '') + '</td><td>' + esc(m ? m[2] : p.sub) + '</td><td></td><td></td><td></td><td></td></tr>';
    }
    body += renderRow(p);
  });
  body += '<tr><td colspan="6" class="official-conclusion-cell">' +
    'Kesimpulan penilaian aspek Kebijakan dan Struktur APB Desa/Perubahan APB Desa:' +
    (kes.kesimpulan_kebijakan_struktur ? '<div style="margin-top:4px;">' + esc(kes.kesimpulan_kebijakan_struktur) + '</div>' : '') +
  '</td></tr>';

  const tglEvalText = (kes.tanggal_evaluasi || ev.tanggal_evaluasi)
    ? formatDateId(kes.tanggal_evaluasi || ev.tanggal_evaluasi)
    : '&nbsp;';
  const hasil = String(kes.hasil_evaluasi || '').trim();
  const namaKetua = kes.nama_ketua_tim || ev.ketua_tim || '';
  const jabatanKetua = kes.jabatan_ketua_tim || t.jabatan_ketua || 'Camat';

  return (
    '<table class="official-table">' +
      '<colgroup>' +
        '<col class="col-no">' +
        '<col class="col-aspek">' +
        '<col class="col-yn">' +
        '<col class="col-yn">' +
        '<col class="col-alat">' +
        '<col class="col-ket">' +
      '</colgroup>' +
      '<thead>' +
        '<tr>' +
          '<th rowspan="2">No.</th>' +
          '<th rowspan="2">Aspek/ Komponen Periksa</th>' +
          '<th colspan="2">Kesesuaian</th>' +
          '<th rowspan="2">Alat Verifikasi</th>' +
          '<th rowspan="2">Keterangan</th>' +
        '</tr>' +
        '<tr>' +
          '<th>Ya</th>' +
          '<th>Tidak</th>' +
        '</tr>' +
      '</thead>' +
      '<tbody>' + body + '</tbody>' +
    '</table>' +

    '<div class="official-sign-grid">' +
      '<div class="official-sign-left">' +
        '<div>Evaluasi dilakukan tanggal:</div>' +
        '<div class="official-date-line">' + tglEvalText + '</div>' +
        '<div style="margin-top:2px;">Hasil Evaluasi (coret yang tidak sesuai):</div>' +
        '<div class="official-result-opt' + (hasil === 'Untuk Diperbaiki Desa' ? ' crossed' : '') + '">Untuk disetujui Camat</div>' +
        '<div class="official-result-opt' + (hasil === 'Untuk disetujui Camat' ? ' crossed' : '') + '" style="margin-top:10px;">Untuk Diperbaiki Desa</div>' +
      '</div>' +
      '<div class="official-sign-right">' +
        '<div>Tanda tangan Ketua Tim Evaluasi</div>' +
        '<div class="official-sign-space">' + esc(kes.tanda_tangan_ref || '') + '</div>' +
        '<table class="official-sign-meta">' +
          '<tr><td style="width:68px;">Nama</td><td style="width:12px;">:</td><td>' + esc(namaKetua) + '</td></tr>' +
          '<tr><td>Jabatan</td><td>:</td><td>' + esc(jabatanKetua) + '</td></tr>' +
        '</table>' +
      '</div>' +
    '</div>'
  );
}

function buildStandaloneReportHtml() {
  const area = document.getElementById('printArea');
  if (!area) return '';
  return '<!DOCTYPE html><html lang="id"><head><meta charset="UTF-8"><title>Hasil Evaluasi APBDes</title>' +
    '<style>' +
      '@page{size:A4 portrait;margin:12mm 11mm;}' +
      'body{font-family:"Bookman Old Style",Georgia,"Times New Roman",serif;color:#000;margin:0;padding:12px;font-size:9.5pt;line-height:1.26;background:#fff;}' +
      '.official-table,.report-table{width:100%;border-collapse:collapse;table-layout:fixed;border:1px solid #000;}' +
      '.official-table th,.official-table td,.report-table th,.report-table td{border:1px solid #000;padding:3px 5px;vertical-align:top;text-align:left;word-wrap:break-word;font-size:9.5pt;color:#000;background:#fff;}' +
      '.official-table thead th{text-align:center;vertical-align:middle;font-weight:bold;}' +
      '.col-no{width:5.5%;}.col-aspek{width:29.5%;}.col-yn{width:5.5%;text-align:center !important;vertical-align:middle !important;font-weight:bold;}.col-alat{width:34.5%;}.col-ket{width:19.5%;}' +
      '.official-list{margin:2px 0 0 0;padding-left:16px;}' +
      '.official-conclusion-cell{height:76px;vertical-align:top;}' +
      '.official-pdf-link{font-size:8pt;color:#000;text-decoration:underline;}' +
      '.official-sign-grid{width:100%;display:table;margin-top:18px;font-size:9.8pt;line-height:1.45;}' +
      '.official-sign-left{display:table-cell;width:56%;vertical-align:top;}' +
      '.official-sign-right{display:table-cell;width:44%;vertical-align:top;padding-top:12px;}' +
      '.official-date-line{display:inline-block;min-width:145px;border-bottom:1px solid #000;padding:0 4px 1px;}' +
      '.official-result-opt{padding-left:34px;margin-top:6px;}' +
      '.official-result-opt.crossed{text-decoration:line-through;color:#555;}' +
      '.official-sign-space{height:44px;}' +
      '.official-sign-meta{width:100%;border-collapse:collapse;border:none;}' +
      '.official-sign-meta td{border:none !important;padding:3px 2px;font-size:9.8pt;}' +
      '.kop-surat{text-align:center;border-bottom:3px double #000;padding-bottom:8px;margin-bottom:12px;}' +
      '.kop-surat h3{margin:0;font-size:12pt;}.kop-surat h2{margin:2px 0;font-size:15pt;}.kop-surat p{margin:2px 0 0;font-size:9.5pt;}' +
      '.report-section-title{border:1px solid #000;padding:4px 8px;font-weight:bold;margin:12px 0 6px;font-size:9.5pt;text-transform:uppercase;}' +
      '.report-meta-table td{border:none;padding:2px 4px;font-size:9.5pt;}' +
    '</style></head><body>' + area.innerHTML + '</body></html>';
}

function exportToDocx() {
  const html = buildStandaloneReportHtml();
  if (!html) return;
  const ev = STATE.activeDetail.evaluasi;
  const wordHtml = '<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word" xmlns="http://www.w3.org/TR/REC-html40">' +
    html.replace(/^<!DOCTYPE html><html[^>]*>/i, '') ;
  const blob = new Blob(['\ufeff', wordHtml], { type: 'application/msword' });
  const url = URL.createObjectURL(blob);
  const fileName = 'Hasil_Evaluasi_' + ev.nama_desa.replace(/\s+/g, '_') + '_' + ev.tahun_anggaran + '.doc';

  // Buka di tab baru / unduh bersih
  const win = window.open('', '_blank');
  if (win) {
    win.document.write(html + '<div style="margin-top:24px;padding:12px;background:#eff6ff;border:1px solid #bfdbfe;text-align:center;">' +
      '<b>Ekspor Dokumen Word (.doc/.docx):</b> File siap diunduh dari tombol utama atau tekan <b>Ctrl+P</b> untuk cetak PDF.</div>');
    win.document.close();
  }
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  setTimeout(function () {
    a.remove();
    URL.revokeObjectURL(url);
  }, 1500);
  showToast('success', 'Dokumen Diekspor', 'File Word (' + fileName + ') diunduh dan pratinjau dibuka di tab baru.');
}

async function handleArchiveToDrive() {
  const html = buildStandaloneReportHtml();
  if (!html) return;
  setLoading(true, 'Mengarsipkan HTML & PDF ke folder Hasil_Evaluasi di Drive...');
  try {
    const res = await callGas('archiveEvaluationResult', STATE.activeEvalId, html, STATE.activeDetail.evaluasi.jenis, STATE.token);
    const linkInfo = res.pdf_file
      ? '<a href="' + escAttr(res.pdf_file.url) + '" target="_blank" rel="noopener">' + esc(res.pdf_file.name) + '</a>'
      : '<a href="' + escAttr(res.html_file.url) + '" target="_blank" rel="noopener">' + esc(res.html_file.name) + '</a>';
    await customConfirm(
      'Arsip Berhasil Disimpan',
      'Laporan hasil evaluasi telah tersimpan otomatis di folder <code>Hasil_Evaluasi</code> desa:<br><br><b>File:</b> ' + linkInfo + '<br><b>Folder:</b> <a href="' + escAttr(res.folder_url) + '" target="_blank" rel="noopener">Buka Folder Hasil_Evaluasi</a>',
      'Tutup',
      'Selesai'
    );
    await refreshBootstrapQuiet();
  } catch (err) {
    showToast('error', 'Gagal Mengarsipkan', err.message, 6000);
  } finally {
    setLoading(false);
  }
}

/* ==========================================================================
 * AUDIT LOG VIEW
 * ========================================================================== */

async function loadAuditLogs() {
  setLoading(true, 'Memuat log audit...');
  try {
    STATE.auditLogs = await callGas('getAuditLogs', 200, '', STATE.token);
    renderAuditLogsTable();
  } catch (err) {
    showToast('error', 'Gagal Memuat Log Audit', err.message);
  } finally {
    setLoading(false);
  }
}

function renderAuditLogsTable() {
  const q = (document.getElementById('auditFilterText').value || '').toLowerCase();
  const rows = (STATE.auditLogs || []).filter(function (l) {
    if (!q) return true;
    return [l.aksi, l.aktor, l.detail, l.id_evaluasi].join(' ').toLowerCase().indexOf(q) !== -1;
  });
  document.getElementById('auditLogTbody').innerHTML = rows.length === 0
    ? '<tr><td colspan="5" style="text-align:center;padding:24px;color:var(--text-muted);">Tidak ada catatan audit.</td></tr>'
    : rows.map(function (l) {
        return '<tr>' +
          '<td style="white-space:nowrap;font-size:12px;">' + esc(l.waktu) + '</td>' +
          '<td>' + esc(l.aktor) + '</td>' +
          '<td><span class="badge badge-primary">' + esc(l.aksi) + '</span></td>' +
          '<td style="font-size:11.5px;color:var(--text-muted);">' + esc(l.id_evaluasi || '-') + '</td>' +
          '<td>' + esc(l.detail) + '</td>' +
        '</tr>';
      }).join('');
}

/* ==========================================================================
 * CHUNKED BASE64 PDF UPLOADER + STRICT VALIDATION (.pdf, MIME, %PDF-, 20MB)
 * ========================================================================== */

function setupDropzoneListeners() {
  const dz = document.getElementById('uploadDropzone');
  ['dragenter', 'dragover'].forEach(function (ev) {
    dz.addEventListener(ev, function (e) {
      e.preventDefault();
      e.stopPropagation();
      dz.classList.add('dragover');
    });
  });
  ['dragleave', 'drop'].forEach(function (ev) {
    dz.addEventListener(ev, function (e) {
      e.preventDefault();
      e.stopPropagation();
      dz.classList.remove('dragover');
    });
  });
  dz.addEventListener('drop', function (e) {
    const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if (file) handlePdfFileSelected(file);
  });
}

function openUploadModal(targetType, targetId, label, suggestedName) {
  STATE.uploadCtx = {
    targetType: targetType,
    targetId: targetId,
    label: label,
    suggestedName: suggestedName || 'Dokumen_Verifikasi.pdf',
    file: null,
    activeUploadId: '',
    cancelled: false,
    uploading: false
  };
  document.getElementById('uploadModalTitle').textContent = 'Unggah Alat Verifikasi PDF';
  document.getElementById('uploadItemContext').innerHTML = '<b>Target Item:</b> ' + esc(label);
  document.getElementById('pdfFileInput').value = '';
  document.getElementById('uploadSelectedInfo').style.display = 'none';
  document.getElementById('uploadValidationError').style.display = 'none';
  document.getElementById('uploadProgressArea').style.display = 'none';
  document.getElementById('uploadStartBtn').disabled = true;
  document.getElementById('uploadStartBtn').textContent = 'Unggah PDF ke Drive';
  openModal('modalUploadPdf');
}

function showUploadError(msg) {
  const errEl = document.getElementById('uploadValidationError');
  errEl.innerHTML = '<div><b>File Ditolak:</b> ' + esc(msg) + '</div>';
  errEl.style.display = 'flex';
  document.getElementById('uploadStartBtn').disabled = true;
}

async function handlePdfFileSelected(file) {
  document.getElementById('uploadValidationError').style.display = 'none';
  document.getElementById('uploadSelectedInfo').style.display = 'none';
  STATE.uploadCtx.file = null;

  if (!file) return;

  // 1. Cek ekstensi .pdf
  if (!file.name.toLowerCase().endsWith('.pdf')) {
    showUploadError('Ekstensi file "' + file.name + '" tidak diperbolehkan. Wajib file berekstensi .pdf.');
    return;
  }

  // 2. Cek MIME type
  if (file.type && file.type.toLowerCase() !== 'application/pdf') {
    showUploadError('MIME type "' + file.type + '" bukan application/pdf.');
    return;
  }

  // 3. Cek ukuran file (maks 20 MB)
  if (file.size <= 0) {
    showUploadError('File PDF kosong (0 byte).');
    return;
  }
  if (file.size > APP_CONST.MAX_PDF_BYTES) {
    showUploadError('Ukuran file ' + formatBytes(file.size) + ' melebihi batas maksimum 20 MB.');
    return;
  }

  // 4. Cek magic bytes "%PDF-" ([0x25, 0x50, 0x44, 0x46, 0x2D])
  try {
    const buf = await file.slice(0, 8).arrayBuffer();
    const bytes = new Uint8Array(buf);
    const isPdfMagic = bytes.length >= 5 &&
      bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46 && bytes[4] === 0x2D;
    if (!isPdfMagic) {
      showUploadError('Header file (magic bytes) bukan %PDF- yang valid. File mungkin bukan PDF asli atau rusak.');
      return;
    }
  } catch (err) {
    showUploadError('Gagal membaca header file untuk verifikasi PDF: ' + err.message);
    return;
  }

  STATE.uploadCtx.file = file;
  document.getElementById('uploadFileName').textContent = file.name;
  document.getElementById('uploadFileMeta').textContent = formatBytes(file.size) + ' • MIME: ' + (file.type || 'application/pdf') + ' • Header %PDF- Terverifikasi';
  document.getElementById('uploadDesiredName').value = STATE.uploadCtx.suggestedName;
  document.getElementById('uploadSelectedInfo').style.display = 'block';
  document.getElementById('uploadStartBtn').disabled = false;
}

function arrayBufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + step));
  }
  return btoa(binary);
}

function setUploadProgress(pct, status, detail) {
  document.getElementById('uploadProgressArea').style.display = 'block';
  document.getElementById('uploadProgressPct').textContent = pct + '%';
  document.getElementById('uploadProgressFill').style.width = pct + '%';
  document.getElementById('uploadProgressStatus').textContent = status;
  if (detail !== undefined) document.getElementById('uploadProgressDetail').textContent = detail;
}

async function startChunkedPdfUpload() {
  const ctx = STATE.uploadCtx;
  if (!ctx.file || ctx.uploading) return;

  ctx.uploading = true;
  ctx.cancelled = false;
  document.getElementById('uploadStartBtn').disabled = true;
  document.getElementById('uploadCancelBtn').textContent = 'Batalkan';

  const file = ctx.file;
  const desiredName = document.getElementById('uploadDesiredName').value.trim() || ctx.suggestedName;
  const metaBase = {
    target_type: ctx.targetType,
    target_id: ctx.targetId,
    original_name: file.name,
    desired_name: desiredName,
    mime_type: file.type || 'application/pdf',
    file_size: file.size,
    actor: getActor()
  };

  try {
    let result;
    if (file.size <= APP_CONST.SINGLE_SHOT_LIMIT) {
      setUploadProgress(25, 'Membaca & mengodekan PDF...', 'Jalur cepat (file <= 1,2 MB)');
      const buf = await file.arrayBuffer();
      const b64 = arrayBufferToBase64(buf);
      setUploadProgress(65, 'Memvalidasi %PDF- & menyimpan ke Google Drive...', 'Harap tunggu sebentar...');
      result = await callGas('uploadPdfSingleShot', metaBase, b64, STATE.token);
    } else {
      const totalChunks = Math.ceil(file.size / APP_CONST.CHUNK_SIZE_BYTES);
      setUploadProgress(5, 'Menginisialisasi sesi upload chunked...', 'Total ' + totalChunks + ' bagian (@ 1 MB)');
      const initRes = await callGas('initPdfUpload', Object.assign({}, metaBase, { total_chunks: totalChunks }), STATE.token);
      ctx.activeUploadId = initRes.upload_id;

      for (let i = 0; i < totalChunks; i++) {
        if (ctx.cancelled) {
          await callGas('abortPdfUpload', ctx.activeUploadId, STATE.token);
          showToast('warning', 'Upload Dibatalkan', 'Potongan file sementara telah dibersihkan.');
          return;
        }
        const start = i * APP_CONST.CHUNK_SIZE_BYTES;
        const end = Math.min(file.size, start + APP_CONST.CHUNK_SIZE_BYTES);
        const buf = await file.slice(start, end).arrayBuffer();
        const b64 = arrayBufferToBase64(buf);

        const pct = Math.round(10 + ((i + 1) / totalChunks) * 75);
        setUploadProgress(pct, 'Mengunggah bagian ' + (i + 1) + ' dari ' + totalChunks + '...', formatBytes(end) + ' / ' + formatBytes(file.size));
        await callGas('uploadPdfChunk', ctx.activeUploadId, i, b64, STATE.token);
      }

      setUploadProgress(92, 'Menggabungkan file PDF & menyimpan ke folder desa...', 'Validasi ulang server-side...');
      result = await callGas('finalizePdfUpload', ctx.activeUploadId, STATE.token);
    }

    setUploadProgress(100, 'Upload selesai!', 'Tersimpan di Google Drive: ' + result.file.file_name);

    if (result.regulasiTim) {
      STATE.bootstrap.regulasiTim = result.regulasiTim;
      renderDesaView();
      renderDashboard();
    }
    if (result.detail) {
      STATE.activeDetail = result.detail;
      await refreshBootstrapQuiet();
      renderAllChromeBadges();
      renderActiveEvalViews();
    }

    showToast('success', 'PDF Berhasil Diunggah', result.file.file_name + ' (v' + result.file.versi + ', ' + formatBytes(result.file.size_bytes) + ')');
    setTimeout(function () { closeModal('modalUploadPdf'); }, 500);
  } catch (err) {
    if (ctx.activeUploadId) {
      try { await callGas('abortPdfUpload', ctx.activeUploadId, STATE.token); } catch (e) {}
    }
    showUploadError(err.message);
    showToast('error', 'Upload PDF Gagal', err.message, 7000);
  } finally {
    ctx.uploading = false;
    ctx.activeUploadId = '';
    document.getElementById('uploadCancelBtn').textContent = 'Tutup';
  }
}

async function cancelAndCloseUploadModal() {
  if (STATE.uploadCtx.uploading) {
    STATE.uploadCtx.cancelled = true;
    return;
  }
  closeModal('modalUploadPdf');
}

/* ==========================================================================
 * PDF VIEWER, REVISION HISTORY & EXCEPTION REASON MODALS
 * ========================================================================== */

function openPdfViewer(fileId, driveUrl, title, metaText) {
  document.getElementById('viewerTitle').textContent = title || 'Pratinjau Dokumen PDF';
  document.getElementById('viewerMeta').textContent = metaText || '';
  document.getElementById('viewerOpenDrive').href = driveUrl || ('https://drive.google.com/file/d/' + fileId + '/view');
  document.getElementById('viewerIframe').src = 'https://drive.google.com/file/d/' + encodeURIComponent(fileId) + '/preview';
  openModal('modalPdfViewer');
}

function closePdfViewer() {
  document.getElementById('viewerIframe').src = 'about:blank';
  closeModal('modalPdfViewer');
}

function openRevisionModal(targetType, targetId) {
  let item = null;
  if (targetType === 'checklist') {
    if (STATE.activeDetail) item = STATE.activeDetail.checklist.find(x => x.id_eval_doc === targetId);
    if (!item && STATE.bootstrap) item = STATE.bootstrap.regulasiTim.find(x => x.id_eval_doc === targetId);
  } else {
    if (STATE.activeDetail) item = STATE.activeDetail.penilaian.find(x => x.id_penilaian === targetId);
  }
  if (!item) return;

  const list = (item.riwayat_revisi || []).slice().reverse();
  document.getElementById('revModalTitle').textContent = 'Riwayat Revisi PDF — ' + (item.kode_item || item.kode);
  document.getElementById('revHistoryTbody').innerHTML = list.length === 0
    ? '<tr><td colspan="6" style="text-align:center;color:var(--text-muted);">Belum ada riwayat revisi.</td></tr>'
    : list.map(function (rev, idx) {
        return '<tr>' +
          '<td><span class="badge ' + (idx === 0 ? 'badge-success' : 'badge-muted') + '">v' + esc(rev.versi) + (idx === 0 ? ' (Aktif)' : '') + '</span></td>' +
          '<td><b>' + esc(rev.file_name) + '</b></td>' +
          '<td>' + formatBytes(rev.size_bytes) + '</td>' +
          '<td>' + esc(rev.uploaded_at) + '</td>' +
          '<td>' + esc(rev.aktor || '-') + '</td>' +
          '<td style="white-space:nowrap;">' +
            '<button class="btn btn-soft btn-xs" onclick="openPdfViewer(\'' + jsArg(rev.file_id) + '\',\'' + jsArg(rev.file_url) + '\',\'' + jsArg(rev.file_name) + '\',\'Versi ' + jsArg(rev.versi) + '\')">Preview</button> ' +
            '<a class="btn btn-outline btn-xs" href="' + escAttr(rev.file_url) + '" target="_blank" rel="noopener">Drive</a>' +
          '</td>' +
        '</tr>';
      }).join('');
  openModal('modalRevisionHistory');
}

function openExceptionModal(targetType, targetId, label, currentReason) {
  STATE.exceptionCtx = { targetType: targetType, targetId: targetId, label: label };
  document.getElementById('excItemLabel').textContent = label;
  document.getElementById('excAlasanInput').value = currentReason || '';
  openModal('modalException');
}

async function submitExceptionReason(e) {
  e.preventDefault();
  const alasan = document.getElementById('excAlasanInput').value.trim();
  if (alasan.length > 0 && alasan.length < 10) {
    showToast('warning', 'Alasan Terlalu Singkat', 'Tuliskan alasan pengecualian resmi minimal 10 karakter.');
    return;
  }
  setLoading(true, 'Menyimpan alasan pengecualian & mencatat Audit Log...');
  try {
    const res = await callGas('saveExceptionReason', {
      target_type: STATE.exceptionCtx.targetType,
      target_id: STATE.exceptionCtx.targetId,
      alasan: alasan
    }, STATE.token);
    closeModal('modalException');
    STATE.activeDetail = res.detail;
    await refreshBootstrapQuiet();
    renderAllChromeBadges();
    renderActiveEvalViews();
    showToast('success', 'Dicatat di Audit Log', alasan ? 'Alasan pengecualian resmi tersimpan.' : 'Pengecualian resmi dicabut.');
  } catch (err) {
    showToast('error', 'Gagal Menyimpan', err.message);
  } finally {
    setLoading(false);
  }
}

async function refreshBootstrapQuiet() {
  if (!STATE.token) return;
  try {
    STATE.bootstrap = await callGas('getBootstrapData', STATE.token);
    renderDashboard();
    populateEvalSwitcher();
  } catch (e) {}
}

/* ==========================================================================
 * HAPUS EVALUASI & HAPUS DESA (TIM EVALUASI KECAMATAN)
 * ========================================================================== */

async function confirmDeleteEvaluasi(idEval, label) {
  const ok = await customConfirm(
    'Hapus Evaluasi Desa',
    'Yakin ingin menghapus sesi evaluasi <b>' + esc(label) + '</b>?<br><br>' +
    '&bull; Seluruh checklist dokumen, lembar kerja (1.1–2.4.7), dan kesimpulan akan dihapus permanen.<br>' +
    '&bull; Folder Google Drive evaluasi akan dipindahkan ke <b>Sampah (Trash)</b>.<br>' +
    '&bull; Tindakan ini dicatat di <b>Log Audit</b>.',
    'Ya, Hapus Evaluasi',
    'Batal'
  );
  if (!ok) return;

  setLoading(true, 'Menghapus sesi evaluasi desa...');
  try {
    const res = await callGas('deleteEvaluasi', idEval, STATE.token);
    STATE.bootstrap = res.data;
    if (STATE.activeEvalId === idEval) {
      const remaining = STATE.bootstrap.evaluasi || [];
      STATE.activeEvalId = remaining.length > 0 ? remaining[0].id_evaluasi : '';
      STATE.activeDetail = null;
      STATE.dirtyPenilaian = {};
      if (STATE.activeEvalId) {
        STATE.activeDetail = await callGas('getEvaluasiDetail', STATE.activeEvalId, STATE.token);
      }
    }
    populateEvalSwitcher();
    renderAllChromeBadges();
    renderDashboard();
    renderDesaView();
    renderActiveEvalViews();
    if (STATE.view !== 'dashboard' && !STATE.activeEvalId) {
      navigate('dashboard');
    }
    showToast('success', 'Evaluasi Dihapus', res.deleted_label + ' berhasil dihapus.');
  } catch (err) {
    showToast('error', 'Gagal Menghapus', err.message, 6000);
  } finally {
    setLoading(false);
  }
}

async function confirmDeleteDesa(idDesa, namaDesa) {
  const evalCount = (STATE.bootstrap && STATE.bootstrap.evaluasi || []).filter(e => e.id_desa === idDesa).length;
  const ok = await customConfirm(
    'Hapus Desa & Seluruh Evaluasinya',
    'Yakin ingin menghapus <b>' + esc(namaDesa) + '</b> beserta <b>' + evalCount + ' sesi evaluasi</b>?<br><br>' +
    '&bull; Data desa, seluruh checklist, lembar kerja, dan kesimpulan akan <b>terhapus total</b>.<br>' +
    '&bull; Folder Google Drive terkait dipindahkan ke <b>Sampah (Trash)</b>.<br>' +
    '&bull; Tindakan ini dicatat di <b>Log Audit</b>.',
    'Ya, Hapus Desa',
    'Batal'
  );
  if (!ok) return;

  setLoading(true, 'Menghapus desa dan seluruh evaluasinya...');
  try {
    const res = await callGas('deleteDesa', idDesa, STATE.token);
    STATE.bootstrap = res.data;
    const stillExists = (STATE.bootstrap.evaluasi || []).some(e => e.id_evaluasi === STATE.activeEvalId);
    if (!stillExists) {
      const remaining = STATE.bootstrap.evaluasi || [];
      STATE.activeEvalId = remaining.length > 0 ? remaining[0].id_evaluasi : '';
      STATE.activeDetail = null;
      STATE.dirtyPenilaian = {};
      if (STATE.activeEvalId) {
        STATE.activeDetail = await callGas('getEvaluasiDetail', STATE.activeEvalId, STATE.token);
      }
    }
    populateEvalSwitcher();
    renderAllChromeBadges();
    renderDashboard();
    renderDesaView();
    renderActiveEvalViews();
    showToast('success', 'Desa Dihapus', res.deleted_label + ' beserta ' + res.stats.evaluasi + ' evaluasinya telah dihapus.');
  } catch (err) {
    showToast('error', 'Gagal Menghapus Desa', err.message, 6000);
  } finally {
    setLoading(false);
  }
}
