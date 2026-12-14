/**
 * Gaming zone registrations -> Google Sheet.
 *
 * Bound to the Google Sheet (Extensions > Apps Script). Deployed as a Web app that runs as
 * the sheet owner. The Next.js server is the only caller and must send SHARED_SECRET.
 *
 * Actions (JSON body field "action", default "register"): register, otp_start, otp_resend, otp_check,
 * status, outbox_pop, outbox_ack.
 *
 * Script Properties (Project Settings > Script properties):
 *   SHARED_SECRET  long random string, identical to APPS_SCRIPT_SECRET on Vercel
 *   SHEET_NAME     optional, defaults to "Registrations"
 */

var HEADERS = ['Submission ID', 'Submission timestamp (UTC)', 'Full name', 'Phone number', 'Email address', 'Marketing consent'];
var DEDUPE_SECONDS = 6 * 60 * 60; // CacheService maximum

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

// Constant-time comparison so the secret cannot be guessed byte by byte from response timing.
function safeEqual_(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  var diff = 0;
  for (var i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

// Same rule as the Next.js server: a clean +digits phone number is kept as is.
function neutralize_(v) {
  v = String(v);
  if (/^\+\d+$/.test(v)) return v;
  return /^[=+\-@\t\r]/.test(v) ? "'" + v : v;
}

// --- Uniqueness: one registration per email and per phone number --------------------------------
var PHONE_MATCH_DIGITS = 10; // compare the last 10 digits, so 0300 1234567 and +92 300 1234567 match

function phoneKey_(v) {
  var d = String(v).replace(/\D/g, '');
  return d.length > PHONE_MATCH_DIGITS ? d.slice(-PHONE_MATCH_DIGITS) : d;
}

// Lower-case; for Gmail also ignore dots and +tags, which all reach the same inbox.
function emailKey_(v) {
  var e = String(v).replace(/^'/, '').trim().toLowerCase();
  var at = e.lastIndexOf('@');
  if (at < 1) return e;
  var local = e.slice(0, at), domain = e.slice(at + 1);
  if (domain === 'gmail.com' || domain === 'googlemail.com') {
    local = local.split('+')[0].replace(/\./g, '');
    domain = 'gmail.com';
  }
  return local + '@' + domain;
}

function alreadyRegistered_(sheet, phone, email) {
  var last = sheet.getLastRow();
  if (last < 2) return false;
  var pk = phoneKey_(phone), ek = emailKey_(email);
  var data = sheet.getRange(2, 4, last - 1, 2).getValues(); // columns D (phone) and E (email)
  for (var i = 0; i < data.length; i++) {
    if ((pk && phoneKey_(data[i][0]) === pk) || emailKey_(data[i][1]) === ek) return true;
  }
  return false;
}

function getSheet_() {
  var props = PropertiesService.getScriptProperties();
  var name = props.getProperty('SHEET_NAME') || 'Registrations';
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName(name) || ss.insertSheet(name);
  if (sheet.getLastRow() === 0) {
    sheet.getRange(1, 1, 1, HEADERS.length).setValues([HEADERS]).setFontWeight('bold');
    sheet.setFrozenRows(1);
    // Plain text format for every data column: nothing typed by a customer is ever parsed as a formula.
    sheet.getRange(2, 1, sheet.getMaxRows() - 1, HEADERS.length).setNumberFormat('@');
  }
  return sheet;
}

function appendRegistration_(sheet, values) {
  var target = sheet.getLastRow() + 1;
  sheet.getRange(target, 1, 1, HEADERS.length).setNumberFormat('@').setValues([values]);
  SpreadsheetApp.flush();
}

// action "register": the form already collected a phone number (no WhatsApp verification).
function register_(body) {
  var row = body.row;
  var dedupeKey = String(body.dedupeKey || '');
  if (!Array.isArray(row) || row.length !== HEADERS.length || !dedupeKey) return { ok: false, error: 'bad_request' };
  var cache = CacheService.getScriptCache();
  var cacheKey = 'reg:' + dedupeKey;
  if (cache.get(cacheKey)) return { ok: true, duplicate: true }; // a retried request: already saved
  var sheet = getSheet_();
  // Checked while holding the lock, so two simultaneous submissions cannot both pass.
  if (alreadyRegistered_(sheet, row[3], row[4])) return { ok: false, error: 'already_registered' };
  appendRegistration_(sheet, row.map(neutralize_));
  cache.put(cacheKey, '1', DEDUPE_SECONDS);
  return { ok: true };
}

// --- WhatsApp OTP: a 6-digit code is sent to the typed number; the row is written only after it is entered ---
// Flow: otp_start (park details, queue the message) -> the bridge pulls it with outbox_pop and reports outbox_ack
// -> the customer types the code -> otp_check writes the row. Pending state lives in the script cache.
var UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
var PENDING_SECONDS = 10 * 60;   // a code is valid for 10 minutes
var DONE_SECONDS = 10 * 60;
var MAX_ATTEMPTS = 5;            // wrong codes allowed per code
var MAX_SENDS = 3;               // the first code plus two resends per registration
var RESEND_WAIT_SECONDS = 60;
var SEND_LIMIT_PER_NUMBER = 5;   // codes sent to one number per ~6 hours (the cache's longest lifetime)
var SEND_LIMIT_TOTAL = 200;      // codes per ~6 hours, all numbers together
var QUEUE_MAX = 50;

// Counts one use of a limit. Returns false when the limit is already reached.
function bump_(cache, key, limit) {
  var n = parseInt(cache.get(key) || '0', 10);
  if (n >= limit) return false;
  cache.put(key, String(n + 1), DEDUPE_SECONDS);
  return true;
}

function hashCode_(salt, code) {
  var bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, salt + ':' + code);
  return bytes.map(function (b) { return ('0' + (b < 0 ? b + 256 : b).toString(16)).slice(-2); }).join('');
}

// The record keeps its original expiry: a wrong guess must not extend the life of the code.
function putRecord_(cache, token, rec) {
  var ttl = Math.max(1, Math.ceil((rec.exp - Date.now()) / 1000));
  cache.put('otp:' + token, JSON.stringify(rec), ttl);
}

function queueMessage_(cache, token, digits, code) {
  var queue = JSON.parse(cache.get('outq') || '[]');
  if (queue.length >= QUEUE_MAX) return false;
  queue.push({ id: token, phone: digits, code: code });
  cache.put('outq', JSON.stringify(queue), PENDING_SECONDS);
  return true;
}

function otpStart_(body) {
  var token = String(body.token || ''), code = String(body.code || '');
  var digits = String(body.phone || '').replace(/\D/g, '');
  if (!UUID_RE.test(token) || !/^\d{6}$/.test(code) || !body.name || !body.email || digits.length < 7 || digits.length > 15) return { ok: false, error: 'bad_request' };
  var cache = CacheService.getScriptCache();
  if (cache.get('otp:' + token)) return { ok: true, state: cache.get('st:' + token) || 'queued' }; // same form sent twice: no second code
  if (alreadyRegistered_(getSheet_(), '+' + digits, String(body.email))) return { ok: false, error: 'already_registered' };
  // Abuse guard: this form makes our WhatsApp number message whatever number is typed into it.
  if (!bump_(cache, 'cnt:n:' + phoneKey_(digits), SEND_LIMIT_PER_NUMBER) || !bump_(cache, 'cnt:all', SEND_LIMIT_TOTAL)) return { ok: false, error: 'rate_limited' };
  if (!queueMessage_(cache, token, digits, code)) return { ok: false, error: 'busy' };
  var salt = Utilities.getUuid();
  putRecord_(cache, token, {
    name: String(body.name), phone: digits, email: String(body.email), consent: !!body.consent,
    salt: salt, hash: hashCode_(salt, code), attempts: 0, sends: 1, last: Date.now(), exp: Date.now() + PENDING_SECONDS * 1000,
  });
  cache.put('st:' + token, 'queued', PENDING_SECONDS);
  return { ok: true, state: 'queued' };
}

function otpResend_(body) {
  var token = String(body.token || ''), code = String(body.code || '');
  if (!UUID_RE.test(token) || !/^\d{6}$/.test(code)) return { ok: false, error: 'bad_request' };
  var cache = CacheService.getScriptCache();
  var raw = cache.get('otp:' + token);
  if (!raw) return { ok: false, error: 'expired' };
  var rec = JSON.parse(raw);
  var since = (Date.now() - rec.last) / 1000;
  if (since < RESEND_WAIT_SECONDS) return { ok: false, error: 'too_soon', waitSeconds: Math.ceil(RESEND_WAIT_SECONDS - since) };
  if (rec.sends >= MAX_SENDS) return { ok: false, error: 'resend_limit' };
  if (!bump_(cache, 'cnt:n:' + phoneKey_(rec.phone), SEND_LIMIT_PER_NUMBER) || !bump_(cache, 'cnt:all', SEND_LIMIT_TOTAL)) return { ok: false, error: 'rate_limited' };
  if (!queueMessage_(cache, token, rec.phone, code)) return { ok: false, error: 'busy' };
  rec.salt = Utilities.getUuid();
  rec.hash = hashCode_(rec.salt, code);
  rec.attempts = 0;
  rec.sends += 1;
  rec.last = Date.now();
  rec.exp = Date.now() + PENDING_SECONDS * 1000; // a fresh code gets a fresh 10 minutes
  putRecord_(cache, token, rec);
  cache.put('st:' + token, 'queued', PENDING_SECONDS);
  return { ok: true };
}

function otpCheck_(body) {
  var token = String(body.token || ''), code = String(body.code || '');
  if (!UUID_RE.test(token) || !/^\d{6}$/.test(code)) return { ok: false, error: 'bad_request' };
  var cache = CacheService.getScriptCache();
  if (cache.get('done:' + token)) return { ok: true }; // already verified (a retried request)
  var raw = cache.get('otp:' + token);
  if (!raw) return { ok: false, error: 'expired' };
  var rec = JSON.parse(raw);
  if (Date.now() > rec.exp) { cache.remove('otp:' + token); return { ok: false, error: 'expired' }; }
  if (!safeEqual_(hashCode_(rec.salt, code), rec.hash)) {
    rec.attempts += 1;
    if (rec.attempts >= MAX_ATTEMPTS) { cache.remove('otp:' + token); cache.remove('st:' + token); return { ok: false, error: 'too_many_attempts' }; }
    putRecord_(cache, token, rec);
    return { ok: false, error: 'wrong_code', attemptsLeft: MAX_ATTEMPTS - rec.attempts };
  }
  var phone = '+' + rec.phone;
  var sheet = getSheet_();
  if (alreadyRegistered_(sheet, phone, rec.email)) { cache.remove('otp:' + token); return { ok: false, error: 'already_registered' }; }
  appendRegistration_(sheet, [Utilities.getUuid(), new Date().toISOString(), rec.name, phone, rec.email, rec.consent ? 'Yes' : 'No'].map(neutralize_));
  cache.remove('otp:' + token);
  cache.put('done:' + token, '1', DONE_SECONDS);
  return { ok: true };
}

// The registration page asks whether its message has been sent (queued | sent | failed), or is verified / expired.
function status_(body) {
  var token = String(body.token || '');
  if (!UUID_RE.test(token)) return { ok: false, error: 'bad_request' };
  var cache = CacheService.getScriptCache();
  if (cache.get('done:' + token)) return { ok: true, state: 'verified' };
  var st = cache.get('st:' + token);
  if (st) return { ok: true, state: st };
  return { ok: true, state: 'expired' };
}

// The bridge takes up to 5 queued messages at a time. Each is handed out once.
function outboxPop_() {
  var cache = CacheService.getScriptCache();
  var queue = JSON.parse(cache.get('outq') || '[]');
  var take = queue.slice(0, 5), rest = queue.slice(5);
  if (rest.length) cache.put('outq', JSON.stringify(rest), PENDING_SECONDS); else cache.remove('outq');
  // Skip entries whose registration has already expired: nobody could use that code.
  return { ok: true, items: take.filter(function (it) { return cache.get('otp:' + it.id); }) };
}

function outboxAck_(body) {
  var id = String(body.id || ''), status = String(body.status || '');
  if (!UUID_RE.test(id) || (status !== 'sent' && status !== 'failed')) return { ok: false, error: 'bad_request' };
  var cache = CacheService.getScriptCache();
  if (!cache.get('otp:' + id)) return { ok: true };
  cache.put('st:' + id, status, PENDING_SECONDS);
  if (status === 'failed') cache.remove('otp:' + id); // the number cannot receive it: the form must be submitted again
  return { ok: true };
}

var ACTIONS = { register: register_, otp_start: otpStart_, otp_resend: otpResend_, otp_check: otpCheck_, status: status_, outbox_pop: outboxPop_, outbox_ack: outboxAck_ };

function doPost(e) {
  var lock = LockService.getScriptLock();
  try {
    var body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    var secret = PropertiesService.getScriptProperties().getProperty('SHARED_SECRET');
    if (!secret || !safeEqual_(String(body.secret || ''), secret)) return json_({ ok: false, error: 'unauthorized' });

    if (body.action === 'outbox_pop' && !CacheService.getScriptCache().get('outq')) return json_({ ok: true, items: [] }); // idle poll: no lock needed
    var handler = ACTIONS[String(body.action || 'register')];
    if (!handler) return json_({ ok: false, error: 'bad_request' });
    // Status checks only read the cache, so they do not wait behind writers.
    if (body.action !== 'status' && !lock.tryLock(10000)) return json_({ ok: false, error: 'busy' });
    return json_(handler(body));
  } catch (err) {
    return json_({ ok: false, error: 'server_error' }); // never echo internals back
  } finally {
    try { lock.releaseLock(); } catch (ignore) {}
  }
}

// Opening the /exec URL in a browser must not reveal anything.
function doGet() {
  return json_({ ok: false, error: 'not_found' });
}
