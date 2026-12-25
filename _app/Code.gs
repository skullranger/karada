const TZ = 'Asia/Jakarta';
const SESSION_SECONDS = 3600;
const SESSION_MAX_MS = 12 * 3600 * 1000;
const ACCESS = ['email', 'nip', 'enabled'];
const PROFILE = ['owner', 'name', 'gender', 'height', 'dob'];
const SIGNUPS = ['owner', 'email', 'nip', 'enabled', 'name', 'gender', 'height', 'dob'];
const METRICS = {
  height: [100, 199.5, 2], weight: [0.1, 135, 10], bmi: [2.5, 90, 10],
  fat: [5, 50, 10], visceral: [0.5, 30, 2], mus_whole: [5, 60, 10],
  resting: [385, 3999, 1], bodyage: [18, 80, 1],
  sub_whole: [5, 60, 10], sub_trunk: [5, 60, 10],
  sub_arms: [5, 60, 10], sub_legs: [5, 60, 10],
  mus_trunk: [5, 50, 10], mus_arms: [5, 60, 10], mus_legs: [5, 70, 10],
  waist: [40, 200, 10], cond: [0, 1, 1],
  sa_sub_whole: [-2, 2, 1], sa_sub_trunk: [-2, 2, 1], sa_sub_arms: [-2, 2, 1], sa_sub_legs: [-2, 2, 1],
  sa_mus_whole: [-2, 2, 1], sa_mus_trunk: [-2, 2, 1], sa_mus_arms: [-2, 2, 1], sa_mus_legs: [-2, 2, 1]
};
const PLAN = ['owner', 'updated', 'goal', 'start_date', 'start_weight', 'target_weight', 'target_date',
  'baseline_min', 'activity', 'place', 'show_kcal'];
