// Code.gs uçtan uca testi (sahte Apps Script ortamında). Çalıştırma: node tools/dev/test-backend.js
const fs = require('fs');
const vm = require('vm');
const crypto = require('crypto');
const assert = require('assert');

const code = fs.readFileSync(process.argv[2] || require('path').join(__dirname, '..', '..', 'apps-script', 'Code.gs'), 'utf8');
let fakeNow = Date.parse('2026-12-07T07:00:00Z'); // 10:00 Istanbul, Monday

class FakeDate extends Date {
  constructor(...a) { if (a.length === 0) super(fakeNow); else super(...a); }
  static now() { return fakeNow; }
}

function mkSheet(rows, formulaCols) {
  const s = { data: rows.map(r => r.slice()), formulaCols: formulaCols || [], writes: 0 };
  const width = () => Math.max(...s.data.map(r => r.length));
  s.getLastColumn = () => width();
  s.getLastRow = () => { for (let i = s.data.length - 1; i >= 0; i--) if (s.data[i].some(v => v !== '' && v != null)) return i + 1; return 0; };
  s.getRange = (r, c, nr = 1, nc = 1) => ({
    getValues: () => Array.from({ length: nr }, (_, i) => Array.from({ length: nc }, (_, j) => { const row = s.data[r - 1 + i] || []; const v = row[c - 1 + j]; return v == null ? '' : v; })),
    getFormulas: () => Array.from({ length: nr }, (_, i) => Array.from({ length: nc }, (_, j) => (r + i === 1 && s.formulaCols.includes(c + j)) ? '=ARRAYFORMULA()' : '')),
    setValues: (vals) => {
      vals.forEach((row, i) => row.forEach((v, j) => {
        const rr = r - 1 + i, cc = c - 1 + j;
        if (s.formulaCols.includes(cc + 1) && rr > 0) throw new Error('WROTE INTO FORMULA COLUMN ' + (cc + 1));
        if (s.validate && rr > 0) s.validate(cc + 1, v);
        while (s.data.length <= rr) s.data.push([]);
        s.data[rr][cc] = v; s.writes++;
      }));
    },
    setNumberFormat: () => {},
    setValue: (v) => { while (s.data.length < r) s.data.push([]); s.data[r - 1][c - 1] = v; },
    clearContent: () => { for (let i = 0; i < nr; i++) for (let j = 0; j < nc; j++) { const row = s.data[r - 1 + i]; if (row) row[c - 1 + j] = ''; } }
  });
  s.deleteRow = (n) => { s.data.splice(n - 1, 1); };
  return s;
}

const sheets = {
  Logs: mkSheet([
    ['log_id','user','week','status','in_plan','album','artist','genre','rating','fav_track','notes','link','apple_url','spotify_url','artwork_url','release_year','track_count','listened_date','created_at','updated_at','week_start','rating_score'],
    ['LOG-0001','Deniz','21/26','Done','Yes','Tell It Like It Is','OK Kid','Alternative','dinlenir','','','x','','','','','','','','','',''],
    ['LOG-0002','Ege','21/26','Done','Yes','Cascade','Floating Points','Electronic','best thing ever','','','y','','','','','','','','','',''],
    ['LOG-0003','Defne','22/26','Done','Yes','Bright Future','Adrianne Lenker','Singer/Songwriter','arada dönerim','','','z','','','','','','2026-05-25','','','',''],
    ['LOG-0004','Deniz','49/26','Listening','Yes','GNX','Kendrick Lamar','Hip-Hop/Rap','dinlenir','','','w','','','','','','','','','',''],
  ], [21, 22]),
  Goals: mkSheet([['goal_id','week','user','status','target','created_at','locked_at','planned_now']], [8]),
  Results: mkSheet([['week','user','target','done_in_plan','bonus','total_done','pct','hit','published_at']]),
  Weeks: mkSheet([['week','album_of_week','artist','finishers','tie_count','most_done','best_hit','missed','no_goal','published_at']]),
  Users: mkSheet([['name','platform','active','joined_week','total_logs','password_hash'],['Deniz','Spotify','Yes','21/26','',''],['Ege','Apple Music','Yes','21/26','',''],['Defne','Spotify','Yes','22/26','','']], [5]),
  Genres: mkSheet([['genre','type','added_by','note','used_count'],['Pop','Apple','','',''],['Hip-Hop/Rap','Apple','','','']], [5]),
  Ratings: mkSheet([['rating_label','score','count'],['iyi bir albüm değil',1,''],['arada dönerim',3,''],['dinlenir',4,''],['best thing ever',5,'']], [3]),
  Settings: mkSheet([['key','value','description'],['timezone','Europe/Istanbul',''],['plan_lock','4 00:00',''],['listen_end','7 23:59',''],['mark_deadline','8 23:59',''],['publish','9 00:00',''],['max_albums',30,'']]),
};

