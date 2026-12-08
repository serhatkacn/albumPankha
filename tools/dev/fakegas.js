const fs = require('fs'); const vm = require('vm'); const crypto = require('crypto'); const { execFileSync } = require('child_process');
module.exports = function createEnv(codePath) {
let fakeNow = null;
const nowMs = () => fakeNow === null ? Date.now() : fakeNow;
class FakeDate extends Date {
  constructor(...a) { if (a.length === 0) super(nowMs()); else super(...a); }
  static now() { return nowMs(); }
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
  Ratings: mkSheet([['rating_label','score','count'],['iyi bir albüm değil',1,''],['tek seferlik deneyimdi döneceğimi düşünmüyorum',2,''],['arada dönerim',3,''],['dinlenir',4,''],['best thing ever',5,'']], [3]),
  Settings: mkSheet([['key','value','description'],['timezone','Europe/Istanbul',''],['plan_lock','4 00:00',''],['listen_end','7 23:59',''],['mark_deadline','8 23:59',''],['publish','9 00:00',''],['max_albums',30,'']]),
};

function fmt(date, tz, f) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).formatToParts(date).map(x => [x.type, x.value]));
  return f.replace('yyyy', p.year).replace('MM', p.month).replace('dd', p.day).replace('HH', p.hour).replace('mm', p.minute).replace('ss', p.second);
}
const signed = buf => Array.from(buf).map(b => b > 127 ? b - 256 : b);
const props = {}; const cache = {}; const fetchLog = [];
const ctx = {
  Date: FakeDate, Math, JSON, String, Number, Object, Array, Error, console,
  SpreadsheetApp: { getActiveSpreadsheet: () => ({ getSheetByName: n => sheets[n] || null, getSpreadsheetTimeZone: () => 'Europe/Istanbul' }), flush() {}, DataValidationCriteria: {} },
  Utilities: {
    formatDate: fmt, sleep() {}, getUuid: () => crypto.randomUUID(),
    DigestAlgorithm: { SHA_256: 'sha256', MD5: 'md5' }, base64Encode: s => Buffer.from(s).toString('base64'), Charset: { UTF_8: 'utf8' },
    computeDigest: (a, s) => signed(crypto.createHash(a).update(s, 'utf8').digest()),
    computeHmacSha256Signature: (v, k) => signed(crypto.createHmac('sha256', k).update(v, 'utf8').digest()),
  },
  Session: { getScriptTimeZone: () => 'Europe/Istanbul' },
  // Gerçek internet isteği (curl ile, Apps Script gibi senkron). fetchLog testlerde kontrol için.
  UrlFetchApp: { fetch(url, o = {}) {
    fetchLog.push(url);
    const args = ['-s', '-m', '20', '-D', '-', '-o', '-'];
    if (o.followRedirects !== false) args.push('-L');
    Object.entries(o.headers || {}).forEach(([k, v]) => args.push('-H', k + ': ' + v));
    if ((o.method || 'get').toLowerCase() === 'post') {
      args.push('-X', 'POST');
      if (o.payload && typeof o.payload === 'object') Object.entries(o.payload).forEach(([k, v]) => args.push('--data-urlencode', k + '=' + v));
      else if (o.payload) args.push('--data', String(o.payload));
    }
    args.push(url);
    const raw = execFileSync('curl', args, { maxBuffer: 20e6 }).toString('utf8');
    // son başlık bloğunu ayır (yönlendirmelerde birden fazla olur)
    let rest = raw, head = '';
    while (/^HTTP\/[\d.]+ \d+/.test(rest)) { const i = rest.indexOf('\r\n\r\n'); if (i < 0) break; head = rest.slice(0, i); rest = rest.slice(i + 4); }
    const code = +(head.match(/^HTTP\/[\d.]+ (\d+)/) || [0, 0])[1];
    const headers = {}; head.split('\r\n').slice(1).forEach(l => { const j = l.indexOf(':'); if (j > 0) headers[l.slice(0, j).trim()] = l.slice(j + 1).trim(); });
    return { getResponseCode: () => code, getContentText: () => rest, getHeaders: () => headers };
  } },
  CacheService: { getScriptCache: () => ({ get: k => cache[k] || null, put: (k, v) => { cache[k] = v; } }) },
  PropertiesService: { getScriptProperties: () => ({ getProperty: k => props[k] || null, setProperty: (k, v) => { props[k] = v; } }) },
  LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
  ContentService: { createTextOutput: t => ({ t, setMimeType() { return this; } }), MimeType: { JSON: 'json' } },
  ScriptApp: { getProjectTriggers: () => [], newTrigger: () => ({ timeBased: () => ({ everyMinutes: () => ({ create() {} }) }) }) },
  Logger: { log: (...a) => console.log('[Logger]', ...a) },
};
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(codePath,'utf8'), ctx);


return { ctx, sheets, props, cache, fetchLog, setNow(ms) { fakeNow = ms; } };
};