const CHECKIN = ['owner', 'week_start', 'days', 'barrier', 'strength'];
const CHECKIN_BARRIERS = ['none', 'time', 'forgot', 'hard', 'sick'];
const PLAN_GOALS = ['lose', 'recomp', 'maintain'];
const PLAN_ACTIVITY = ['inactive', 'low', 'active', 'very'];
const PLAN_PLACES = ['none', 'dumbbell', 'gym'];
const REMIND = ['owner', 'email', 'name', 'channel', 'phone', 'day', 'hour', 'last_week', 'last_status', 'last_at'];
const REMIND_CHANNELS = ['off', 'email', 'wa', 'both'];
/* Daftar admin diisi di tab CONFIG (ADMIN_EMAILS), tidak ditulis di kode karena kode ini publik. */
const DEFAULT_ADMINS = '';
const DEFAULT_APP_URL = 'https://tinyurl.com/KaradaCiputat';
const DAY_NAMES = ['', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu', 'Minggu'];
const LEGACY_WIDTH = { AKSES: 3, PROFIL: 4, PENDAFTARAN: 7, PENGUKURAN: 17, RENCANA: 11, CHECKIN: 4 };
const MEASURE = ['owner', 'date'].concat(Object.keys(METRICS));
const SESSION_ERROR = 'Sesi berakhir atau akses sudah dinonaktifkan. Masuk kembali.';
const LOGIN_ERROR = 'Verifikasi Google gagal. Mulai ulang proses masuk.';

class KaradaError extends Error {}

function doGet(e) {
  const p = e && e.parameter || {};
  const page = HtmlService.createTemplateFromFile('Index');
  page.oauthState = boundedText_(p.state, 100);
  page.oauthCode = boundedText_(p.code, 2048);
  page.oauthError = !!p.error;
  page.embed = p.embed === '1';
  page.appHome = appHome_();
  /* ALLOWALL: aplikasi boleh tampil di dalam halaman GitHub (skullranger.github.io/karada),
     sehingga pita peringatan Apps Script tidak muncul. */
  return page.evaluate().setTitle('Karada Track | PLN UP3 Ciputat')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}

/* Alamat utama aplikasi bila login diarahkan ke halaman GitHub; kosong bila masih ke script.google.com. */
function appHome_() {
  const redirect = PropertiesService.getScriptProperties().getProperty('OAUTH_REDIRECT_URI') || '';
  return GITHUB_HOME_.test(redirect) ? redirect : '';
}
const GITHUB_HOME_ = /^https:\/\/[a-z0-9-]+\.github\.io\/[A-Za-z0-9_-]+\/$/;

/* Google mengirim hasil login sebagai formulir (response_mode=form_post), sehingga
   parameter authuser tidak masuk ke alamat dan tidak memicu error multi-akun. */
function doPost(e) {
  return doGet(e);
}

function startGoogleLogin(challenge) {
  return result_(function () {
    if (!validSecret_(challenge)) throw new KaradaError(LOGIN_ERROR);
    const config = config_();
    const state = Utilities.getUuid() + Utilities.getUuid();
    CacheService.getScriptCache().put('oauth:' + state, challenge, 600);
    return 'https://accounts.google.com/o/oauth2/v2/auth?' + query_({
      client_id: config.clientId, redirect_uri: config.redirect,
      response_type: 'code', scope: 'openid email', state: state,
      access_type: 'online', prompt: 'select_account',
      /* Halaman GitHub statis tidak bisa menerima POST, jadi hasil login dikirim lewat alamat. */
      response_mode: GITHUB_HOME_.test(config.redirect) ? 'query' : 'form_post'
    });
  });
}

function finishGoogleLogin(state, code, verifier, sessionToken) {
  return result_(function () {
    if (!/^[a-f0-9-]{72}$/.test(state) || !boundedText_(code, 2048) ||
        !validSecret_(verifier) || !validSecret_(sessionToken) || verifier === sessionToken) {
      throw new KaradaError(LOGIN_ERROR);
    }
    const cache = CacheService.getScriptCache();
    const key = 'oauth:' + state;
    locked_(function () {
      if (cache.get(key) !== hash_(verifier)) throw new KaradaError(LOGIN_ERROR);
      cache.remove(key);
    });
    const config = config_();
    const tokens = googleJson_('https://oauth2.googleapis.com/token', {
      method: 'post',
      payload: {
        code: code, client_id: config.clientId, client_secret: config.clientSecret,
        redirect_uri: config.redirect, grant_type: 'authorization_code'
      }
    });
    if (!tokens.access_token) throw new KaradaError(LOGIN_ERROR);
    const info = googleJson_('https://openidconnect.googleapis.com/v1/userinfo', {
      headers: { Authorization: 'Bearer ' + tokens.access_token }
    });
    const email = gmail_(info.email);
    if (!email || info.email_verified !== true || !/^\d{6,30}$/.test(info.sub)) {
      throw new KaradaError('Gunakan akun Gmail pribadi yang sudah terverifikasi.');
    }
    const owner = 'sub:' + info.sub;
    return locked_(function () {
      const db = database_();
      const session = { email: email, owner: owner, started: Date.now() };
      const access = accessFor_(db, session);
      if (access.blocked) throw new KaradaError('Akses akun ini dinonaktifkan. Hubungi pengelola Karada Track.');
      const data = access.nip ? snapshot_(db, session, access) : { needsRegistration: true, email: email };
      cache.put(sessionKey_(sessionToken), JSON.stringify(session), SESSION_SECONDS);
      return data;
    });
  });
}

function karada(action, token, payload) {
  return result_(function () {
    if (!validSecret_(token)) throw new KaradaError(SESSION_ERROR);
    const cache = CacheService.getScriptCache();
    const key = sessionKey_(token);
    const readOnly = action === 'load' || action === 'admin' || action === 'admin_wa_test' || action === 'logout';
    let ctx = null;
    const body = function () {
      if (action === 'logout') {
        cache.remove(key);
        return null;
      }
      const session = JSON.parse(cache.get(key) || 'null');
      if (!session || Date.now() - (session.started || 0) > SESSION_MAX_MS) {
        cache.remove(key);
        throw new KaradaError(SESSION_ERROR);
      }
      const db = database_();
      const access = accessFor_(db, session);
      if (access.blocked) {
        cache.remove(key);
        throw new KaradaError(SESSION_ERROR);
      }
      cache.put(key, JSON.stringify(session), SESSION_SECONDS);
      ctx = { db: db, session: session, access: access };
      if (action === 'register') {
        if (access.nip) return snapshot_(db, session, access);
        const profile = validateProfile_(payload);
        const nip = normalizeNip_(payload.nip);
        if (!validNip_(nip)) throw new KaradaError('Isi NIP PLN dengan 3–30 huruf atau angka.');
        const sheet = signupTable_(db, true);
        const values = [session.owner, session.email, nip, true, profile.name, profile.gender, profile.height, profile.dob];
        writeRow_(sheet, null, values, 3, SIGNUPS.length);
        SpreadsheetApp.flush();
        ctx.access = { nip: nip, signup: { values: values } };
        return NEED_SNAPSHOT_;
      }
      if (!access.nip && action === 'load') return { needsRegistration: true, email: session.email };
      if (action === 'load') return NEED_SNAPSHOT_;
      if (!access.nip) throw new KaradaError('Selesaikan pendaftaran untuk membuka Karada Track.');
      const recordsSheet = table_(db, 'PENGUKURAN', MEASURE);
      const profileSheet = table_(db, 'PROFIL', PROFILE);
      const records = owned_(recordsSheet, MEASURE, session.owner);
      if (action === 'profile') {
        const profile = validateProfile_(payload);
        if (access.signup) {
          const sheet = signupTable_(db);
          const dob = payload.dob === undefined ? access.signup.values.at(-1) : profile.dob;
          sheet.getRange(access.signup.row, SIGNUPS.length).setNumberFormat('@');
          sheet.getRange(access.signup.row, 5, 1, 4)
            .setValues([[profile.name, profile.gender, profile.height, dob]]);
        } else {
          const row = owned_(profileSheet, PROFILE, session.owner)[0];
          const dob = payload.dob === undefined ? row?.values.at(-1) ?? '' : profile.dob;
          writeRow_(profileSheet, row, [session.owner, profile.name, profile.gender, profile.height, dob], 3, PROFILE.length);
        }
      } else if (action === 'save') {
        if (!access.signup && !owned_(profileSheet, PROFILE, session.owner).length) {
          throw new KaradaError('Lengkapi profil sebelum mencatat pengukuran.');
        }
        const measurement = validateMeasurement_(payload);
        const existing = records.find(item => item.values[1] === measurement.date);
        const warnings = measurementWarnings_(measurement, records);
        if (warnings.length && payload.confirmMeasurement !== true) return { warnings: warnings };
        if (existing && payload.replace !== true) return { duplicate: true };
        writeRow_(recordsSheet, existing, MEASURE.map(k => k === 'owner' ? session.owner : measurement[k]), 2);
      } else if (action === 'checkin') {
        const week = checkinWeek_(planFor_(db, session));
        const checkin = validateCheckin_(payload, week);
        const sheet = checkinTable_(db, true);
        const row = owned_(sheet, CHECKIN, session.owner).find(item => item.values[1] === week);
        writeRow_(sheet, row, [session.owner, week, checkin.days, checkin.barrier, checkin.strength], 2);
      } else if (action === 'plan' || action === 'plan_clear') {
        const sheet = planTable_(db, action === 'plan');
        const row = sheet ? owned_(sheet, PLAN, session.owner) : [];
        if (action === 'plan') {
          const plan = validatePlan_(payload);
          const updated = Utilities.formatDate(new Date(), TZ, "yyyy-MM-dd'T'HH:mm:ss");
          writeRow_(sheet, row[0], [session.owner, updated].concat(PLAN.slice(2).map(k => plan[k])), 4, 7);
        } else {
          for (let i = row.length - 1; i >= 0; i--) sheet.deleteRow(row[i].row);
          clearCheckins_(db, session);
        }
      } else if (action === 'reminder') {
        const setting = validateReminder_(payload);
        const sheet = remindTable_(db, true);
        const row = owned_(sheet, REMIND, session.owner)[0];
        const keep = row ? row.values.slice(7) : ['', '', ''];
        const name = profileName_(db, session, access);
        writeRow_(sheet, row, [session.owner, session.email, name, setting.channel, setting.phone, setting.day, setting.hour].concat(keep), 5, 8);
      } else if (action === 'reminder_test') {
        const cache = CacheService.getScriptCache();
        if (cache.get('rt:' + session.owner)) throw new KaradaError('Tunggu 5 menit sebelum mengirim uji coba lagi.');
        const sheet = remindTable_(db, false);
        const row = sheet ? owned_(sheet, REMIND, session.owner)[0] : null;
        if (!row || row.values[3] === 'off') throw new KaradaError('Simpan pengaturan pengingat terlebih dulu.');
        cache.put('rt:' + session.owner, '1', 300);
        const status = sendReminder_(db, row.values, reminderMessage_(db, row.values, true)).status;
        ctx.extra = { testStatus: status };
        return NEED_SNAPSHOT_;
      } else if (action === 'admin' || action === 'admin_trigger') {
        if (!isAdmin_(db, session.email)) throw new KaradaError('Menu ini khusus pengelola.');
        if (action === 'admin_trigger') installReminderTrigger_();
        return adminOverview_(db);
      } else if (action === 'admin_wa') {
        if (!isAdmin_(db, session.email)) throw new KaradaError('Menu ini khusus pengelola.');
        saveWaConfig_(db, payload || {});
        return adminOverview_(db);
      } else if (action === 'admin_wa_test') {
        if (!isAdmin_(db, session.email)) throw new KaradaError('Menu ini khusus pengelola.');
        const phone = normalizePhone_(payload && payload.phone);
        if (!phone) throw new KaradaError('Nomor tujuan tidak valid. Contoh 081234567890.');
        const cache = CacheService.getScriptCache();
        if (cache.get('wat:' + session.owner)) throw new KaradaError('Tunggu 30 detik sebelum mengirim uji coba lagi.');
        cache.put('wat:' + session.owner, '1', 30);
        const status = sendWatzap_(db, phone, 'Uji coba Karada Track PLN UP3 Ciputat: koneksi WhatsApp berhasil. Pesan ini dikirim dari Panel pengelola.');
        return Object.assign(adminOverview_(db), { waTest: status });
      } else if (action === 'delete') {
        const date = date_(payload && payload.date);
        const record = records.find(item => item.values[1] === date);
        if (record) recordsSheet.deleteRow(record.row);
      } else if (action === 'clear') {
        for (let i = records.length - 1; i >= 0; i--) recordsSheet.deleteRow(records[i].row);
        const planSheet = planTable_(db, false);
        const planRows = planSheet ? owned_(planSheet, PLAN, session.owner) : [];
        for (let i = planRows.length - 1; i >= 0; i--) planSheet.deleteRow(planRows[i].row);
        clearCheckins_(db, session);
        const remindSheet = remindTable_(db, false);
        const remindRows = remindSheet ? owned_(remindSheet, REMIND, session.owner) : [];
        for (let i = remindRows.length - 1; i >= 0; i--) remindSheet.deleteRow(remindRows[i].row);
      } else if (action !== 'load') {
        throw new KaradaError('Permintaan tidak dikenal.');
      }
      SpreadsheetApp.flush();
      if (action === 'profile') ctx.access = accessFor_(db, session);
      return NEED_SNAPSHOT_;
    };
    const out = readOnly || action === 'reminder_test' ? body() : locked_(body);
    if (out !== NEED_SNAPSHOT_) return out;
    return Object.assign(snapshot_(ctx.db, ctx.session, ctx.access), ctx.extra || {});
  });
}

const NEED_SNAPSHOT_ = { snapshot: true };

function config_() {
  const p = PropertiesService.getScriptProperties().getProperties();
  if (!p.OAUTH_CLIENT_ID || !p.OAUTH_CLIENT_SECRET ||
      !(/^https:\/\/script\.google\.com\/(?:a\/~\/)?macros\/s\/[A-Za-z0-9_-]+\/exec$/.test(p.OAUTH_REDIRECT_URI || '') ||
        GITHUB_HOME_.test(p.OAUTH_REDIRECT_URI || ''))) {
    throw new KaradaError('Login belum dikonfigurasi oleh pengelola.');
  }
  return { clientId: p.OAUTH_CLIENT_ID, clientSecret: p.OAUTH_CLIENT_SECRET, redirect: p.OAUTH_REDIRECT_URI };
}

function database_() {
  const id = PropertiesService.getScriptProperties().getProperty('SHEET_ID');
  if (!/^[A-Za-z0-9_-]{20,}$/.test(id || '')) throw new KaradaError('Database belum dikonfigurasi oleh pengelola.');
  return SpreadsheetApp.openById(id);
}

/* Lembar yang sudah diperiksa dalam satu eksekusi tidak diperiksa ulang.
   Hasil pemeriksaan judul kolom juga disimpan di cache 6 jam agar tiap simpan lebih cepat. */
const tableMemo_ = {};
function table_(db, name, headers) {
  if (tableMemo_[name]) return tableMemo_[name];
  const sheet = db.getSheetByName(name);
  const invalid = 'Struktur database perlu diperiksa oleh pengelola.';
  if (!sheet) throw new KaradaError(invalid);
  const schemaKey = 'schema:' + name + ':' + headers.length + ':' + Utilities.base64EncodeWebSafe(
    Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, headers.join('|'))).slice(0, 12);
  const schemaCache = CacheService.getScriptCache();
  if (schemaCache.get(schemaKey)) return (tableMemo_[name] = sheet);
  tableMemo_[name] = checkTable_(sheet, name, headers, invalid);
  schemaCache.put(schemaKey, '1', 21600);
  return tableMemo_[name];
}