function fmt(date, tz, f) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).formatToParts(date).map(x => [x.type, x.value]));
  return f.replace('yyyy', p.year).replace('MM', p.month).replace('dd', p.day).replace('HH', p.hour).replace('mm', p.minute).replace('ss', p.second);
}
const signed = buf => Array.from(buf).map(b => b > 127 ? b - 256 : b);
const props = {};
const ctx = {
  Date: FakeDate, Math, JSON, String, Number, Object, Array, Error, console,
  SpreadsheetApp: { getActiveSpreadsheet: () => ({ getSheetByName: n => sheets[n] || null, getSpreadsheetTimeZone: () => 'Europe/Istanbul' }), flush() {}, DataValidationCriteria: {} },
  Utilities: {
    formatDate: fmt, sleep() {}, getUuid: () => crypto.randomUUID(),
    DigestAlgorithm: { SHA_256: 'sha256' }, Charset: { UTF_8: 'utf8' },
    computeDigest: (a, s) => signed(crypto.createHash('sha256').update(s, 'utf8').digest()),
    computeHmacSha256Signature: (v, k) => signed(crypto.createHmac('sha256', k).update(v, 'utf8').digest()),
  },
  Session: { getScriptTimeZone: () => 'Europe/Istanbul' },
  PropertiesService: { getScriptProperties: () => ({ getProperty: k => props[k] || null, setProperty: (k, v) => { props[k] = v; } }) },
  LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
  ContentService: { createTextOutput: t => ({ t, setMimeType() { return this; } }), MimeType: { JSON: 'json' } },
  ScriptApp: { getProjectTriggers: () => [], newTrigger: () => ({ timeBased: () => ({ everyMinutes: () => ({ create() {} }) }) }) },
  Logger: { log: (...a) => console.log('[Logger]', ...a) },
};
vm.createContext(ctx);
vm.runInContext(code, ctx);

const get = () => JSON.parse(ctx.doGet().t);
const post = body => JSON.parse(ctx.doPost({ postData: { contents: JSON.stringify(body) } }).t);
const at = iso => { fakeNow = Date.parse(iso); };
const show = (name) => sheets[name].data.map(r => r.join(' | ')).join('\n');

// ---- week math ----
const W = (s) => vm.runInContext(`weekOf_(wallFromText_('${s}'))`, ctx);
assert.strictEqual(W('2026-12-07'), '50/26');
assert.strictEqual(W('2026-12-13 23:59:59'), '50/26');
assert.strictEqual(W('2026-12-14'), '51/26');
assert.strictEqual(W('2027-01-01'), '53/26');
assert.strictEqual(W('2027-01-04'), '01/27');
assert.strictEqual(W('2024-12-30'), '01/25');
assert.strictEqual(W('2026-05-18'), '21/26');   // matches sample week_start
assert.strictEqual(vm.runInContext(`normWeek_('1/27')`, ctx), '01/27');
assert.strictEqual(vm.runInContext(`normWeek_('53/27')`, ctx), '');
assert.strictEqual(vm.runInContext(`normWeek_('53/26')`, ctx), '53/26');
console.log('week math ok');

