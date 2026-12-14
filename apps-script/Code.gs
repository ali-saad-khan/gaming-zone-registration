/**
 * Gaming zone registrations -> Google Sheet.
 *
 * Bound to the Google Sheet (Extensions > Apps Script). Deployed as a Web app that runs as
 * the sheet owner. The Next.js server is the only caller and must send SHARED_SECRET.
 *
 * Actions (JSON body field "action", default "register"): register, start, verify, status,
 * link_start, outbox_pop, outbox_ack, link_confirm.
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

// --- WhatsApp verification: pending registrations live in the script cache for 30 minutes ---------
var PENDING_SECONDS = 30 * 60;
var DONE_SECONDS = 10 * 60;

// action "start": remember name/email/consent under a one-time code. The row is NOT written yet.
function start_(body) {
  var token = String(body.token || ''), code = String(body.code || '');
  if (!/^[0-9a-f-]{36}$/i.test(token) || !/^[A-Z0-9-]{6,16}$/.test(code) || !body.name || !body.email) return { ok: false, error: 'bad_request' };
  var cache = CacheService.getScriptCache();
  var existing = cache.get('tok:' + token);
  if (existing) return { ok: true, code: existing }; // the same form sent twice keeps the same code
  if (alreadyRegistered_(getSheet_(), '', String(body.email))) return { ok: false, error: 'already_registered' };
  cache.put('pend:' + code, JSON.stringify({ token: token, name: String(body.name), email: String(body.email), consent: !!body.consent }), PENDING_SECONDS);
  cache.put('tok:' + token, code, PENDING_SECONDS);
  return { ok: true, code: code };
}

// action "verify": called by the WhatsApp bridge with the sender's real number. Writes the row.
function verify_(body) {
  var code = String(body.code || '').toUpperCase(), digits = String(body.phone || '').replace(/\D/g, '');
  if (!/^[A-Z0-9-]{6,16}$/.test(code) || digits.length < 7 || digits.length > 15) return { ok: false, error: 'bad_request' };
  var cache = CacheService.getScriptCache();
  var raw = cache.get('pend:' + code);
  if (!raw) {
    // The bridge retried after a successful write whose reply was lost: report success again.
    if (cache.get('used:' + code) === phoneKey_(digits)) return { ok: true };
    return { ok: false, error: 'invalid_code' };
  }
  var pend = JSON.parse(raw);
  var phone = '+' + digits;
  var sheet = getSheet_();
  if (alreadyRegistered_(sheet, phone, pend.email)) {
    cache.remove('pend:' + code); cache.remove('tok:' + pend.token);
    return { ok: false, error: 'already_registered' };
  }
  appendRegistration_(sheet, [Utilities.getUuid(), new Date().toISOString(), pend.name, phone, pend.email, pend.consent ? 'Yes' : 'No'].map(neutralize_));
  cache.remove('pend:' + code);
  cache.put('done:' + pend.token, '1', DONE_SECONDS);
  cache.put('used:' + code, phoneKey_(digits), DONE_SECONDS);
  return { ok: true };
}

// action "status": the registration page asks whether its code has been verified yet.
function status_(body) {
  var token = String(body.token || '');
  if (!/^[0-9a-f-]{36}$/i.test(token)) return { ok: false, error: 'bad_request' };
  var cache = CacheService.getScriptCache();
  if (cache.get('done:' + token)) return { ok: true, state: 'verified' };
  var st = cache.get('st:' + token); // link flow: queued | sent | failed
  if (st) return { ok: true, state: st };
  if (cache.get('tok:' + token)) return { ok: true, state: 'pending' };
  return { ok: true, state: 'expired' };
}


// --- WhatsApp LINK verification: we message the number the customer typed ------------------------
// Flow: link_start (park details + queue a message) -> the bridge pulls it with outbox_pop and reports
// outbox_ack -> the customer opens the link -> link_confirm writes the row.
var UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
var LINK_RE = /^[A-Za-z0-9_-]{32,64}$/;
var SEND_LIMIT_PER_NUMBER = 3; // messages per number per ~6 hours (the cache's longest lifetime)
var SEND_LIMIT_TOTAL = 150;    // messages per ~6 hours, all numbers together
var QUEUE_MAX = 50;

// Counts one use of a limit. Returns false when the limit is already reached.
function bump_(cache, key, limit) {
  var n = parseInt(cache.get(key) || '0', 10);
  if (n >= limit) return false;
  cache.put(key, String(n + 1), DEDUPE_SECONDS);
  return true;
}

function linkStart_(body) {
  var client = String(body.token || ''), link = String(body.link || '');
  var digits = String(body.phone || '').replace(/\D/g, '');
  if (!UUID_RE.test(client) || !LINK_RE.test(link) || !body.name || !body.email || digits.length < 7 || digits.length > 15) return { ok: false, error: 'bad_request' };
  var cache = CacheService.getScriptCache();
  if (cache.get('tok:' + client)) return { ok: true, state: cache.get('st:' + client) || 'queued' }; // same form sent twice: no second message
  if (alreadyRegistered_(getSheet_(), '+' + digits, String(body.email))) return { ok: false, error: 'already_registered' };
  // Abuse guard: this form makes our WhatsApp number message whatever number is typed into it.
  if (!bump_(cache, 'cnt:n:' + phoneKey_(digits), SEND_LIMIT_PER_NUMBER) || !bump_(cache, 'cnt:all', SEND_LIMIT_TOTAL)) return { ok: false, error: 'rate_limited' };
  var queue = JSON.parse(cache.get('outq') || '[]');
  if (queue.length >= QUEUE_MAX) return { ok: false, error: 'busy' };
  cache.put('lpend:' + link, JSON.stringify({ client: client, name: String(body.name), phone: digits, email: String(body.email), consent: !!body.consent }), PENDING_SECONDS);
  cache.put('tok:' + client, link, PENDING_SECONDS);
  cache.put('st:' + client, 'queued', PENDING_SECONDS);
  queue.push({ id: link, phone: digits, name: String(body.name).split(' ')[0] });
  cache.put('outq', JSON.stringify(queue), PENDING_SECONDS);
  return { ok: true, state: 'queued' };
}

// The bridge takes up to 5 queued messages at a time. Each is handed out once.
function outboxPop_() {
  var cache = CacheService.getScriptCache();
  var queue = JSON.parse(cache.get('outq') || '[]');
  var take = queue.slice(0, 5), rest = queue.slice(5);
  if (rest.length) cache.put('outq', JSON.stringify(rest), PENDING_SECONDS); else cache.remove('outq');
  // Skip entries whose registration has already expired: their link would be dead.
  return { ok: true, items: take.filter(function (it) { return cache.get('lpend:' + it.id); }) };
}

function outboxAck_(body) {
  var id = String(body.id || ''), status = String(body.status || '');
  if (!LINK_RE.test(id) || (status !== 'sent' && status !== 'failed')) return { ok: false, error: 'bad_request' };
  var cache = CacheService.getScriptCache();
  var raw = cache.get('lpend:' + id);
  if (!raw) return { ok: true };
  var pend = JSON.parse(raw);
  cache.put('st:' + pend.client, status, PENDING_SECONDS);
  if (status === 'failed') { cache.remove('lpend:' + id); cache.remove('tok:' + pend.client); } // the form must be submitted again
  return { ok: true };
}

// The customer opened the link on their phone: write the row with the number the link was sent to.
function linkConfirm_(body) {
  var link = String(body.link || '');
  if (!LINK_RE.test(link)) return { ok: false, error: 'bad_request' };
  var cache = CacheService.getScriptCache();
  var raw = cache.get('lpend:' + link);
  if (!raw) return cache.get('lused:' + link) ? { ok: true } : { ok: false, error: 'invalid_code' }; // opened twice: still a success
  var pend = JSON.parse(raw);
  var phone = '+' + pend.phone;
  var sheet = getSheet_();
  if (alreadyRegistered_(sheet, phone, pend.email)) {
    cache.remove('lpend:' + link); cache.remove('tok:' + pend.client);
    return { ok: false, error: 'already_registered' };
  }
  appendRegistration_(sheet, [Utilities.getUuid(), new Date().toISOString(), pend.name, phone, pend.email, pend.consent ? 'Yes' : 'No'].map(neutralize_));
  cache.remove('lpend:' + link);
  cache.put('done:' + pend.client, '1', DONE_SECONDS);
  cache.put('lused:' + link, '1', DONE_SECONDS);
  return { ok: true };
}

var ACTIONS = { register: register_, start: start_, verify: verify_, status: status_, link_start: linkStart_, outbox_pop: outboxPop_, outbox_ack: outboxAck_, link_confirm: linkConfirm_ };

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