function checkTable_(sheet, name, headers, invalid) {
  const width = sheet.getMaxColumns();
  const current = sheet.getRange(1, 1, 1, Math.min(width, headers.length)).getValues()[0];
  let known = 0;
  while (known < current.length && current[known] === headers[known]) known++;
  if (known === headers.length) return sheet;
  if (known < (LEGACY_WIDTH[name] || headers.length) || current.slice(known).some(value => value !== '')) {
    throw new KaradaError(invalid);
  }
  const lastRow = sheet.getLastRow();
  const existing = Math.min(width, headers.length) - known;
  if (lastRow > 1 && existing > 0 && !sheet.getRange(2, known + 1, lastRow - 1, existing).isBlank()) {
    throw new KaradaError('Kolom baru di tab ' + name + ' perlu diperiksa oleh pengelola.');
  }
  if (width < headers.length) sheet.insertColumnsAfter(width, headers.length - width);
  sheet.getRange(1, known + 1, 1, headers.length - known).setValues([headers.slice(known)]);
  return sheet;
}

function signupTable_(db, create) {
  let sheet = db.getSheetByName('PENDAFTARAN');
  if (!sheet && !create) return null;
  if (!sheet) sheet = db.insertSheet('PENDAFTARAN');
  if (sheet.getLastRow() === 0) {
    if (!create) return null;
    sheet.getRange(1, 1, 1, SIGNUPS.length).setValues([SIGNUPS]);
    sheet.setFrozenRows(1);
  }
  return table_(db, 'PENDAFTARAN', SIGNUPS);
}

/* Tab RENCANA dibuat otomatis. Spreadsheet tetap privat: hanya pemilik dan admin
   yang dapat membukanya; pegawai hanya membaca rencana miliknya lewat aplikasi. */
function planTable_(db, create) {
  let sheet = db.getSheetByName('RENCANA');
  if (!sheet && !create) return null;
  if (!sheet) sheet = db.insertSheet('RENCANA');
  if (sheet.getLastRow() === 0) {
    if (!create) return null;
    sheet.getRange(1, 1, 1, PLAN.length).setValues([PLAN]);
    sheet.setFrozenRows(1);
  }
  return table_(db, 'RENCANA', PLAN);
}

function checkinWeek_(plan) {
  if (!plan || !isoDate_(plan.start_date)) return '';
  const today = Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd');
  const start = Date.parse(plan.start_date);
  const weekMs = 7 * 86400000;
  const elapsed = Math.floor((Date.parse(today) - start) / weekMs);
  return elapsed < 1 ? '' : new Date(start + (elapsed - 1) * weekMs).toISOString().slice(0, 10);
}

function validateCheckin_(input, week) {
  if (!week || input?.week !== week) throw new KaradaError('Periode check-in sudah berganti. Muat ulang halaman.');
  if (!Number.isInteger(input.days) || input.days < 0 || input.days > 7 ||
      !Number.isInteger(input.strength) || input.strength < 0 || input.strength > 7 ||
      !CHECKIN_BARRIERS.includes(input.barrier)) {
    throw new KaradaError('Isi jumlah hari gerak, sesi latihan kekuatan, dan kendalanya.');
  }
  return { days: input.days, barrier: input.barrier, strength: input.strength };
}

function checkinTable_(db, create) {
  let sheet = db.getSheetByName('CHECKIN');
  if (!sheet && !create) return null;
  if (!sheet) sheet = db.insertSheet('CHECKIN');
  if (sheet.getLastRow() === 0) {
    if (!create) return null;
    sheet.getRange(1, 1, 1, CHECKIN.length).setValues([CHECKIN]);
    sheet.setFrozenRows(1);
  }
  return table_(db, 'CHECKIN', CHECKIN);
}

/* Seluruh check-in sejak rencana dimulai. Dipakai klien untuk menyesuaikan target gerak. */
function checkinsFor_(db, session, plan) {
  const sheet = plan ? checkinTable_(db, false) : null;
  if (!sheet) return [];
  return owned_(sheet, CHECKIN, session.owner)
    .filter(item => isoDate_(item.values[1]) && item.values[1] >= plan.start_date)
    .map(item => ({
      week: item.values[1], days: Number(item.values[2]), barrier: String(item.values[3] || 'none'),
      strength: item.values[4] === '' ? null : Number(item.values[4])
    }))
    .sort((a, b) => a.week.localeCompare(b.week));
}

function clearCheckins_(db, session) {
  const sheet = checkinTable_(db, false);
  const rows = sheet ? owned_(sheet, CHECKIN, session.owner) : [];
  for (let i = rows.length - 1; i >= 0; i--) sheet.deleteRow(rows[i].row);
}