// ---- doGet ----
let r = get(); console.log('doGet', r);
assert.strictEqual(r.ok, true); assert.strictEqual(r.week, '50/26'); assert.strictEqual(r.phase, 'plan');

// ---- auth ----
r = post({ action: 'users' }); assert.strictEqual(r.users.length, 3); assert.strictEqual(r.users[0].hasPassword, false);
r = post({ action: 'login', user: 'deniz', password: 'x' }); assert.strictEqual(r.needsPassword, true);
r = post({ action: 'setPassword', user: 'Deniz', password: '12' }); assert.strictEqual(r.ok, false);
r = post({ action: 'setPassword', user: 'Deniz', password: 'kedi123' }); assert.strictEqual(r.ok, true);
const deniz = r.token;
r = post({ action: 'setPassword', user: 'Deniz', password: 'baska' }); assert.strictEqual(r.ok, false); // needs old
r = post({ action: 'login', user: 'deniz', password: 'yanlis' }); assert.strictEqual(r.ok, false);
r = post({ action: 'login', user: 'deniz', password: 'kedi123' }); assert.strictEqual(r.token, deniz); assert.strictEqual(r.user, 'Deniz');
r = post({ action: 'meta', user: 'Deniz', token: 'bad' }); assert.strictEqual(r.auth, false);
const ege = post({ action: 'setPassword', user: 'Ege', password: 'ege1' }).token;
assert.ok(!JSON.stringify(post({ action: 'meta', user: 'Deniz', token: deniz })).includes('password_hash'));
console.log('auth ok');
const D = { user: 'Deniz', token: deniz }, E = { user: 'Ege', token: ege };

