// Linkten otomatik doldurma testi: gerçek iTunes ve Spotify adreslerine gider (internet gerekir).
// Çalıştırma: node tools/dev/test-enrich.js
// Spotify API yolunu da denemek için: SPOTIFY_CLIENT_ID=... SPOTIFY_CLIENT_SECRET=... node tools/dev/test-enrich.js
const path = require('path');
const assert = require('assert');
const createEnv = require('./fakegas');

const env = createEnv(path.join(__dirname, '..', '..', 'apps-script', 'Code.gs'));
if (process.env.SPOTIFY_CLIENT_ID) {
  env.props.SPOTIFY_CLIENT_ID = process.env.SPOTIFY_CLIENT_ID;
  env.props.SPOTIFY_CLIENT_SECRET = process.env.SPOTIFY_CLIENT_SECRET;
}
const run = expr => require('vm').runInContext(expr, env.ctx);
const enrich = link => run(`enrichLink_(${JSON.stringify(link)})`);
const show = r => console.log(JSON.stringify(Object.assign({}, r, { tracks: (r.tracks || []).slice(0, 3).concat(r.tracks && r.tracks.length > 3 ? ['… ' + r.tracks.length + ' parça'] : []) })));

// link ayrıştırma
const P = l => run(`JSON.stringify(parseMusicLink_(${JSON.stringify(l)}))`);
assert.strictEqual(P('https://music.apple.com/tr/album/gnx/1781316864?l=tr'), '{"platform":"apple","id":"1781316864","country":"tr"}');
assert.strictEqual(P('https://music.apple.com/us/album/1781316864'), '{"platform":"apple","id":"1781316864","country":"us"}');
assert.strictEqual(P('https://music.apple.com/album/gnx/1781316864?i=1781316865'), '{"platform":"apple","id":"1781316864","country":"tr"}');
assert.strictEqual(P('https://open.spotify.com/intl-tr/album/0hvT3yIEysuuvkK73vgdcW?si=abc'), '{"platform":"spotify","id":"0hvT3yIEysuuvkK73vgdcW"}');
assert.strictEqual(P('spotify:album:0hvT3yIEysuuvkK73vgdcW'), '{"platform":"spotify","id":"0hvT3yIEysuuvkK73vgdcW"}');
assert.strictEqual(P('https://open.spotify.com/track/5gOfC9UzZQzTyShqPMrpjT'), 'null');
assert.strictEqual(P('merhaba'), 'null');
console.log('link ayrıştırma ok');

// Apple linki
let r = enrich('https://music.apple.com/tr/album/gnx/1781316864');
show(r);
assert.ok(r.ok);
assert.strictEqual(r.album, 'GNX');
assert.strictEqual(r.artist, 'Kendrick Lamar');
assert.strictEqual(r.genre, 'Hip-Hop/Rap');
assert.strictEqual(r.release_year, '2024');
assert.strictEqual(r.track_count, 12);
assert.strictEqual(r.tracks.length, 12);
assert.ok(r.artwork_url.includes('600x600bb'));
assert.ok(r.apple_url.startsWith('https://music.apple.com/'));

// Spotify linki (API yoksa sayfa + iTunes araması)
r = enrich('https://open.spotify.com/album/0hvT3yIEysuuvkK73vgdcW');
show(r);
assert.ok(r.ok);
assert.strictEqual(r.album, 'GNX');
assert.strictEqual(r.artist, 'Kendrick Lamar');
assert.strictEqual(r.genre, 'Hip-Hop/Rap');
assert.strictEqual(r.spotify_url, 'https://open.spotify.com/album/0hvT3yIEysuuvkK73vgdcW');
assert.ok(r.apple_url.includes('1781316864'));

// Türkçe karakterli bir albüm
r = enrich('https://open.spotify.com/album/4m2880jivSbbyEGAKfITCa');
show(r);

// Albüm aramasında çıkmayan albüm: single'a değil, parça aramasıyla asıl albüme eşleşmeli
r = enrich('https://open.spotify.com/intl-tr/album/0aVN6rMKthfuAdDXn8RTXf?si=x');
show(r);
assert.strictEqual(r.album, 'Skinty Fia');
assert.strictEqual(r.track_count, 10);
assert.ok(r.artwork_url);

// Hatalı link
r = enrich('https://example.com/x');
assert.strictEqual(r.ok, false);

// Önbellek: aynı link ikinci kez internete gitmez
env.fetchLog.length = 0;
run(`enrich_({ link: 'https://music.apple.com/tr/album/gnx/1781316864' })`);
const n1 = env.fetchLog.length;
run(`enrich_({ link: 'https://music.apple.com/tr/album/gnx/1781316864' })`);
assert.strictEqual(env.fetchLog.length, n1);
console.log('önbellek ok');
console.log('ENRICH TESTS PASSED');