function validatePlan_(input) {
  const invalid = 'Isian rencana tidak valid. Periksa kembali.';
  if (!input || typeof input !== 'object') throw new KaradaError(invalid);
  const goal = input.goal;
  if (!PLAN_GOALS.includes(goal) || !PLAN_ACTIVITY.includes(input.activity) || !PLAN_PLACES.includes(input.place) ||
      typeof input.show_kcal !== 'boolean') throw new KaradaError(invalid);
  const start = date_(input.start_date);
  const startWeight = metric_('weight', input.start_weight);
  const target = metric_('weight', input.target_weight);
  const baseline = input.baseline_min;
  if (startWeight === '' || target === '' || !Number.isInteger(baseline) || baseline < 0 || baseline > 2000) {
    throw new KaradaError(invalid);
  }
  let targetDate = '';
  if (goal === 'maintain') {
    if (target !== startWeight || input.target_date !== '') throw new KaradaError(invalid);
  } else {
    if (!isoDate_(input.target_date) || input.target_date <= start || target >= startWeight) throw new KaradaError(invalid);
    targetDate = input.target_date;
    const weeks = (new Date(targetDate + 'T00:00:00Z') - new Date(start + 'T00:00:00Z')) / 604800000;
    if ((startWeight - target) / weeks > 1.0001) throw new KaradaError('Laju penurunan maksimal 1 kg per minggu.');
    if (weeks > 156) throw new KaradaError('Tanggal target maksimal 3 tahun dari awal rencana.');
  }
  return {
    goal: goal, start_date: start, start_weight: startWeight, target_weight: target, target_date: targetDate,
    baseline_min: baseline, activity: input.activity, place: input.place, show_kcal: input.show_kcal
  };
}

function planFor_(db, session) {
  const sheet = planTable_(db, false);
  const row = sheet ? owned_(sheet, PLAN, session.owner)[0] : null;
  if (!row) return null;
  const plan = Object.fromEntries(PLAN.slice(1).map((key, i) => [key, row.values[i + 1]]));
  plan.show_kcal = plan.show_kcal !== false && String(plan.show_kcal).toUpperCase() !== 'FALSE';
  plan.baseline_min = Number(plan.baseline_min) || 0;
  plan.updated = String(plan.updated);
  return PLAN_GOALS.includes(plan.goal) && isoDate_(plan.start_date) ? plan : null;
}

function accessFor_(db, session) {
  const roster = rosterAccess_(db, session.email);
  if (roster?.blocked) return roster;
  const sheet = signupTable_(db);
  const signups = sheet ? owned_(sheet, SIGNUPS, session.owner) : [];
  if (!signups.length) return roster || {};
  const signup = signups[0];
  const [, email, rawNip, enabled] = signup.values;
  const nip = normalizeNip_(rawNip);
  if (signups.length !== 1 || gmail_(email) !== session.email || !validNip_(nip) || !enabled_(enabled)) {
    return { blocked: true };
  }
  return { nip: roster?.nip || nip, signup: signup, fromRoster: !!roster };
}

function rosterAccess_(db, email) {
  const sheet = table_(db, 'AKSES', ACCESS);
  if (sheet.getLastRow() < 2) return null;
  const roster = sheet.getRange(2, 1, sheet.getLastRow() - 1, ACCESS.length).getDisplayValues();
  const matches = roster.filter(row => gmail_(row[0]) === email);
  if (!matches.length) return null;
  if (matches.length !== 1) return { blocked: true };
  const [, rawNip, enabled] = matches[0];
  const nip = normalizeNip_(rawNip);
  if (!validNip_(nip) || !enabled_(enabled) ||
      roster.filter(row => normalizeNip_(row[1]) === nip).length !== 1) return { blocked: true };
  return { nip: nip, fromRoster: true };
}

function enabled_(value) {
  return /^(TRUE|YA|AKTIF|1|BENAR)$/i.test(String(value).trim());
}

function normalizeNip_(value) {
  return typeof value === 'string' ? value.trim().toUpperCase() : '';
}

function validNip_(value) {
  return /^[A-Z0-9]{3,30}$/.test(value);
}

function owned_(sheet, headers, owner) {
  if (sheet.getLastRow() < 2) return [];
  const matches = sheet.getRange(2, 1, sheet.getLastRow() - 1, 1).createTextFinder(owner)
    .matchEntireCell(true).matchCase(true).findAll();
  if (!matches.length) return [];
  const rows = matches.map(cell => cell.getRow()).sort((a, b) => a - b);
  const first = rows[0];
  const values = sheet.getRange(first, 1, rows[rows.length - 1] - first + 1, headers.length).getValues();
  return rows.map(row => ({ row: row, values: values[row - first] }))
    .filter(item => item.values[0] === owner);

}

function snapshot_(db, session, access) {
  const profile = access.signup ? access.signup.values.slice(4) :
    owned_(table_(db, 'PROFIL', PROFILE), PROFILE, session.owner)[0]?.values.slice(1);
  const records = owned_(table_(db, 'PENGUKURAN', MEASURE), MEASURE, session.owner);
  const plan = planFor_(db, session);
  return {
    profile: {
      email: session.email, nip: access.nip, fromRoster: !!access.fromRoster,
      name: profile ? String(profile[0]) : '', gender: profile ? String(profile[1]) : '',
      height: profile ? profile[2] : '', dob: isoDate_(profile?.[3]) ? profile[3] : ''
    },
    plan: plan,
    checkinWeek: checkinWeek_(plan),
    reminder: reminderFor_(db, session),
    isAdmin: isAdmin_(db, session.email),
    checkins: checkinsFor_(db, session, plan),
    records: records.map(item => Object.fromEntries(MEASURE.slice(1).map((key, i) => [
      key, item.values[i + 1] === '' ? null : item.values[i + 1]
    ]))).sort((a, b) => a.date.localeCompare(b.date))
  };
}

function writeRow_(sheet, existing, cells, textColumns, trailingTextColumn) {
  const row = existing ? existing.row : sheet.getLastRow() + 1;
  if (row > sheet.getMaxRows()) sheet.insertRowsAfter(sheet.getMaxRows(), 100);
  sheet.getRange(row, 1, 1, textColumns).setNumberFormat('@');
  if (trailingTextColumn) sheet.getRange(row, trailingTextColumn).setNumberFormat('@');
  sheet.getRange(row, 1, 1, cells.length).setValues([cells]);
}