// ---- plan phase ----
r = post({ ...D, action: 'meta' }); assert.strictEqual(r.clock.phase, 'plan'); assert.strictEqual(r.clock.prevWeek, '49/26'); assert.strictEqual(r.clock.prevPhase, 'mark');
console.log('clock', r.clock);
r = post({ ...D, action: 'addLog', in_plan: 'Yes', album: 'A1', artist: 'X' }); assert.ok(r.ok, r.error); const a1 = r.log.log_id; assert.strictEqual(a1, 'LOG-0005');
r = post({ ...D, action: 'addLog', in_plan: 'Yes', album: 'Ortak', artist: 'Y', genre: 'Yeni Tür' }); assert.ok(r.ok, r.error); const d2 = r.log.log_id;
r = post({ ...E, action: 'addLog', in_plan: 'Yes', album: 'ortak', artist: 'y' }); assert.ok(r.ok, r.error); const e1 = r.log.log_id;
r = post({ ...E, action: 'addLog', in_plan: 'Yes', album: 'Silinecek' }); const e2 = r.log.log_id;
r = post({ ...E, action: 'removeLog', log_id: e2 }); assert.ok(r.ok, r.error);
r = post({ ...D, action: 'removeLog', log_id: e1 }); assert.strictEqual(r.ok, false); // not owner
r = post({ ...E, action: 'addLog', in_plan: 'No', album: 'Bonus', listened_date: '2026-12-07' }); assert.ok(r.ok, r.error); assert.strictEqual(r.log.status, 'Done');
r = post({ ...E, action: 'addLog', in_plan: 'No', album: 'Gelecek', listened_date: '2026-12-20' }); assert.strictEqual(r.ok, false);
r = post({ ...E, action: 'addLog', in_plan: 'No', album: 'Eski', listened_date: '2026-11-20' }); assert.ok(r.ok); assert.strictEqual(r.log.week, '47/26');
r = post({ ...E, action: 'addLog', in_plan: 'No', album: 'Uyari', week: '50/26', listened_date: '2026-12-01' }); assert.strictEqual(r.warnings.length, 1);
r = post({ ...D, action: 'addLog', in_plan: 'Yes', album: 'Cok ileri', week: '52/26' }); assert.strictEqual(r.ok, false);
r = post({ ...D, action: 'addLog', in_plan: 'Yes', album: 'Gelecek hafta', week: '51/26' }); assert.ok(r.ok, r.error);
r = post({ ...D, action: 'addLog', in_plan: 'Yes', album: 'Eski hafta', week: '49/26' }); assert.strictEqual(r.ok, false);
r = post({ ...D, action: 'addLog', in_plan: 'Yes' }); assert.strictEqual(r.ok, false);
r = post({ ...D, action: 'addLog', in_plan: 'Yes', album: 'z', rating: 'süper' }); assert.strictEqual(r.ok, false);
r = post({ ...D, action: 'updateLog', log_id: d2, changes: { status: 'Done', rating: 'dinlenir', fav_track: 'T' } }); assert.ok(r.ok, r.error); assert.strictEqual(r.log.listened_date, '2026-12-07');
assert.strictEqual(r.log.rating, 4); // eski ifade yıldıza çevrilir
// yıldız puanı: 0.5–5, buçuklu
r = post({ ...D, action: 'updateLog', log_id: d2, changes: { rating: 3.5 } }); assert.ok(r.ok, r.error); assert.strictEqual(r.log.rating, 3.5);
r = post({ ...D, action: 'updateLog', log_id: d2, changes: { rating: '4,5' } }); assert.ok(r.ok, r.error); assert.strictEqual(r.log.rating, 4.5);
r = post({ ...D, action: 'updateLog', log_id: d2, changes: { rating: 3.3 } }); assert.strictEqual(r.ok, false);
r = post({ ...D, action: 'updateLog', log_id: d2, changes: { rating: 6 } }); assert.strictEqual(r.ok, false);
r = post({ ...D, action: 'updateLog', log_id: d2, changes: { rating: '' } }); assert.ok(r.ok, r.error); assert.strictEqual(r.log.rating, '');
r = post({ ...D, action: 'updateLog', log_id: d2, changes: { rating: 0.5 } }); assert.ok(r.ok, r.error); assert.strictEqual(r.log.rating, 0.5);
r = post({ ...D, action: 'updateLog', log_id: d2, changes: { rating: 'dinlenir' } }); assert.ok(r.ok, r.error);
r = post({ ...E, action: 'updateLog', log_id: e1, changes: { status: 'Done' } }); assert.ok(r.ok, r.error);
r = post({ ...D, action: 'getWeek' }); assert.ok(r.ok);
console.log('progress', r.progress);
assert.deepStrictEqual(r.progress.find(p => p.user === 'Deniz'), { user: 'Deniz', planned: 2, done: 1, bonus: 0, target: 2, locked: false });
assert.ok(show('Genres').includes('Yeni Tür | Custom | Deniz'));
console.log('plan phase ok');

// ---- after lock (Thursday) ----
at('2026-12-09T21:00:01Z'); // Thu 00:00:01 Istanbul
assert.strictEqual(get().phase, 'listen');
r = post({ ...D, action: 'addLog', in_plan: 'Yes', album: 'Gec' }); assert.strictEqual(r.ok, false); console.log('locked msg:', r.error);
r = post({ ...D, action: 'removeLog', log_id: a1 }); assert.strictEqual(r.ok, false);
r = post({ ...D, action: 'updateLog', log_id: a1, changes: { in_plan: 'No' } }); assert.strictEqual(r.ok, false);
r = post({ ...D, action: 'updateLog', log_id: a1, changes: { notes: 'güzel' } }); assert.ok(r.ok);
ctx.tick();
console.log(show('Goals'));
assert.ok(show('Goals').includes('50/26 | Deniz | Locked | 2'));
assert.ok(show('Goals').includes('50/26 | Ege | Locked | 1'));
assert.ok(show('Goals').includes('51/26 | Deniz | Open'));
assert.deepStrictEqual(sheets.Weeks.data.slice(1).map(r=>r[0]).sort(), ['47/26','49/26']); // past publish moments

