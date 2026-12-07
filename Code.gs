/**
 * Cardio Coach — Google Sheet sync backend.
 * Paste into Extensions → Apps Script of a new Google Sheet, run setup() once, then deploy as a web app
 * (Execute as: Me, Who has access: Anyone). The app sends your sync key with every request.
 *
 * Tabs it keeps:
 *   History — one row per workout (read-only mirror, rewritten on each sync)
 *   Levels  — current level for each workout
 *   _state  — the app's full data as JSON (don't edit)
 */
const STATE_SHEET = '_state';
const CHUNK = 45000; // characters per cell (cells hold up to 50,000)

function setup() {
  const props = PropertiesService.getScriptProperties();
  let key = props.getProperty('SYNC_KEY');
  if (!key) {
    key = Utilities.getUuid().replace(/-/g, '').slice(0, 12);
    props.setProperty('SYNC_KEY', key);
  }
  sheet_(STATE_SHEET).hideSheet();
  sheet_('History'); sheet_('Levels');
  Logger.log('Your sync key: ' + key);
  return key;
}

function doGet(e) {
  if (!keyOk_(e && e.parameter && e.parameter.key)) return json_({ ok: false, error: 'bad key' });
  return json_({ ok: true, data: load_() });
}

function doPost(e) {
  let body;
  try { body = JSON.parse(e.postData.contents); } catch (err) { return json_({ ok: false, error: 'bad request' }); }
  if (!keyOk_(body.key)) return json_({ ok: false, error: 'bad key' });
  if (!body.data || !Array.isArray(body.data.hist)) return json_({ ok: false, error: 'bad data' });
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    save_(body.data);
    writeHistory_(body.data);
    writeLevels_(body.data);
  } finally {
    lock.releaseLock();
  }
  return json_({ ok: true });
}

// ---------- helpers ----------
function keyOk_(k) {
  const key = PropertiesService.getScriptProperties().getProperty('SYNC_KEY');
  return !!key && k === key;
}
function json_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}
function sheet_(name) {
  const ss = SpreadsheetApp.getActive();
  return ss.getSheetByName(name) || ss.insertSheet(name);
}
function load_() {
  const sh = sheet_(STATE_SHEET), n = sh.getLastRow();
  if (!n) return null;
  const text = sh.getRange(1, 1, n, 1).getValues().map(r => r[0]).join('');
  return text ? JSON.parse(text) : null;
}
function save_(data) {
  const sh = sheet_(STATE_SHEET), text = JSON.stringify(data), rows = [];
  for (let i = 0; i < text.length; i += CHUNK) rows.push([text.slice(i, i + CHUNK)]);
  sh.clearContents();
  sh.getRange(1, 1, rows.length, 1).setNumberFormat('@').setValues(rows);
}

const SLOT_NAMES = { push1: 'Push 1', pull1: 'Pull 1', legs1: 'Legs 1', push2: 'Push 2', pull2: 'Pull 2', legs2: 'Legs 2' };
const CODE_NAMES = { A: 'Run Intervals', B: 'Run + Hills', L1: 'Hill Walk', C: 'Surges', D: 'Long Run', L2: 'Power Walk' };
const BODY_NAMES = { fresh: 'Fresh', normal: 'Normal', tired: 'Tired/sore', sick: 'Recovering from sick' };
const GOAL_NAMES = { push: 'Push it', level: 'Build stamina', light: 'Lighter version', burn: 'Steady fat burn', easy: 'Easy recovery' };
const RESULT_NAMES = { clean: 'Level up', grind: 'Repeat level', dnf: 'Level down (didn’t finish)', symptoms: 'Level down (knee)', easy: 'Easy day (level held)' };

function writeHistory_(data) {
  const sh = sheet_('History');
  const head = ['Date', 'Lift day', 'Check-in', 'Cardio', 'Level', 'Finished', 'How hard', 'Knee', 'Result', 'Kept changes', 'Rested days', 'Out of order'];
  const rows = data.hist.slice().sort((a, b) => a.date < b.date ? 1 : a.date > b.date ? -1 : (b.ts || 0) - (a.ts || 0)).map(h => [
    h.date, SLOT_NAMES[h.slot] || h.slot, [BODY_NAMES[h.body], GOAL_NAMES[h.goal]].filter(Boolean).join(' · '), CODE_NAMES[h.code] || h.code, h.level,
    h.fin === 'yes' ? 'Yes' : h.fin === 'no' ? 'No' : '',
    h.feel === 'easy' ? 'Not hard' : h.feel === 'hard' ? 'Hard' : '',
    h.knee === 'ok' ? 'Fine' : h.knee === 'mild' ? 'Stiff / cramp' : h.knee === 'red' ? 'Pain / swelling' : '',
    RESULT_NAMES[h.r] || h.r, h.kept || '', h.bonus || '',
    h.skipMode ? (h.skipMode === 'owe' ? 'Owed ' : 'Skipped ') + (h.skipped || []).map(s => SLOT_NAMES[s] || s).join(', ') : '',
  ]);
  sh.clearContents();
  sh.getRange(1, 1, 1, head.length).setValues([head]).setFontWeight('bold');
  if (rows.length) sh.getRange(2, 1, rows.length, head.length).setValues(rows);
  sh.setFrozenRows(1);
}

function writeLevels_(data) {
  const sh = sheet_('Levels');
  const rows = Object.keys(CODE_NAMES).map(c => [CODE_NAMES[c], (data.levels || {})[c] || 1, 8]);
  sh.clearContents();
  sh.getRange(1, 1, 1, 3).setValues([['Cardio', 'Level', 'Max']]).setFontWeight('bold');
  sh.getRange(2, 1, rows.length, 3).setValues(rows);
  sh.setFrozenRows(1);
}