function validateProfile_(input) {
  const name = boundedText_(input && input.name, 80).trim().normalize('NFC');
  if (!name || !/^[\p{L}\p{N}][\p{L}\p{M}\p{N} .,'’()-]*$/u.test(name)) {
    throw new KaradaError('Isi nama dengan huruf atau angka serta tanda baca nama yang wajar.');
  }
  const gender = input.gender || '';
  if (!['', 'female', 'male'].includes(gender)) throw new KaradaError('Pilihan jenis kelamin tidak valid.');
  const dob = input.dob ?? '';
  if (dob !== '' && (!isoDate_(dob) || dob > Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd'))) {
    throw new KaradaError('Tanggal lahir harus valid dan tidak boleh melewati hari ini.');
  }
  return { name: name, gender: gender, height: metric_('height', input.height), dob: dob };
}

function isoDate_(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value + 'T00:00:00Z');
  return !isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function validateMeasurement_(input) {
  const date = date_(input && input.date);
  const row = { date: date };
  Object.keys(METRICS).forEach(key => row[key] = metric_(key, input[key]));
  if (row.weight === '') throw new KaradaError('Berat badan wajib diisi.');
  if (row.bmi === '' && row.height !== '') {
    const bmi = Math.round(row.weight / ((row.height / 100) ** 2) * 10) / 10;
    if (bmi >= METRICS.bmi[0] && bmi <= METRICS.bmi[1]) row.bmi = bmi;
  }
  return row;
}

function measurementWarnings_(row, records) {
  const warnings = [];
  if (row.height !== '' && row.bmi !== '') {
    const expected = Math.round(row.weight / ((row.height / 100) ** 2) * 10) / 10;
    if (Math.abs(row.bmi - expected) > 0.5) warnings.push('BMI yang diisi berbeda dari hitungan berat dan tinggi. Cek kembali angka di layar alat.');
  }
  const day = Date.parse(row.date);
  const jump = records.map(item => item.values).some(cells => cells[1] !== row.date && isoDate_(cells[1]) &&
    typeof cells[3] === 'number' && Math.abs(Date.parse(cells[1]) - day) <= 7 * 86400000 && Math.abs(row.weight - cells[3]) >= 5);
  if (jump) warnings.push('Berat berbeda 5 kg atau lebih dari catatan lain dalam rentang 7 hari. Cek angka dan satuannya.');
  return warnings;
}

function metric_(key, value) {
  if (value === null || value === '' || value === undefined) return '';
  const [min, max, step] = METRICS[key];
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max ||
      Math.abs(value * step - Math.round(value * step)) > 1e-7) {
    throw new KaradaError('Nilai pengukuran di luar rentang atau ketelitian yang didukung.');
  }
  return value;
}

function date_(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new KaradaError('Tanggal tidak valid.');
  const date = new Date(value + 'T00:00:00Z');
  if (isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value ||
      value < '2012-01-01' || value > Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd')) {
    throw new KaradaError('Tanggal pengukuran harus valid dan tidak melebihi hari ini.');
  }
  return value;
}

function gmail_(value) {
  const email = String(value || '').trim().toLowerCase();
  const match = /^([a-z0-9.]+)@gmail\.com$/.exec(email);
  return match && match[1].replace(/\./g, '') ? match[1].replace(/\./g, '') + '@gmail.com' : '';
}

function googleJson_(url, options) {
  try {
    const response = UrlFetchApp.fetch(url, Object.assign({ muteHttpExceptions: true, followRedirects: false }, options));
    if (response.getResponseCode() === 200) return JSON.parse(response.getContentText());
  } catch (_) {}
  throw new KaradaError(LOGIN_ERROR);
}

function boundedText_(value, max) {
  return typeof value === 'string' && value.length <= max ? value : '';
}

function validSecret_(value) {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{43}$/.test(value);
}

function hash_(value) {
  const bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, value, Utilities.Charset.UTF_8);
  return Utilities.base64EncodeWebSafe(bytes).replace(/=+$/, '');
}

function sessionKey_(token) {
  return 'session:' + hash_(token);
}

function query_(params) {
  return Object.keys(params).map(key => key + '=' + encodeURIComponent(params[key])).join('&');
}

function locked_(run) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) throw new KaradaError('Aplikasi sedang sibuk. Coba lagi.');
  try { return run(); } finally { lock.releaseLock(); }
}

function result_(run) {
  try { return { ok: true, data: run() }; }
  catch (error) {
    const message = error instanceof KaradaError ? error.message : 'Aplikasi belum dapat menyelesaikan permintaan. Coba lagi atau hubungi pengelola.';
    return { ok: false, message: message, sessionEnded: message === SESSION_ERROR };
  }
}

/* ===== Tab CONFIG: diisi manual oleh pengelola di spreadsheet ===== */
const CONFIG_ROWS = [
  ['WATZAP_API_KEY', '', 'API Key WatZap (menu INTEGRATIONS → API Key)'],
  ['WATZAP_NUMBER_KEY', '', 'Number Key nomor pengirim (menu WhatsApp → tab API), atau ALL'],
  ['WATZAP_BASE_URL', 'https://api.pingmoji.com/v1', 'Base URL API Pingmoji (dulu WatZap), tanpa garis miring di akhir'],
  ['ADMIN_EMAILS', DEFAULT_ADMINS, 'Email admin, pisahkan dengan koma'],
  ['APP_URL', DEFAULT_APP_URL, 'Tautan aplikasi yang dicantumkan di pesan pengingat'],
  ['PENGINGAT_AKTIF', 'TRUE', 'Isi FALSE untuk menghentikan semua pengingat sementara'],
  ['WA_JEDA_DETIK', '5', 'Jeda antar-pesan WA dalam detik (1–10), agar nomor pengirim aman'],
  ['WA_MAKS_PER_JAM', '20', 'Batas pesan pengingat per jalan pemicu (setiap 15 menit), 1–30']
];
let configCache_ = null;
function configTable_(db) {
  let sheet = db.getSheetByName('CONFIG');
  if (!sheet) sheet = db.insertSheet('CONFIG');
  if (sheet.getLastRow() === 0) {
    sheet.getRange(1, 1, 1, 3).setValues([['key', 'value', 'keterangan']]).setFontWeight('bold');
    sheet.setFrozenRows(1);
    sheet.setColumnWidth(1, 190);
    sheet.setColumnWidth(2, 320);
    sheet.setColumnWidth(3, 460);
  }
  const have = sheet.getLastRow() > 1 ? sheet.getRange(2, 1, sheet.getLastRow() - 1, 1).getDisplayValues().map(r => r[0].trim()) : [];
  const missing = CONFIG_ROWS.filter(row => !have.includes(row[0]));
  if (missing.length) sheet.getRange(sheet.getLastRow() + 1, 1, missing.length, 3).setNumberFormat('@').setValues(missing);
  return sheet;
}
/* Isi CONFIG disimpan di cache 5 menit. Perubahan di tab CONFIG berlaku paling lambat 5 menit. */
function cfg_(db, key) {
  if (!configCache_) {
    const cache = CacheService.getScriptCache();
    const cached = cache.get('config:v1');
    if (cached) configCache_ = JSON.parse(cached);
    else {
      const sheet = configTable_(db);
      configCache_ = {};
      if (sheet.getLastRow() > 1) {
        sheet.getRange(2, 1, sheet.getLastRow() - 1, 2).getDisplayValues()
          .forEach(([k, v]) => { if (k) configCache_[String(k).trim()] = String(v).trim(); });
      }
      cache.put('config:v1', JSON.stringify(configCache_), 300);
    }
  }
  if (configCache_[key]) return configCache_[key];
  const prop = PropertiesService.getScriptProperties().getProperty(key);
  if (prop) return prop;
  const row = CONFIG_ROWS.find(item => item[0] === key);
  return row ? row[1] : '';
}

/* ===== Pengingat mingguan (email dan WhatsApp WatZap) ===== */
function remindTable_(db, create) {
  let sheet = db.getSheetByName('PENGINGAT');
  if (!sheet && !create) return null;
  if (!sheet) sheet = db.insertSheet('PENGINGAT');
  if (sheet.getLastRow() === 0) {
    if (!create) return null;
    sheet.getRange(1, 1, 1, REMIND.length).setValues([REMIND]);
    sheet.setFrozenRows(1);
  }
  return table_(db, 'PENGINGAT', REMIND);
}

function normalizePhone_(value) {
  let digits = String(value || '').replace(/\D/g, '');
  if (digits.startsWith('0')) digits = '62' + digits.slice(1);
  else if (digits.startsWith('8')) digits = '62' + digits;
  return /^628\d{7,12}$/.test(digits) ? digits : '';
}