// ---- Tue 8 Dec 00:00 → 49/26 published ----
at('2026-12-07T21:00:00Z');
// (time went back for test; just call tick at publish time of 49)
ctx.tick();
console.log(show('Weeks'));

// ---- Tue 15 Dec 00:00 → 50/26 published ----
at('2026-12-14T21:00:00Z');
ctx.tick(); ctx.tick();
console.log(show('Results'));
console.log(show('Weeks'));
const w50 = sheets.Weeks.data.filter(r => r[0] === '50/26');
assert.strictEqual(w50.length, 1);
assert.strictEqual(w50[0][1], 'Ortak'); assert.strictEqual(w50[0][3], 2);
assert.ok(w50[0][5].startsWith('Ege')); // Ege: 1 plan + 2 bonus (Bonus, Uyari)
assert.strictEqual(w50[0][6], 'Ege (1/1)');
assert.strictEqual(w50[0][7], 'Deniz (1/2)');
assert.strictEqual(w50[0][8], 'Defne');
r = post({ ...D, action: 'getResults' }); assert.strictEqual(r.week, '50/26'); assert.strictEqual(r.results.length, 3); console.log('weeks list', r.weeks);
r = post({ ...D, action: 'getArchive', filter: { user: 'ege' } }); assert.ok(r.logs.every(l => l.user === 'Ege')); assert.strictEqual(r.logs[0].week, '50/26');
// retro Done after publish does not change results
r = post({ ...D, action: 'updateLog', log_id: a1, changes: { status: 'Done' } }); assert.ok(r.ok);
ctx.tick();
assert.strictEqual(sheets.Weeks.data.filter(r => r[0] === '50/26').length, 1);
// ---- Users'ta adın başında boşluk varken (" Sila") albüm eklemek ----
// Gerçek sheet'teki gibi: Logs.user açılır listesi yalnızca Users'taki adı birebir kabul eder.
sheets.Users.data.push([' Sila', 'Spotify', 'Yes', '', '', '']);
sheets.Logs.validate = (col, v) => {
  if (col === 2 && !sheets.Users.data.slice(1).some(u => u[0] === v)) throw new Error('veri doğrulama: ' + v);
};
const sila = post({ action: 'setPassword', user: 'Sila', password: 'sila1' });
assert.ok(sila.ok, JSON.stringify(sila));
assert.ok(sheets.Users.data.some(u => u[0] === 'Sila'), 'Users adı kırpılmalı');
const logsBefore = sheets.Logs.data.length;
r = post({ user: 'Sila', token: sila.token, action: 'addLog', album: 'Test', in_plan: 'No', week: '51/26' });
assert.ok(r.ok, JSON.stringify(r));
// Doğrulama yine de reddederse yarım satır kalmamalı
sheets.Logs.validate = (col) => { if (col === 2) throw new Error('veri doğrulama'); };
const lastRow = sheets.Logs.getLastRow();
r = post({ user: 'Sila', token: sila.token, action: 'addLog', album: 'Test2', in_plan: 'No', week: '51/26' });
assert.strictEqual(r.ok, false); assert.ok(/yazılamadı/.test(r.error), r.error);
assert.strictEqual(sheets.Logs.getLastRow(), lastRow, 'yarım satır kalmamalı');
sheets.Logs.validate = null;
r = post({ user: 'Sila', token: sila.token, action: 'addLog', album: 'Test3', in_plan: 'No', week: '51/26' });
assert.ok(r.ok, JSON.stringify(r));
assert.strictEqual(sheets.Logs.data[sheets.Logs.getLastRow() - 1][1], 'Sila');
console.log('ALL TESTS PASSED');