function validateReminder_(input) {
  if (!input || !REMIND_CHANNELS.includes(input.channel) || !Number.isInteger(input.day) || input.day < 1 || input.day > 7 ||
      !Number.isInteger(input.hour) || input.hour < 5 || input.hour > 21) {
    throw new KaradaError('Pengaturan pengingat tidak valid.');
  }
  const phone = input.phone ? normalizePhone_(input.phone) : '';
  if (input.phone && !phone) throw new KaradaError('Nomor WhatsApp tidak valid. Contoh: 081234567890.');
  if ((input.channel === 'wa' || input.channel === 'both') && !phone) throw new KaradaError('Isi nomor WhatsApp untuk pengingat WA.');
  return { channel: input.channel, phone: phone, day: input.day, hour: input.hour };
}

function reminderFor_(db, session) {
  const sheet = remindTable_(db, false);
  const row = sheet ? owned_(sheet, REMIND, session.owner)[0] : null;
  if (!row) return null;
  const v = row.values;
  return { channel: String(v[3]), phone: String(v[4] || ''), day: Number(v[5]), hour: Number(v[6]),
    last_status: String(v[8] || ''), last_at: v[9] ? String(v[9]) : '' };
}

function profileName_(db, session, access) {
  if (access.signup) return String(access.signup.values[4] || '');
  const row = owned_(table_(db, 'PROFIL', PROFILE), PROFILE, session.owner)[0];
  return row ? String(row.values[1] || '') : '';
}

function appUrl_(db) {
  return cfg_(db, 'APP_URL') || DEFAULT_APP_URL;
}

function isoDayNow_() {
  return Number(Utilities.formatDate(new Date(), TZ, 'u'));
}

function weekKey_() {
  const day = isoDayNow_();
  const today = Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd');
  return new Date(Date.parse(today) - (day - 1) * 86400000).toISOString().slice(0, 10);
}

function daysBetween_(a, b) {
  return Math.round((Date.parse(b) - Date.parse(a)) / 86400000);
}

/* Target timbang minggu ini dari jalur rencana; bila tertinggal, dihitung dari berat terakhir. */
function weighTarget_(plan, records) {
  if (!plan || plan.goal === 'maintain') return null;
  const today = Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd');
  const span = daysBetween_(plan.start_date, plan.target_date);
  const path = date => plan.start_weight - (plan.start_weight - plan.target_weight) *
    Math.min(1, Math.max(0, daysBetween_(plan.start_date, date) / span));
  const pace = (plan.start_weight - plan.target_weight) / (span / 7);
  let target = path(today);
  const last = records.filter(r => r.date >= plan.start_date && typeof r.weight === 'number').slice(-1)[0];
  if (last && last.weight > plan.target_weight && last.weight - path(last.date) > 0.5) {
    target = Math.max(plan.target_weight, last.weight - pace * Math.min(2, Math.max(1, daysBetween_(last.date, today) / 7)));
  }
  return target;
}

function ownerRecords_(db, owner) {
  return owned_(table_(db, 'PENGUKURAN', MEASURE), MEASURE, owner)
    .map(item => ({ date: item.values[1], weight: item.values[3] }))
    .filter(r => isoDate_(r.date)).sort((a, b) => a.date.localeCompare(b.date));
}

function reminderMessage_(db, v, test) {
  const owner = v[0];
  const records = ownerRecords_(db, owner);
  const plan = planFor_(db, { owner: owner });
  const name = String(v[2] || '').trim() || 'Rekan';
  const lines = [(test ? '[Uji coba] ' : '') + 'Yth. Bapak/Ibu ' + name + ',', '',
    'Pengingat timbang mingguan Karada Track.'];
  const last = records.slice(-1)[0];
  if (last) lines.push('Timbang terakhir: ' + last.date.split('-').reverse().join('/') + (typeof last.weight === 'number' ? ' (' + dec1_(last.weight) + ' kg)' : '') + '.');
  const target = weighTarget_(plan, records);
  if (target) lines.push('Target minggu ini: ' + dec1_(target - 0.3) + '–' + dec1_(target + 0.3) + ' kg (perkiraan).');
  else if (plan && plan.goal === 'maintain') lines.push('Target: jaga berat ' + dec1_(plan.start_weight - 1) + '–' + dec1_(plan.start_weight + 1) + ' kg.');
  const week = checkinWeek_(plan);
  if (week) {
    const sheet = checkinTable_(db, false);
    const done = sheet && owned_(sheet, CHECKIN, owner).some(item => item.values[1] === week);
    if (!done) lines.push('Check-in minggu lalu belum diisi.');
  }
  lines.push('', 'Timbangan OMRON ada di Ruang Gym. Catat hasilnya di ' + appUrl_(db), '', 'Salam sehat,', 'Karada Track PLN UP3 Ciputat');
  return lines.join('\n');
}

/* Mengembalikan { status, waSent, emailPending }. Bila kuota email harian Gmail habis,
   email ditandai tertunda dan dicoba lagi pada jalan pemicu berikutnya. */
function sendReminder_(db, v, message, options) {
  const channel = String(v[3]);
  const results = [];
  let waSent = false;
  let emailPending = false;
  if ((channel === 'wa' || channel === 'both') && !(options && options.skipWa)) {
    const wa = sendWatzap_(db, String(v[4]), message);
    waSent = wa === 'WA OK';
    results.push(wa);
  } else if (options && options.skipWa) results.push('WA OK (sebelumnya)');
  if (channel === 'email' || channel === 'both') {
    if (MailApp.getRemainingDailyQuota() < 1) {
      emailPending = true;
      results.push('email tertunda: kuota harian habis');
    } else {
      try {
        MailApp.sendEmail({ to: String(v[1]), subject: 'Pengingat timbang mingguan · Karada Track', body: message, name: 'Karada Track UP3 Ciputat' });
        results.push('email OK');
      } catch (e) {
        results.push('email gagal: ' + String(e.message || e).slice(0, 80));
      }
    }
  }
  return { status: results.join(' · '), waSent: waSent, emailPending: emailPending };
}

/* Pingmoji (dulu WatZap): POST {WATZAP_BASE_URL}/send_message dengan api_key, number_key, phone_no, message.
   Kunci diisi manual di tab CONFIG (WATZAP_API_KEY, WATZAP_NUMBER_KEY).
   Berhasil bila HTTP 200, status "200", dan ack "successfully" (sama dengan integrasi WatZap Niaga). */
function sendWatzap_(db, phone, message) {
  const apiKey = cfg_(db, 'WATZAP_API_KEY');
  const numberKey = cfg_(db, 'WATZAP_NUMBER_KEY');
  if (!apiKey || !numberKey) return 'WA gagal: isi WATZAP_API_KEY dan WATZAP_NUMBER_KEY di tab CONFIG';
  if (!normalizePhone_(phone)) return 'WA gagal: nomor tidak valid';
  const baseUrl = String(cfg_(db, 'WATZAP_BASE_URL') || 'https://api.pingmoji.com/v1').trim().replace(/\/+$/, '');
  try {
    const response = UrlFetchApp.fetch(baseUrl + '/send_message', {
      method: 'post', contentType: 'application/json', muteHttpExceptions: true,
      payload: JSON.stringify({ api_key: apiKey, number_key: numberKey, phone_no: phone, message: message })
    });
    const code = response.getResponseCode();
    const text = response.getContentText();
    let body = {};
    try { body = JSON.parse(text); } catch (e) { body = {}; }
    const ok = code === 200 && String(body.status) === '200' && body.ack === 'successfully';
    return ok ? 'WA OK' : 'WA gagal: ' + String(body.message || body.ack || text || ('HTTP ' + code)).slice(0, 80);
  } catch (e) {
    return 'WA gagal: ' + String(e.message || e).slice(0, 80);
  }
}

/* Dijalankan pemicu waktu setiap 15 menit. Mengirim ke pegawai yang hari dan jamnya sudah tiba,
   sekali per minggu, dan dilewati bila sudah menimbang dalam 5 hari terakhir. */
function kirimPengingatMingguan() {
  const db = database_();
  if (!/^(TRUE|YA|1|AKTIF)$/i.test(cfg_(db, 'PENGINGAT_AKTIF') || 'TRUE')) return;
  const sheet = remindTable_(db, false);
  if (!sheet || sheet.getLastRow() < 2) return;
  const day = isoDayNow_();
  const hour = Number(Utilities.formatDate(new Date(), TZ, 'H'));
  const week = weekKey_();
  const today = Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd');
  const rows = sheet.getRange(2, 1, sheet.getLastRow() - 1, REMIND.length).getValues();
  const pause = Math.min(10, Math.max(1, Number(cfg_(db, 'WA_JEDA_DETIK')) || 2)) * 1000;
  const limit = Math.min(30, Math.max(1, Number(cfg_(db, 'WA_MAKS_PER_JAM')) || 20));
  const started = Date.now();
  let sent = 0;
  for (let i = 0; i < rows.length && sent < limit && Date.now() - started < 4.5 * 60000; i++) {
    const v = rows[i];
    if (!v[0] || !REMIND_CHANNELS.includes(v[3]) || v[3] === 'off') continue;
    /* Jatuh tempo: hari dan jam pilihan sudah tiba, atau hari sesudahnya di minggu yang sama
       (pukul 06–21) bila sempat tertunda. "<minggu>|wa" berarti WA sudah terkirim, email belum. */
    const due = (Number(v[5]) === day && hour >= Number(v[6])) || (day > Number(v[5]) && hour >= 6 && hour <= 21);
    const waDone = String(v[7]) === week + '|wa';
    if (!due || String(v[7]) === week) continue;
    const records = ownerRecords_(db, v[0]);
    const last = records.slice(-1)[0];
    const stamp = Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd HH:mm');
    let status;
    let mark = week;
    if (last && daysBetween_(last.date, today) <= 5) status = 'dilewati: sudah timbang ' + last.date;
    else {
      const result = sendReminder_(db, v, reminderMessage_(db, v, false), { skipWa: waDone });
      status = result.status;
      if (result.emailPending) mark = result.waSent || waDone ? week + '|wa' : String(v[7] || '');
      sent++;
      if (result.waSent) Utilities.sleep(pause);
    }
    const range = sheet.getRange(i + 2, 8, 1, 3);
    range.setNumberFormat('@');
    range.setValues([[mark, status, stamp]]);
  }
  PropertiesService.getScriptProperties().setProperty('LAST_REMINDER_RUN', Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd HH:mm') + ' · ' + sent + ' terkirim');
}

/* Pemicu setiap 15 menit. Pemicu lama (setiap jam) diganti otomatis. */
function installReminderTrigger_() {
  const props = PropertiesService.getScriptProperties();
  const triggers = ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'kirimPengingatMingguan');
  if (triggers.length === 1 && props.getProperty('REMINDER_TRIGGER') === '15m') return;
  triggers.forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('kirimPengingatMingguan').timeBased().everyMinutes(15).create();
  props.setProperty('REMINDER_TRIGGER', '15m');
}

/* Uji koneksi dari editor: ganti nomor, lalu Run. Hasil terlihat di Execution log. */
function tesKoneksiWatZap() {
  const db = database_();
  Logger.log(sendWatzap_(db, '081234567890', 'Tes WatZap Karada Track PLN UP3 Ciputat'));
}

/* Jalankan sekali dari editor Apps Script untuk memberi izin baru dan memasang jadwal. */
function pasangJadwalPengingat() {
  installReminderTrigger_();
  return 'Jadwal pengingat aktif (setiap 15 menit).';
}

/* ===== Pengaturan WhatsApp dari Panel pengelola =====
   Kunci disimpan di tab CONFIG. Aplikasi hanya menerima 4 karakter terakhir, tidak pernah kunci utuh. */
const WA_KEY_RE_ = /^[A-Za-z0-9_-]{6,64}$/;
const WA_BASE_RE_ = /^https:\/\/[a-z0-9.-]+\.[a-z]{2,}(\/[A-Za-z0-9._-]+)*$/;
function maskKey_(value) {
  const text = String(value || '');
  return text ? '••••' + text.slice(-4) : '';
}
function waConfigPublic_(db) {
  return {
    apiKey: maskKey_(cfg_(db, 'WATZAP_API_KEY')),
    numberKey: cfg_(db, 'WATZAP_NUMBER_KEY') === 'ALL' ? 'ALL' : maskKey_(cfg_(db, 'WATZAP_NUMBER_KEY')),
    baseUrl: cfg_(db, 'WATZAP_BASE_URL') || ''
  };
}
function saveWaConfig_(db, input) {
  const apiKey = String(input.apiKey || '').trim();
  const numberKey = String(input.numberKey || '').trim();
  const baseUrl = String(input.baseUrl || '').trim().replace(/\/+$/, '');
  if (apiKey && !WA_KEY_RE_.test(apiKey)) throw new KaradaError('API Key tidak valid. Salin ulang dari halaman API Key Pingmoji.');
  if (numberKey && numberKey !== 'ALL' && !WA_KEY_RE_.test(numberKey)) throw new KaradaError('Number Key tidak valid. Salin ulang dari halaman API Key Pingmoji, atau isi ALL.');
  if (baseUrl && !WA_BASE_RE_.test(baseUrl)) throw new KaradaError('Base URL tidak valid. Contoh https://api.pingmoji.com/v1');
  const updates = { WATZAP_API_KEY: apiKey, WATZAP_NUMBER_KEY: numberKey, WATZAP_BASE_URL: baseUrl };
  if (!Object.values(updates).some(Boolean)) throw new KaradaError('Belum ada yang diubah.');
  const sheet = configTable_(db);
  const keys = sheet.getRange(2, 1, sheet.getLastRow() - 1, 1).getDisplayValues().map(r => r[0].trim());
  Object.keys(updates).forEach(key => {
    if (!updates[key]) return;
    const index = keys.indexOf(key);
    if (index < 0) return;
    sheet.getRange(index + 2, 2).setNumberFormat('@').setValue(updates[key]);
  });
  SpreadsheetApp.flush();
  CacheService.getScriptCache().remove('config:v1');
  configCache_ = null;
}

/* ===== Admin ===== */
function isAdmin_(db, email) {
  const list = cfg_(db, 'ADMIN_EMAILS') || DEFAULT_ADMINS;
  return list.split(',').map(item => gmail_(item.trim())).filter(Boolean).includes(email);
}

/* Penanda risiko. Sama dengan riskFlags() di Index.html. */
function dec1_(value) {
  return Number(value).toFixed(1).replace('.', ',');
}

function riskFlags_(person, recs, plan, today) {
  const flags = [];
  const withW = recs.filter(r => typeof r.weight === 'number');
  const last = recs.slice(-1)[0];
  if (!last) return flags;
  const latestOf = key => recs.filter(r => typeof r[key] === 'number').slice(-1)[0];
  const height = Number((latestOf('height') || {}).height || person.height);
  const lw = withW.slice(-1)[0];
  const bmi = lw && height ? lw.weight / Math.pow(height / 100, 2) : (latestOf('bmi') || {}).bmi;
  if (bmi >= 30) flags.push(['high', 'BMI ' + dec1_(bmi) + ' (obesitas II)']);
  else if (bmi >= 25) flags.push(['medium', 'BMI ' + dec1_(bmi) + ' (obesitas I)']);
  const waist = latestOf('waist');
  const waistLimit = person.gender === 'male' ? 90 : person.gender === 'female' ? 80 : 0;
  if (waist && waistLimit && waist.waist > waistLimit) flags.push([bmi >= 25 ? 'high' : 'medium', 'Lingkar perut ' + dec1_(waist.waist) + ' cm (obesitas sentral)']);
  const vis = latestOf('visceral');
  if (vis && vis.visceral >= 15) flags.push(['high', 'Lemak viseral ' + dec1_(vis.visceral) + ' (sangat tinggi)']);
  else if (vis && vis.visceral >= 10) flags.push(['medium', 'Lemak viseral ' + dec1_(vis.visceral) + ' (tinggi)']);
  if (withW.length >= 3) {
    const recent = withW.filter(r => daysBetween_(r.date, lw.date) <= 28);
    const first = recent[0];
    const weeks = daysBetween_(first.date, lw.date) / 7;
    if (recent.length >= 3 && weeks >= 2 && (first.weight - lw.weight) / weeks > 1) {
      flags.push(['medium', 'Turun ' + dec1_((first.weight - lw.weight) / weeks) + ' kg/minggu (lebih dari 1 kg)']);
    }
  }
  if (lw && (!plan || plan.goal === 'maintain')) {
    const peak = withW.filter(r => daysBetween_(r.date, lw.date) <= 183).reduce((m, r) => Math.max(m, r.weight), 0);
    if (peak && (peak - lw.weight) / peak >= 0.05) flags.push(['high', 'Turun ' + Math.round((peak - lw.weight) / peak * 100) + '% tanpa rencana penurunan']);
  }
  if (today) {
    const gap = daysBetween_(last.date, today);
    if (gap > 21) flags.push(['info', 'Tidak menimbang ' + gap + ' hari']);
    if (plan && plan.goal !== 'maintain' && lw && lw.date >= plan.start_date) {
      const span = daysBetween_(plan.start_date, plan.target_date);
      const path = plan.start_weight - (plan.start_weight - plan.target_weight) * Math.min(1, Math.max(0, daysBetween_(plan.start_date, lw.date) / span));
      if (lw.weight - path > 2) flags.push(['info', 'Di belakang jadwal rencana ' + dec1_(lw.weight - path) + ' kg']);
    }
  }
  return flags;
}

function adminOverview_(db) {
  const today = Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd');
  const people = {};
  const add = (owner, data) => { if (owner) people[owner] = Object.assign(people[owner] || { owner: owner }, data); };
  const profileSheet = table_(db, 'PROFIL', PROFILE);
  if (profileSheet.getLastRow() > 1) {
    profileSheet.getRange(2, 1, profileSheet.getLastRow() - 1, PROFILE.length).getValues()
      .forEach(v => add(v[0], { name: String(v[1]), gender: String(v[2]), height: v[3] }));
  }
  const signups = signupTable_(db);
  if (signups && signups.getLastRow() > 1) {
    signups.getRange(2, 1, signups.getLastRow() - 1, SIGNUPS.length).getValues()
      .forEach(v => add(v[0], { email: String(v[1]), nip: String(v[2]), name: String(v[4]), gender: String(v[5]), height: v[6] }));
  }
  const measure = table_(db, 'PENGUKURAN', MEASURE);
  const recs = {};
  if (measure.getLastRow() > 1) {
    measure.getRange(2, 1, measure.getLastRow() - 1, MEASURE.length).getValues().forEach(v => {
      if (!v[0] || !isoDate_(v[1])) return;
      const r = Object.fromEntries(MEASURE.slice(1).map((key, i) => [key, v[i + 1] === '' ? null : v[i + 1]]));
      (recs[v[0]] = recs[v[0]] || []).push(r);
      add(v[0], {});
    });
  }
  const plans = {};
  const planSheet = planTable_(db, false);
  if (planSheet && planSheet.getLastRow() > 1) {
    planSheet.getRange(2, 1, planSheet.getLastRow() - 1, PLAN.length).getValues().forEach(v => {
      if (v[0] && isoDate_(v[3])) plans[v[0]] = Object.fromEntries(PLAN.map((key, i) => [key, v[i]]));
    });
  }
  const reminders = {};
  const remindSheet = remindTable_(db, false);
  if (remindSheet && remindSheet.getLastRow() > 1) {
    remindSheet.getRange(2, 1, remindSheet.getLastRow() - 1, REMIND.length).getValues().forEach(v => {
      if (v[0]) reminders[v[0]] = { channel: String(v[3]), phone: String(v[4] || ''), day: Number(v[5]), last_status: String(v[8] || '') };
    });
  }
  const list = Object.values(people).map(person => {
    const r = (recs[person.owner] || []).sort((a, b) => a.date.localeCompare(b.date));
    const last = r.slice(-1)[0];
    const lw = r.filter(x => typeof x.weight === 'number').slice(-1)[0];
    const first = r.find(x => typeof x.weight === 'number');
    const plan = plans[person.owner] || null;
    const flags = riskFlags_(person, r, plan, today);
    const score = flags.reduce((sum, f) => sum + (f[0] === 'high' ? 100 : f[0] === 'medium' ? 10 : 1), 0);
    return {
      name: person.name || '(belum isi nama)', nip: person.nip || '', count: r.length,
      last: last ? last.date : '', weight: lw ? lw.weight : null, change: lw && first ? lw.weight - first.weight : null,
      plan: plan ? plan.goal : '', reminder: reminders[person.owner] || null, flags: flags, score: score
    };
  }).sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
  const active = list.filter(p => p.last && daysBetween_(p.last, today) <= 30);
  return {
    admin: {
      today: today, list: list,
      summary: {
        users: list.length, active: active.length,
        high: list.filter(p => p.flags.some(f => f[0] === 'high')).length,
        medium: list.filter(p => !p.flags.some(f => f[0] === 'high') && p.flags.some(f => f[0] === 'medium')).length,
        lost: list.reduce((sum, p) => sum + (p.change < 0 ? -p.change : 0), 0),
        withPlan: list.filter(p => p.plan).length,
        reminders: list.filter(p => p.reminder && p.reminder.channel !== 'off').length
      },
      watzap: !!(cfg_(db, 'WATZAP_API_KEY') && cfg_(db, 'WATZAP_NUMBER_KEY')),
      wa: waConfigPublic_(db),
      paused: !/^(TRUE|YA|1|AKTIF)$/i.test(cfg_(db, 'PENGINGAT_AKTIF') || 'TRUE'),
      trigger: ScriptApp.getProjectTriggers().some(t => t.getHandlerFunction() === 'kirimPengingatMingguan'),
      trigger15: PropertiesService.getScriptProperties().getProperty('REMINDER_TRIGGER') === '15m',
      lastRun: PropertiesService.getScriptProperties().getProperty('LAST_REMINDER_RUN') || ''
    }
  };
}