// AlbumLog ön yüzü. Sunucuyla yalnızca api.js üzerinden konuşur.

// ---------- küçük yardımcılar ----------
const $ = (sel, el = document) => el.querySelector(sel);
const $$ = (sel, el = document) => Array.from(el.querySelectorAll(sel));
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const same = (a, b) => String(a ?? '').trim().toLowerCase() === String(b ?? '').trim().toLowerCase();

const STATUS_TR = { Planned: 'planlı', Listening: 'dinleniyor', Done: 'done', Skipped: 'bıraktı' };
const DAYS_TR = ['Paz', 'Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt'];
const MONTHS_TR = ['Oca', 'Şub', 'Mar', 'Nis', 'May', 'Haz', 'Tem', 'Ağu', 'Eyl', 'Eki', 'Kas', 'Ara'];

const pref = {
  get(k, fallback) { try { const v = localStorage.getItem('albumlog.pref.' + k); return v === null ? fallback : JSON.parse(v); } catch { return fallback; } },
  set(k, v) { try { localStorage.setItem('albumlog.pref.' + k, JSON.stringify(v)); } catch { /* gizli mod */ } },
};

// ---------- hafta hesabı (sunucudakiyle aynı: ISO hafta, "WW/YY") ----------
const DAY = 864e5;
function firstMonday(y) { const j = Date.UTC(y, 0, 4); return j - ((new Date(j).getUTCDay() + 6) % 7) * DAY; }
function weekStart(w) { const m = /^(\d{1,2})\/(\d{2})$/.exec(w); return m ? firstMonday(2000 + +m[2]) + (+m[1] - 1) * 7 * DAY : NaN; }
function weekOf(ms) {
  const d = Math.floor(ms / DAY) * DAY;
  const th = d - ((new Date(d).getUTCDay() + 6) % 7) * DAY + 3 * DAY;
  const y = new Date(th).getUTCFullYear();
  const w = Math.floor((th - firstMonday(y)) / (7 * DAY)) + 1;
  return String(w).padStart(2, '0') + '/' + String(y % 100).padStart(2, '0');
}
const addWeeks = (w, n) => weekOf(weekStart(w) + n * 7 * DAY);
function weekRange(w) {
  const a = new Date(weekStart(w)), b = new Date(weekStart(w) + 6 * DAY);
  return a.getUTCMonth() === b.getUTCMonth()
    ? `${a.getUTCDate()}–${b.getUTCDate()} ${MONTHS_TR[b.getUTCMonth()]}`
    : `${a.getUTCDate()} ${MONTHS_TR[a.getUTCMonth()]} – ${b.getUTCDate()} ${MONTHS_TR[b.getUTCMonth()]}`;
}
/** "2026-12-10 00:00:00" → "Per 10 Ara 00:00" (sunucu saati zaten İstanbul'a göre) */
function fmtMoment(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?: (\d{2}):(\d{2}))?/.exec(s || '');
  if (!m) return s || '';
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return `${DAYS_TR[d.getUTCDay()]} ${+m[3]} ${MONTHS_TR[+m[2] - 1]}` + (m[4] ? ` ${m[4]}:${m[5]}` : '');
}

// ---------- durum ----------
const state = {
  meta: null,
  tab: 'week',
  week: null,          // ekranda seçili hafta
  weekData: null,      // getWeek cevabı
};

// ---------- bildirim ve pencere ----------
let toastTimer;
function toast(msg, bad = false) {
  const t = $('#toast');
  t.textContent = msg;
  t.className = 'toast' + (bad ? ' bad' : '');
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, bad ? 5000 : 2600);
}

function openSheet(html) {
  const s = $('#sheet');
  $('.sheet-body', s).innerHTML = `<button class="close" data-close aria-label="Kapat">×</button>` + html;
  s.hidden = false;
  return $('.sheet-body', s);
}
function closeSheet() { $('#sheet').hidden = true; }
document.addEventListener('click', e => { if (e.target.closest('[data-close]')) closeSheet(); });
document.addEventListener('keydown', e => { if (e.key === 'Escape') closeSheet(); });

/** Düğmeyi işlem bitene kadar kilitler, hatayı gösterir. */
async function busy(btn, fn) {
  const label = btn ? btn.textContent : '';
  if (btn) { btn.disabled = true; btn.textContent = '…'; }
  try { return await fn(); }
  catch (err) {
    if (err.data && err.data.auth === false) { closeSheet(); showLogin(); }
    toast(err.message, true);
  } finally { if (btn && btn.isConnected) { btn.disabled = false; btn.textContent = label; } }
}

// ---------- açılış ----------
async function boot() {
  if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js').catch(() => {});
  $$('#deck .vb').forEach(b => b.addEventListener('click', () => switchTab(b.dataset.tab)));
  $('#menuBtn').addEventListener('click', showMenu);
  if (!Api.session) return showLogin();
  await loadMeta();
}

async function loadMeta() {
  $('#view').innerHTML = '<p class="loading">yükleniyor</p>';
  try {
    state.meta = await Api.meta();
    pref.set('meta', state.meta);
  } catch (err) {
    if (err.data.auth === false) return showLogin();
    state.meta = pref.get('meta', null);
    if (!state.meta) {
      $('#view').innerHTML = `<div class="alert warn">${esc(err.message)}</div><button class="btn" id="retry">&gt; TEKRAR DENE</button>`;
      $('#retry').onclick = loadMeta;
      return;
    }
    toast('Çevrimdışı: son kaydedilen bilgiler gösteriliyor.', true);
  }
  $('#meName').textContent = state.meta.me.name;
  $('#menuBtn').hidden = false;
  $('#deck').hidden = false;
  state.week = state.week || state.meta.clock.week;
  switchTab(state.tab);
}

function switchTab(tab) {
  state.tab = tab;
  $$('#deck .vb').forEach(b => b.classList.toggle('on', b.dataset.tab === tab));
  window.scrollTo(0, 0);
  if (tab === 'week') return loadWeek();
  if (tab === 'results') return loadResults();
  return loadArchive();
}

// ---------- giriş ----------
async function showLogin() {
  $('#menuBtn').hidden = true;
  $('#deck').hidden = true;
  const view = $('#view');
  view.innerHTML = '<p class="loading">yükleniyor</p>';
  let users;
  try { users = (await Api.users()).users; }
  catch (err) {
    view.innerHTML = `<div class="alert warn">${esc(err.message)}</div><button class="btn" id="retry">&gt; TEKRAR DENE</button>`;
    $('#retry').onclick = showLogin;
    return;
  }
  let picked = users.find(u => same(u.name, pref.get('lastUser', ''))) || null;

  const render = () => {
    const first = picked && !picked.hasPassword;
    view.innerHTML = `
      <div class="title">ALBUMLOG</div>
      <p class="m center s">[ haftalık dinleme defteri ]</p>
      <h2>kimsin?</h2>
      <div>${users.map(u => `<button class="pill ${picked && u.name === picked.name ? 'on' : ''}" data-user="${esc(u.name)}">${esc(u.name)}</button>`).join('')}</div>
      ${picked ? `
        <form id="loginForm" autocomplete="on">
          <input type="text" name="username" value="${esc(picked.name)}" autocomplete="username" hidden>
          ${first ? `<div class="alert">İlk girişin. Kendine bir şifre belirle (en az 4 karakter).</div>` : ''}
          <label class="field"><span>${first ? 'yeni şifre' : 'şifre'}</span>
            <input type="password" id="pw" autocomplete="${first ? 'new-password' : 'current-password'}" required minlength="4"></label>
          ${first ? `<label class="field"><span>şifre (tekrar)</span><input type="password" id="pw2" autocomplete="new-password" required></label>` : ''}
          <div class="err" id="loginErr"></div>
          <button class="btn" type="submit">&gt; ${first ? 'ŞİFREMİ BELİRLE' : 'GİRİŞ'}</button>
        </form>` : `<p class="m s" style="margin-top:12px">Adını seç. Listede yoksan sheet'teki Users sekmesine eklenmen gerekiyor.</p>`}`;

    $$('[data-user]', view).forEach(b => b.addEventListener('click', () => {
      picked = users.find(u => u.name === b.dataset.user);
      render();
      $('#pw').focus();
    }));
    const form = $('#loginForm');
    if (!form) return;
    form.addEventListener('submit', async e => {
      e.preventDefault();
      const pw = $('#pw').value;
      const errEl = $('#loginErr');
      errEl.textContent = '';
      if (pw.length < 4) { errEl.textContent = 'Şifre en az 4 karakter olmalı.'; return; }
      if (first && pw !== $('#pw2').value) { errEl.textContent = 'İki şifre aynı değil.'; return; }
      const btn = $('button[type=submit]', form);
      btn.disabled = true;
      try {
        if (first) await Api.setPassword(picked.name, pw);
        else await Api.login(picked.name, pw);
        pref.set('lastUser', picked.name);
        toast(first ? 'Şifren kaydedildi.' : 'Hoş geldin ' + picked.name);
        await loadMeta();
      } catch (err) {
        errEl.textContent = err.message;
        btn.disabled = false;
      }
    });
  };
  render();
}

function showMenu() {
  const me = state.meta.me;
  const body = openSheet(`
    <div class="y" style="font-size:16px">${esc(me.name)}</div>
    <div class="m s">platform: ${esc(me.platform || '–')}</div>
    <h2>şifre değiştir</h2>
    <form id="pwForm">
      <label class="field"><span>eski şifre</span><input type="password" id="old" autocomplete="current-password" required></label>
      <label class="field"><span>yeni şifre</span><input type="password" id="new1" autocomplete="new-password" required minlength="4"></label>
      <div class="err" id="pwErr"></div>
      <button class="btn secondary" type="submit">&gt; ŞİFREYİ DEĞİŞTİR</button>
    </form>
    <button class="btn danger" id="logout">&gt; ÇIKIŞ YAP</button>`);
  $('#pwForm', body).addEventListener('submit', async e => {
    e.preventDefault();
    const n = $('#new1', body).value;
    if (n.length < 4) { $('#pwErr', body).textContent = 'Şifre en az 4 karakter olmalı.'; return; }
    await busy($('#pwForm button', body), async () => {
      await Api.setPassword(me.name, n, $('#old', body).value);
      closeSheet();
      toast('Şifren değişti.');
    });
  });
  $('#logout', body).addEventListener('click', () => {
    Api.signOut();
    state.meta = null;
    closeSheet();
    showLogin();
  });
}

// ---------- bu hafta ----------
async function loadWeek(quiet = false) {
  const week = state.week;
  const cacheKey = 'week.' + week;
  if (!quiet) {
    const cached = pref.get(cacheKey, null);
    if (cached) { state.weekData = cached; renderWeek(); }
    else $('#view').innerHTML = '<p class="loading">yükleniyor</p>';
  }
  try {
    const data = await Api.getWeek(week);
    if (state.week !== week || state.tab !== 'week') return;   // bu arada başka yere geçildi
    state.weekData = data;
    pref.set(cacheKey, data);
    renderWeek();
  } catch (err) {
    if (err.data.auth === false) return showLogin();
    toast(err.message, true);
  }
}

function myLogs() {
  const me = state.meta.me.name;
  return state.weekData.logs.filter(l => same(l.user, me));
}

function phaseAlert(d) {
  const dl = d.deadlines;
  switch (d.phase) {
    case 'plan': return `<div class="alert">[PLAN AÇIK] kilit: ${esc(fmtMoment(dl.plan_lock))}</div>`;
    case 'listen': return `<div class="alert">[PLAN KİLİTLİ] dinleme bitişi: ${esc(fmtMoment(dl.listen_end))}</div>`;
    case 'mark': return `<div class="alert warn">[SON GÜN] done işaretlemek için son an: ${esc(fmtMoment(dl.mark_deadline))}</div>`;
    case 'waiting': return `<div class="alert warn">[KAPANDI] karne yayını: ${esc(fmtMoment(dl.publish))}</div>`;
    default: return `<div class="alert warn">[KAPANDI] bu haftanın karnesi yayınlandı</div>`;
  }
}

function sortLogs(list) {
  const by = pref.get('weekSort', 'added');
  const order = { Listening: 0, Planned: 1, Done: 2, Skipped: 3 };
  const copy = list.slice();
  if (by === 'artist') copy.sort((a, b) => String(a.artist).localeCompare(String(b.artist), 'tr') || String(a.album).localeCompare(String(b.album), 'tr'));
  else if (by === 'status') copy.sort((a, b) => (order[a.status] ?? 9) - (order[b.status] ?? 9));
  else copy.sort((a, b) => String(a.log_id).localeCompare(String(b.log_id)));
  return copy;
}

function coverHtml(log, cls = 'cover') {
  const img = log.artwork_url ? `<img src="${esc(log.artwork_url)}" alt="" loading="lazy">` : '◉';
  return `<div class="${cls}">${img}</div>`;
}

function metaLine(log) {
  return [log.release_year, log.genre, log.track_count ? log.track_count + ' parça' : ''].filter(Boolean).map(esc).join(' · ');
}

function renderWeek() {
  const d = state.weekData;
  const clock = state.meta.clock;
  const me = state.meta.me.name;
  const cur = clock.week;
  const weeks = [[addWeeks(cur, -1), 'geçen'], [cur, 'bu hafta'], [addWeeks(cur, 1), 'gelecek']];

  const mine = myLogs();
  const planned = mine.filter(l => l.in_plan === 'Yes');
  const myProg = d.progress.find(p => same(p.user, me)) || { planned: 0, done: 0, target: 0 };
  const isPlan = d.phase === 'plan';
  const isFuture = weekStart(d.week) > weekStart(cur);
  const target = myProg.target;
  const pct = target ? Math.min(100, Math.round(myProg.done / target * 100)) : 0;

  const others = d.progress.filter(p => !same(p.user, me));
  const crew = [myProg.user ? myProg : { user: me, ...myProg }].concat(others).map(p => {
    const mineCls = same(p.user, me) ? 'me' : '';
    const v = isPlan ? `${p.planned}` : (p.target ? `${p.done}/${p.target}` : '–');
    const bonus = !isPlan && p.bonus ? ` +${p.bonus}` : '';
    return `<span class="${mineCls}"><b>${esc(p.user)}</b> ${v}${bonus}</span>`;
  }).join('');

  const markPrev = d.week === cur && clock.prevPhase === 'mark';

  const sort = pref.get('weekSort', 'added');
  const othersLogs = d.logs.filter(l => !same(l.user, me));
  const groups = {};
  othersLogs.forEach(l => { (groups[l.user] = groups[l.user] || []).push(l); });

  $('#view').innerHTML = `
    <div class="weeks">${weeks.map(([w, label]) => `<button class="pill ${w === d.week ? 'on' : ''}" data-week="${w}">${label}<br><span class="xs">${w}</span></button>`).join('')}</div>
    <div class="m s center" style="margin-top:6px">${esc(weekRange(d.week))}</div>
    ${phaseAlert(d)}
    ${markPrev ? `<button class="alert warn" style="width:100%;text-align:left" id="goPrev">&gt; geçen haftanın (${esc(clock.prevWeek)}) albümlerini bitir: bugün son gün</button>` : ''}

    ${isPlan
      ? `<div class="score g">${String(planned.length).padStart(2, '0')}</div><div class="m s">albüm planladın${isFuture ? ' (gelecek hafta)' : ''}</div>`
      : `<div class="score g">${String(myProg.done).padStart(2, '0')}/${String(target).padStart(2, '0')}</div>
         <div class="bar"><div style="width:${pct}%"></div></div>
         <div class="m s">${target ? 'hedefin ' + target + ' albüm' : 'bu hafta hedef girmedin'}${myProg.bonus ? ` · +${myProg.bonus} bonus` : ''}</div>`}
    <div class="crew" style="margin-top:8px">${crew}</div>

    <button class="btn" id="addBtn">&gt; + ${isPlan ? 'ALBÜM EKLE' : 'BONUS ALBÜM'}</button>

    <div class="toolbar">
      <h2 style="margin:0">albümlerin (${mine.length})</h2>
      <select id="sortSel" aria-label="Sırala">
        <option value="added" ${sort === 'added' ? 'selected' : ''}>eklenme</option>
        <option value="artist" ${sort === 'artist' ? 'selected' : ''}>sanatçı</option>
        <option value="status" ${sort === 'status' ? 'selected' : ''}>durum</option>
      </select>
    </div>
    ${mine.length ? `<div class="grid">${sortLogs(mine).map(l => {
      const cls = l.status === 'Done' ? 'done' : l.status === 'Skipped' ? 'skipped' : '';
      return `<button class="album ${cls}" data-log="${esc(l.log_id)}">
        <div class="cover">${l.artwork_url ? `<img src="${esc(l.artwork_url)}" alt="" loading="lazy">` : '◉'}</div>
        <div class="name">${esc(l.album || l.link)}</div>
        <div class="artist">${esc(l.artist || '–')}</div>
        ${metaLine(l) ? `<div class="meta">${metaLine(l)}</div>` : ''}
        <div class="state ${l.status === 'Done' ? 'g' : 'm'}">${l.in_plan === 'Yes' ? '' : 'bonus · '}${STATUS_TR[l.status] || esc(l.status)}</div>
        ${starsHtml(l.rating)}
      </button>`;
    }).join('')}</div>`
    : `<div class="empty">${isPlan ? 'Bu hafta ne dinleyeceksin? İlk albümünü ekle.' : 'Bu hafta kaydın yok.'}</div>`}

    <h2>ekip</h2>
    <div class="crew-list">
      ${Object.keys(groups).length ? Object.keys(groups).map(u => `
        <div class="who">${esc(u)}</div>
        ${sortLogs(groups[u]).map(l => `
          <div class="line-item" data-log="${esc(l.log_id)}" role="button" tabindex="0">
            <div class="mini">${l.artwork_url ? `<img src="${esc(l.artwork_url)}" alt="" loading="lazy">` : ''}</div>
            <div class="txt"><div>${esc(l.album || l.link)}</div><div class="y s">${esc(l.artist || '–')}</div></div>
            <span class="s ${l.status === 'Done' ? 'g' : 'm'}">${l.in_plan === 'Yes' ? '' : 'bonus · '}${STATUS_TR[l.status] || esc(l.status)}</span>
          </div>`).join('')}`).join('')
      : '<p class="m s">Ekipten bu hafta henüz kayıt yok.</p>'}
    </div>`;

  $$('[data-week]').forEach(b => b.addEventListener('click', () => { state.week = b.dataset.week; loadWeek(); }));
  const goPrev = $('#goPrev');
  if (goPrev) goPrev.addEventListener('click', () => { state.week = clock.prevWeek; loadWeek(); });
  $('#sortSel').addEventListener('change', e => { pref.set('weekSort', e.target.value); renderWeek(); });
  $('#addBtn').addEventListener('click', () => showAddSheet(isPlan, isFuture));
  $$('[data-log]').forEach(el => el.addEventListener('click', () => showLog(d.logs.find(l => l.log_id === el.dataset.log), { peers: d.logs, phase: d.phase, refresh: () => loadWeek(true) })));
}

// ---------- albüm ekle ----------
const LINK_RE = /(open\.spotify\.com|spotify\.link|spotify:album:|music\.apple\.com|itunes\.apple\.com)/i;

function showAddSheet(isPlan, isFuture) {
  const d = state.weekData;
  let inPlan = isPlan;
  let found = null;        // linkten gelen bilgiler
  let pending = null;      // süren arama
  let lastLink = '';
  const genres = (state.meta.genres || []).map(g => `<option value="${esc(g.genre)}">`).join('');
  const body = openSheet(`
    <h2 style="margin-top:0">${esc(d.week)} · albüm ekle</h2>
    ${isPlan && !isFuture ? `<div class="status-row">
      <button type="button" class="pill on" data-plan="Yes">plana ekle</button>
      <button type="button" class="pill" data-plan="No">bonus (bitirdim)</button></div>` : ''}
    ${!isPlan ? `<div class="alert">Plan kilitli: bu albüm bonus olarak eklenir, hedefini etkilemez ama "en çok bitiren"e sayılır.</div>` : ''}
    <form id="addForm">
      <label class="field"><span>spotify ya da apple music linki</span>
        <input id="fLink" type="url" inputmode="url" autocomplete="off" placeholder="https://open.spotify.com/album/…"></label>
      ${navigator.clipboard && navigator.clipboard.readText ? `<button type="button" class="link-btn" id="pasteBtn">panodan yapıştır</button>` : ''}
      <div id="preview"></div>
      <button type="button" class="link-btn" id="manualBtn">linkim yok, elle gireceğim</button>
      <div id="manual" hidden>
        <label class="field"><span>albüm</span><input id="fAlbum" autocomplete="off" placeholder="GNX"></label>
        <label class="field"><span>sanatçı</span><input id="fArtist" autocomplete="off" placeholder="Kendrick Lamar"></label>
        <label class="field"><span>tür (isteğe bağlı)</span><input id="fGenre" list="genreList" autocomplete="off" placeholder="Hip-Hop/Rap"><datalist id="genreList">${genres}</datalist></label>
      </div>
      <div class="err" id="addErr"></div>
      <button class="btn" type="submit">&gt; EKLE</button>
    </form>`);

  const preview = $('#preview', body), manual = $('#manual', body), errEl = $('#addErr', body);
  const showManual = () => {
    manual.hidden = false;
    $('#manualBtn', body).hidden = true;
    if (found) {
      $('#fAlbum', body).value = found.album || '';
      $('#fArtist', body).value = found.artist || '';
      $('#fGenre', body).value = found.genre || '';
    }
  };

  const lookup = link => {
    link = link.trim();
    if (link === lastLink) return pending;
    lastLink = link;
    found = null;
    errEl.textContent = '';
    if (manual.hidden) $('#manualBtn', body).hidden = false;
    if (!link) { preview.innerHTML = ''; return null; }
    if (!LINK_RE.test(link)) { preview.innerHTML = `<p class="m s">Spotify ya da Apple Music albüm linki yapıştır.</p>`; return null; }
    preview.innerHTML = '<p class="loading" style="margin:12px 0">albüm aranıyor</p>';
    pending = Api.enrich(link).then(r => {
      if (lastLink !== link) return;
      found = r;
      preview.innerHTML = `
        <div class="card sheet-head" style="padding:8px;margin-top:10px">
          ${coverHtml({ artwork_url: r.artwork_url })}
          <div style="min-width:0">
            <div class="t1">${esc(r.album)}</div>
            <div class="y">${esc(r.artist)}</div>
            <div class="m s">${metaLine(r)}</div>
            ${r.tracks && r.tracks.length ? `<div class="m xs">${r.tracks.length} parçalık liste hazır</div>` : ''}
          </div>
        </div>
        <button type="button" class="link-btn" id="fixBtn">yanlış albüm mü? düzelt</button>`;
      $('#fixBtn', body).addEventListener('click', showManual);
      $('#manualBtn', body).hidden = true;
      if (!manual.hidden) showManual();
    }).catch(err => {
      if (lastLink !== link) return;
      preview.innerHTML = `<div class="alert warn">${esc(err.message)}</div>`;
      showManual();
    }).finally(() => { if (lastLink === link) pending = null; });
    return pending;
  };

  const linkInput = $('#fLink', body);
  let timer;
  linkInput.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(() => lookup(linkInput.value), 500); });
  linkInput.addEventListener('paste', () => setTimeout(() => lookup(linkInput.value), 0));
  const pasteBtn = $('#pasteBtn', body);
  if (pasteBtn) pasteBtn.addEventListener('click', async () => {
    try { linkInput.value = (await navigator.clipboard.readText()).trim(); lookup(linkInput.value); }
    catch { linkInput.focus(); toast('Panoya erişilemedi; linki kutuya yapıştır.', true); }
  });
  $('#manualBtn', body).addEventListener('click', showManual);
  $$('[data-plan]', body).forEach(b => b.addEventListener('click', () => {
    inPlan = b.dataset.plan === 'Yes';
    $$('[data-plan]', body).forEach(x => x.classList.toggle('on', x === b));
  }));
  linkInput.focus();

  $('#addForm', body).addEventListener('submit', async e => {
    e.preventDefault();
    const submit = $('#addForm button[type=submit]', body);
    await busy(submit, async () => {
      if (pending) await pending.catch(() => {});
      const link = linkInput.value.trim();
      const log = { week: d.week, in_plan: inPlan ? 'Yes' : 'No', link };
      if (found) {
        Object.assign(log, {
          album: found.album, artist: found.artist, genre: found.genre, genre_type: found.genre ? 'Apple' : '',
          apple_url: found.apple_url, spotify_url: found.spotify_url, artwork_url: found.artwork_url,
          release_year: found.release_year, track_count: found.track_count,
        });
      }
      if (!manual.hidden) {
        log.album = $('#fAlbum', body).value.trim();
        log.artist = $('#fArtist', body).value.trim();
        const g = $('#fGenre', body).value.trim();
        if (!found || g !== found.genre) log.genre_type = 'Custom';
        log.genre = g;
      }
      if (!log.album) { errEl.textContent = link ? 'Albüm bulunamadı; adını elle yaz.' : 'Link yapıştır ya da albüm adını yaz.'; showManual(); return; }
      const r = await Api.addLog(log);
      closeSheet();
      toast(inPlan ? 'Plana eklendi.' : 'Bonus eklendi.');
      state.archive = null;
      (r.warnings || []).forEach(w => toast(w, true));
      await loadWeek(true);
    });
  });
}

/** Kullanıcının kendi platformundaki link; yoksa o platformda arama linki. */
function platformLink(log) {
  const spotifyUser = /spotify/i.test(state.meta.me.platform || '');
  const q = encodeURIComponent([log.album, log.artist].filter(Boolean).join(' '));
  if (spotifyUser) {
    const url = log.spotify_url || (/spotify/i.test(log.link) ? log.link : '');
    return { url: url || (q ? 'https://open.spotify.com/search/' + q : ''), label: url ? "spotify'da aç" : "spotify'da ara" };
  }
  const url = log.apple_url || (/apple\.com/i.test(log.link) ? log.link : '');
  return { url: url || (q ? 'https://music.apple.com/search?term=' + q : ''), label: url ? "apple music'te aç" : "apple music'te ara" };
}

// ---------- albüm detayı ----------
/** Favori parça için parça listesini linkten getirir; gelirse yazı kutusu açılır listeye dönüşür. */
async function loadTracks(log, body) {
  const link = log.apple_url || log.spotify_url || log.link;
  if (!link) return;
  const hint = $('#favHint', body);
  hint.textContent = 'parça listesi yükleniyor…';
  try {
    const r = await Api.enrich(link);
    if (!body.isConnected || !r.tracks || !r.tracks.length) { hint.textContent = ''; return; }
    const cur = $('#fFav', body).value;
    const opts = [''].concat(r.tracks);
    if (cur && opts.indexOf(cur) < 0) opts.push(cur);
    $('#favWrap', body).innerHTML = `<select id="fFav">${opts.map(t => `<option value="${esc(t)}" ${t === cur ? 'selected' : ''}>${t ? esc(t) : '– seç –'}</option>`).join('')}</select>`;
    hint.textContent = '';
  } catch { hint.textContent = ''; }
}

const albumKey = l => (String(l.album || '').trim() + '|' + String(l.artist || '').trim()).toLowerCase();

/** Tüm kayıtlar (Arşiv ve albüm geçmişi için); oturum boyunca saklanır, değişiklikte sıfırlanır. */
async function ensureArchive(force = false) {
  if (state.archive && !force) return state.archive;
  const r = await Api.getArchive();
  state.archive = r.logs;
  pref.set('archiveLogs', r.logs);
  return state.archive;
}

/** Albüm detayı. ctx: { peers: aynı haftanın kayıtları, phase: haftanın aşaması (bilinmiyorsa null), refresh } */
function showLog(log, ctx) {
  if (!log) return;
  const me = state.meta.me.name;
  const mineLog = same(log.user, me);
  const friends = (ctx.peers || []).filter(l => l.log_id !== log.log_id && normWeekLabel(l.week) === normWeekLabel(log.week) && albumKey(l) === albumKey(log) && albumKey(l) !== '|');
  const link = platformLink(log);

  const head = `
    <div class="sheet-head">
      ${coverHtml(log)}
      <div style="min-width:0">
        <div class="t1">${esc(log.album || '–')}</div>
        <div class="y">${esc(log.artist || '–')}</div>
        ${metaLine(log) ? `<div class="m s">${metaLine(log)}</div>` : ''}
        <div class="m xs">${esc(log.week)} · ${log.in_plan === 'Yes' ? 'plan' : 'bonus'}${mineLog ? '' : ' · ' + esc(log.user)}</div>
        ${link.url ? `<a class="g xs" href="${esc(link.url)}" target="_blank" rel="noopener">&gt; ${link.label}</a>` : ''}
      </div>
    </div>
    ${friends.length ? `<div class="m s" style="margin-top:10px">${friends.map(f => `${esc(f.user)}: ${STATUS_TR[f.status] || esc(f.status)}`).join(' · ')}</div>` : ''}
    <div class="m s" id="history" style="margin-top:6px"></div>`;
  const dates = `<p class="m xs" style="margin-top:12px">kayıt: ${esc(log.created_at || '–')}${log.listened_date ? ' · dinleme: ' + esc(String(log.listened_date).slice(0, 10)) : ''}${log.updated_at && log.updated_at !== log.created_at ? ' · son değişiklik: ' + esc(log.updated_at) : ''}</p>`;

  if (!mineLog) {
    const body = openSheet(`${head}
      <h2>durum</h2><div>${STATUS_TR[log.status] || esc(log.status)}${ratingNum(log.rating) ? ' · ' + starsHtml(log.rating) : ''}</div>
      ${log.fav_track ? `<h2>favori parça</h2><div>${esc(log.fav_track)}</div>` : ''}
      ${log.notes ? `<h2>not</h2><div>${esc(log.notes)}</div>` : ''}
      ${dates}`);
    fillHistory(log, body);
    return;
  }

  const draft = { status: log.status, rating: ratingNum(log.rating) || '' };
  const canRemove = log.in_plan !== 'Yes' || ctx.phase === 'plan';
  const statuses = (log.in_plan === 'Yes' ? ['Planned'] : []).concat(['Listening', 'Done', 'Skipped']);

  const body = openSheet(`${head}
    ${log.status !== 'Done' ? `<button class="btn" id="doneBtn">▶ BİTİRDİM</button>` : ''}
    <h2>durum</h2>
    <div class="status-row">${statuses.map(s => `<button type="button" class="pill ${s === draft.status ? 'on' : ''}" data-status="${s}">${STATUS_TR[s]}</button>`).join('')}</div>
    <h2>puan <span class="m xs">(isteğe bağlı)</span></h2>
    ${starPickerHtml()}
    <label class="field"><span>favori parça</span><span id="favWrap" style="display:block;margin:0;color:inherit;font-size:inherit"><input id="fFav" value="${esc(log.fav_track)}" autocomplete="off"></span></label>
    <div class="m xs" id="favHint"></div>
    <label class="field"><span>not</span><textarea id="fNotes">${esc(log.notes)}</textarea></label>
    <label class="field"><span>dinleme tarihi</span><input id="fDate" type="date" value="${esc(String(log.listened_date || '').slice(0, 10))}"></label>
    <button class="btn" id="saveBtn">&gt; KAYDET</button>
    ${canRemove ? `<button class="btn danger" id="removeBtn">&gt; ${log.in_plan === 'Yes' ? 'PLANDAN ÇIKAR' : 'KAYDI SİL'}</button>` : ''}
    ${dates}`);

  $$('[data-status]', body).forEach(b => b.addEventListener('click', () => {
    draft.status = b.dataset.status;
    $$('[data-status]', body).forEach(x => x.classList.toggle('on', x === b));
  }));
  bindStarPicker(body, draft.rating, v => { draft.rating = v; });

  loadTracks(log, body);
  fillHistory(log, body);

  const after = async msg => {
    closeSheet();
    toast(msg);
    state.archive = null;
    await ctx.refresh();
  };
  const save = async (btn, extra) => {
    const changes = {};
    const next = Object.assign({
      status: draft.status,
      rating: draft.rating,
      fav_track: String($('#fFav', body).value).trim(),
      notes: $('#fNotes', body).value.trim(),
      listened_date: $('#fDate', body).value,
    }, extra || {});
    const old = Object.assign({}, log, { rating: ratingNum(log.rating) || '' });
    Object.keys(next).forEach(k => { if (String(next[k] ?? '') !== String(old[k] ?? '').slice(0, k === 'listened_date' ? 10 : undefined)) changes[k] = next[k]; });
    if (!Object.keys(changes).length) { closeSheet(); return; }
    await busy(btn, async () => {
      const r = await Api.updateLog(log.log_id, changes);
      (r.warnings || []).forEach(w => toast(w, true));
      await after(changes.status === 'Done' ? 'Bitti! ' + (log.album || '') : 'Kaydedildi.');
    });
  };
  const doneBtn = $('#doneBtn', body);
  if (doneBtn) doneBtn.addEventListener('click', () => save(doneBtn, { status: 'Done' }));
  $('#saveBtn', body).addEventListener('click', () => save($('#saveBtn', body)));
  const removeBtn = $('#removeBtn', body);
  if (removeBtn) removeBtn.addEventListener('click', async () => {
    if (!confirm(`"${log.album || log.link}" ${log.in_plan === 'Yes' ? 'planından çıkarılsın mı?' : 'silinsin mi?'}`)) return;
    await busy(removeBtn, async () => {
      await Api.removeLog(log.log_id);
      await after('Çıkarıldı.');
    });
  });
}

/** Aynı kişinin aynı albümle başka haftalardaki kayıtları: "49/26 bıraktı · 51/26 done" */
async function fillHistory(log, body) {
  try {
    const all = await ensureArchive();
    if (!body.isConnected) return;
    const mine = all.filter(l => same(l.user, log.user) && albumKey(l) === albumKey(log) && albumKey(l) !== '|')
      .sort((a, b) => weekStart(normWeekLabel(a.week)) - weekStart(normWeekLabel(b.week)));
    if (mine.length < 2) return;
    $('#history', body).innerHTML = 'geçmiş: ' + mine.map(l => {
      const t = `${esc(l.week)} ${STATUS_TR[l.status] || esc(l.status)}`;
      return l.log_id === log.log_id ? `<b class="y" style="font-weight:400">${t}</b>` : t;
    }).join(' · ');
  } catch { /* geçmiş gösterilemezse sorun değil */ }
}

/** "1/27" → "01/27" */
function normWeekLabel(w) {
  const m = /^(\d{1,2})\/(\d{2})$/.exec(String(w || '').trim());
  return m ? m[1].padStart(2, '0') + '/' + m[2] : String(w || '');
}

// ---------- sonuçlar ----------
async function loadResults(week) {
  const cacheKey = 'results.' + (week || 'last');
  const cached = pref.get(cacheKey, null);
  if (cached) { state.results = cached; renderResults(); }
  else $('#view').innerHTML = '<p class="loading">yükleniyor</p>';
  try {
    const r = await Api.getResults(week);
    if (state.tab !== 'results') return;
    state.results = r;
    pref.set(cacheKey, r);
    renderResults();
  } catch (err) {
    if (err.data.auth === false) return showLogin();
    if (err.data.weeks) { state.results = { week: null, weeks: err.data.weeks }; renderResults(err.message); }
    else toast(err.message, true);
  }
}

function renderResults(note) {
  const r = state.results;
  const clock = state.meta.clock;
  if (!r.week) {
    const next = clock.prevPhase === 'closed' ? clock.deadlines.publish : clock.prevDeadlines.publish;
    $('#view').innerHTML = `
      <h2>sonuçlar</h2>
      <div class="empty">${note ? esc(note) : 'Henüz yayınlanmış karne yok.'}<br><span class="s">Sıradaki karne: ${esc(fmtMoment(next))}</span></div>`;
    return;
  }
  const weeks = r.weeks || [];
  const i = weeks.indexOf(r.week);
  const older = weeks[i + 1], newer = i > 0 ? weeks[i - 1] : null;
  const s = r.summary || {};
  const rows = (r.results || []).slice().sort((a, b) =>
    (Number(b.pct === '' ? -1 : b.pct) - Number(a.pct === '' ? -1 : a.pct)) || (b.total_done - a.total_done) || String(a.user).localeCompare(String(b.user), 'tr'));
  const pct = v => v === '' || v === null || v === undefined ? '–' : Math.round(Number(v) * 100);

  $('#view').innerHTML = `
    <div class="weeks">
      <button class="pill" id="olderBtn" ${older ? '' : 'disabled'} style="flex:0 0 44px">‹</button>
      <div class="pill static on" style="flex:1"><span class="y">${esc(r.week)}</span> <span class="xs">· ${esc(weekRange(r.week))}</span></div>
      <button class="pill" id="newerBtn" ${newer ? '' : 'disabled'} style="flex:0 0 44px">›</button>
    </div>
    <div class="m xs center" style="margin-top:4px">[YAYINLANDI] ${esc(fmtMoment(s.published_at))}</div>

    ${s.album_of_week ? `
      <div class="alert" style="display:flex;gap:12px;align-items:center;margin-top:12px">
        <div class="cover" style="width:84px;flex:none;border:2px solid var(--green)">${s.artwork_url ? `<img src="${esc(s.artwork_url)}" alt="">` : '◉'}</div>
        <div style="min-width:0">
          <div class="g" style="font-weight:700">HAFTANIN ALBÜMÜ</div>
          <div style="color:var(--text)">${esc(s.album_of_week)}</div>
          <div class="y">${esc(s.artist)}</div>
          <div class="m xs">${esc(s.finishers)} kişi bitirdi${Number(s.tie_count) > 1 ? ` · ${esc(s.tie_count)} albüm eşitti, kurayla seçildi` : ''}</div>
        </div>
      </div>` : `<div class="empty">Bu hafta bitirilen albüm yok.</div>`}

    ${award('en çok bitiren', s.most_done)}
    ${award('hedefi en iyi tutturan', s.best_hit)}
    ${award('kaçıranlar', [s.missed, s.no_goal ? 'hedef girmeyen: ' + s.no_goal : ''].filter(Boolean).join('<br>'), true)}

    <h2>karne</h2>
    <table class="report">
      <tr><th>kişi</th><th>hedef</th><th>plan</th><th>bonus</th><th>%</th></tr>
      ${rows.map(x => `<tr class="${same(x.user, state.meta.me.name) ? 'me' : ''}">
        <td>${esc(x.user)}</td><td>${x.target ? esc(x.target) : '<span class="m">–</span>'}</td>
        <td>${esc(x.done_in_plan)}</td><td>${esc(x.bonus)}</td>
        <td class="${x.hit === 'Yes' ? 'g' : ''}">${pct(x.pct)}</td></tr>`).join('')}
    </table>

    <button class="btn" id="shareBtn">&gt; WHATSAPP'TA PAYLAŞ</button>`;

  if (older) $('#olderBtn').addEventListener('click', () => loadResults(older));
  if (newer) $('#newerBtn').addEventListener('click', () => loadResults(newer));
  $('#shareBtn').addEventListener('click', shareResults);
}

function award(title, value, isHtml = false) {
  return `<div class="card" style="padding:8px 10px;margin-top:8px">
    <div class="y s">&gt; ${title}</div>
    <div>${value ? (isHtml ? value.split('<br>').map(esc).join('<br>') : esc(value)) : '<span class="m">–</span>'}</div></div>`;
}

async function shareResults() {
  const r = state.results, s = r.summary || {};
  const url = location.origin + location.pathname.replace(/index\.html$/, '');
  const lines = [
    `📢 AlbumLog · ${r.week} karnesi`,
    s.album_of_week ? `💿 Haftanın albümü: ${s.album_of_week} · ${s.artist} (${s.finishers} kişi)` : '',
    s.most_done ? `🏆 En çok bitiren: ${s.most_done}` : '',
    s.best_hit ? `🎯 Hedefi en iyi tutturan: ${s.best_hit}` : '',
    s.missed ? `😅 Kaçıranlar: ${s.missed}` : '',
    s.no_goal ? `${s.missed ? '   ' : '😅 '}Hedef girmeyen: ${s.no_goal}` : '',
    url,
  ].filter(Boolean);
  const text = lines.join('\n');
  if (navigator.share) {
    try { await navigator.share({ text }); } catch (e) { if (e.name !== 'AbortError') toast('Paylaşılamadı.', true); }
  } else {
    window.open('https://wa.me/?text=' + encodeURIComponent(text), '_blank', 'noopener');
  }
}

// ---------- puan (Letterboxd gibi: 5 yıldız, buçuklu) ----------
// Sheet'te sayı durur (0.5–5). Eski sürümden kalan ifade ("dinlenir") Ratings'teki puanına çevrilir.
function ratingNum(r) {
  if (r === '' || r == null) return 0;
  const n = Number(String(r).replace(',', '.'));
  if (!isNaN(n)) return n >= 0.5 && n <= 5 ? Math.round(n * 2) / 2 : 0;
  const hit = ((state.meta && state.meta.ratings) || []).find(x => x.label === r);
  return hit ? Number(hit.score) || 0 : 0;
}
const starsText = n => n ? '★'.repeat(Math.floor(n)) + (n % 1 ? '½' : '') : '';
const ratingLabel = n => String(n).replace('.', ',');
function starsHtml(r) {
  const n = ratingNum(r);
  return n ? `<span class="stars" title="${ratingLabel(n)} / 5" aria-label="${ratingLabel(n)} yıldız">${starsText(n)}</span>` : '';
}

function starPickerHtml() {
  return `<div class="star-pick" role="slider" tabindex="0" aria-label="puan" aria-valuemin="0" aria-valuemax="5">${'<span class="star">★<span class="fill">★</span></span>'.repeat(5)}</div>
    <div class="star-info"><span id="starVal"></span><button type="button" class="link-btn" id="starClear">puanı sil</button></div>
    <p class="m xs" style="margin-top:2px">yıldızın sol yarısı buçuk, sağ yarısı tam · kaydırarak da seçilir</p>`;
}

/** Yıldız seçiciyi bağlar: dokun/kaydır, aynı puana tekrar dokununca siler, ok tuşlarıyla ±½. */
function bindStarPicker(root, initial, onChange) {
  const el = $('.star-pick', root);
  let value = Number(initial) || 0;
  const draw = () => {
    $$('.fill', el).forEach((f, i) => { f.style.width = Math.max(0, Math.min(1, value - i)) * 100 + '%'; });
    el.setAttribute('aria-valuenow', value);
    el.setAttribute('aria-valuetext', value ? ratingLabel(value) + ' yıldız' : 'puansız');
    $('#starVal', root).textContent = value ? `${ratingLabel(value)} / 5` : 'puansız';
    $('#starVal', root).className = value ? 'g' : 'm';
    $('#starClear', root).style.visibility = value ? 'visible' : 'hidden';
  };
  const set = v => { value = v; draw(); onChange(value || ''); };
  const at = e => {
    const r = el.getBoundingClientRect();
    const x = Math.max(0, Math.min(r.width - 0.01, e.clientX - r.left));
    return Math.max(0.5, Math.ceil(x / (r.width / 5) * 2) / 2);
  };
  let start = null;
  el.addEventListener('pointerdown', e => { start = value; el.setPointerCapture(e.pointerId); set(at(e)); e.preventDefault(); });
  el.addEventListener('pointermove', e => { if (start !== null) set(at(e)); });
  el.addEventListener('pointerup', () => { if (start !== null && value === start) set(0); start = null; });   // aynı puana dokunmak siler
  el.addEventListener('pointercancel', () => { if (start !== null) set(start); start = null; });
  el.addEventListener('keydown', e => {
    const step = { ArrowRight: 0.5, ArrowUp: 0.5, ArrowLeft: -0.5, ArrowDown: -0.5 }[e.key];
    if (step) { set(Math.max(0, Math.min(5, value + step))); e.preventDefault(); }
    else if (e.key === 'Backspace' || e.key === 'Delete') { set(0); e.preventDefault(); }
  });
  $('#starClear', root).addEventListener('click', () => set(0));
  draw();
}

// ---------- arşiv ----------
const SORTS = [
  ['listened', 'dinleme tarihi'], ['created', 'kayıt tarihi'], ['week', 'hafta'], ['rating', 'puan'],
  ['year', 'çıkış yılı'], ['album', 'albüm A-Z'], ['artist', 'sanatçı A-Z'], ['genre', 'tür'],
];
const ARCHIVE_DEFAULT = {
  q: '', sort: 'listened', dir: 'desc', view: 'grid',
  f: { users: [], genres: [], statuses: [], plan: '', minRating: '', weekFrom: '', weekTo: '', dateFrom: '', dateTo: '', yearFrom: '', yearTo: '' },
};
const archivePref = () => {
  const p = pref.get('archive', null) || {};
  return Object.assign({}, ARCHIVE_DEFAULT, p, { f: Object.assign({}, ARCHIVE_DEFAULT.f, p.f || {}) });
};

async function loadArchive(force = false) {
  if (!state.archive) state.archive = force ? null : pref.get('archiveLogs', null);
  if (state.archive) renderArchive();
  else $('#view').innerHTML = '<p class="loading">yükleniyor</p>';
  try {
    await ensureArchive(true);
    if (state.tab === 'archive') renderArchive();
  } catch (err) {
    if (err.data.auth === false) return showLogin();
    toast(err.message, true);
  }
}

// Arşiv puan filtresi: 'none' = puansız, '4' = en az 4 yıldız
const RATING_FILTERS = [['5', '★5'], ['4', '★4+'], ['3', '★3+'], ['2', '★2+'], ['1', '★1+'], ['none', 'puansız']];

function filterArchive(logs, p) {
  const f = p.f;
  const q = p.q.trim().toLocaleLowerCase('tr');
  const ws = w => weekStart(normWeekLabel(w));
  return logs.filter(l => {
    if (q && ![l.album, l.artist, l.user].some(v => String(v || '').toLocaleLowerCase('tr').includes(q))) return false;
    if (f.users.length && !f.users.some(u => same(u, l.user))) return false;
    if (f.genres.length && !f.genres.some(g => same(g, l.genre))) return false;
    if (f.statuses.length && !f.statuses.includes(l.status)) return false;
    if (f.plan && l.in_plan !== f.plan) return false;
    if (f.minRating === 'none' && ratingNum(l.rating)) return false;
    if (f.minRating && f.minRating !== 'none' && !(ratingNum(l.rating) >= +f.minRating)) return false;
    if (f.weekFrom && !(ws(l.week) >= ws(f.weekFrom))) return false;
    if (f.weekTo && !(ws(l.week) <= ws(f.weekTo))) return false;
    const d = String(l.listened_date || '').slice(0, 10);
    if (f.dateFrom && !(d && d >= f.dateFrom)) return false;
    if (f.dateTo && !(d && d <= f.dateTo)) return false;
    const y = Number(l.release_year) || 0;
    if (f.yearFrom && !(y && y >= +f.yearFrom)) return false;
    if (f.yearTo && !(y && y <= +f.yearTo)) return false;
    return true;
  });
}

function sortArchive(logs, p) {
  const get = {
    listened: l => String(l.listened_date || '').slice(0, 10),
    created: l => String(l.created_at || ''),
    week: l => weekStart(normWeekLabel(l.week)) || '',
    rating: l => ratingNum(l.rating) || '',
    year: l => Number(l.release_year) || '',
    album: l => String(l.album || '').toLocaleLowerCase('tr'),
    artist: l => String(l.artist || '').toLocaleLowerCase('tr'),
    genre: l => String(l.genre || '').toLocaleLowerCase('tr'),
  }[p.sort] || (l => '');
  const dir = p.dir === 'asc' ? 1 : -1;
  return logs.slice().sort((a, b) => {
    const x = get(a), y = get(b);
    if (x === '' && y !== '') return 1;            // boş değerler hep sonda
    if (y === '' && x !== '') return -1;
    const c = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), 'tr');
    return c * dir || String(b.created_at).localeCompare(String(a.created_at));
  });
}

function activeFilters(p) {
  const f = p.f, out = [];
  f.users.forEach(u => out.push([u, x => { x.f.users = x.f.users.filter(v => v !== u); }]));
  f.genres.forEach(g => out.push([g, x => { x.f.genres = x.f.genres.filter(v => v !== g); }]));
  f.statuses.forEach(st => out.push([STATUS_TR[st], x => { x.f.statuses = x.f.statuses.filter(v => v !== st); }]));
  if (f.plan) out.push([f.plan === 'Yes' ? 'plan içi' : 'bonus', x => { x.f.plan = ''; }]);
  if (f.minRating) out.push([(RATING_FILTERS.find(r => r[0] === f.minRating) || [, f.minRating])[1], x => { x.f.minRating = ''; }]);
  if (f.weekFrom || f.weekTo) out.push([`hafta ${f.weekFrom || '…'}→${f.weekTo || '…'}`, x => { x.f.weekFrom = x.f.weekTo = ''; }]);
  if (f.dateFrom || f.dateTo) out.push([`dinleme ${f.dateFrom || '…'}→${f.dateTo || '…'}`, x => { x.f.dateFrom = x.f.dateTo = ''; }]);
  if (f.yearFrom || f.yearTo) out.push([`yıl ${f.yearFrom || '…'}→${f.yearTo || '…'}`, x => { x.f.yearFrom = x.f.yearTo = ''; }]);
  return out;
}

// "2026-12-07 12:00" → "07.12.26 12:00", "2026-12-07" → "07.12.26"
function shortDate(v) {
  const m = String(v || '').match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}:\d{2}))?/);
  if (!m) return v ? String(v) : '–';
  return `${m[3]}.${m[2]}.${m[1].slice(2)}${m[4] ? ' ' + m[4] : ''}`;
}

function renderArchive() {
  const p = archivePref();
  const sortLabel = (SORTS.find(x => x[0] === p.sort) || SORTS[0])[1];
  $('#view').innerHTML = `
    <input id="aq" type="search" placeholder="ara: albüm, sanatçı, kişi" value="${esc(p.q)}" autocomplete="off">
    <div class="toolbar arch">
      <button class="link-btn" id="filterBtn">filtre ${activeFilters(p).length ? '[' + activeFilters(p).length + ']' : ''}</button>
      <button class="link-btn y" id="sortBtn">${p.dir === 'asc' ? '↑' : '↓'} ${sortLabel}</button>
      <button class="ghost" id="viewBtn" aria-label="Görünümü değiştir">${p.view === 'grid' ? '☰ liste' : '▦ grid'}</button>
    </div>
    <div id="chips">${activeFilters(p).map(([label], i) => `<button class="pill on" data-chip="${i}">${esc(label)} ×</button>`).join('')}</div>
    <div class="m s" id="acount" style="margin-top:6px"></div>
    <div id="alist"></div>`;

  const update = mut => { const x = archivePref(); mut(x); pref.set('archive', x); };
  let t;
  $('#aq').addEventListener('input', e => { clearTimeout(t); t = setTimeout(() => { update(x => { x.q = e.target.value; }); renderArchiveList(); }, 200); });
  $('#filterBtn').addEventListener('click', showFilterSheet);
  $('#sortBtn').addEventListener('click', showFilterSheet);
  $('#viewBtn').addEventListener('click', () => { update(x => { x.view = x.view === 'grid' ? 'list' : 'grid'; }); renderArchive(); });
  $$('[data-chip]').forEach(b => b.addEventListener('click', () => {
    const fn = activeFilters(archivePref())[+b.dataset.chip][1];
    update(fn);
    renderArchive();
  }));
  renderArchiveList();
}

function renderArchiveList() {
  const p = archivePref();
  const all = state.archive || [];
  const list = sortArchive(filterArchive(all, p), p);
  $('#acount').textContent = `${list.length} kayıt${list.length !== all.length ? ` (toplam ${all.length})` : ''}`;
  const status = l => `<span class="${l.status === 'Done' ? 'g' : 'm'}">${l.in_plan === 'Yes' ? '' : 'bonus · '}${STATUS_TR[l.status] || esc(l.status)}</span>`;
  const sub = l => [l.week, l.release_year].filter(Boolean).map(esc).concat(ratingNum(l.rating) ? [starsHtml(l.rating)] : []).join(' · ');
  if (!list.length) {
    $('#alist').innerHTML = `<div class="empty">${all.length ? 'Bu filtrelere uyan kayıt yok.' : 'Henüz hiç kayıt yok.'}</div>`;
    return;
  }
  $('#alist').innerHTML = p.view === 'grid'
    ? `<div class="grid">${list.map(l => `
        <button class="album ${l.status === 'Done' ? 'done' : l.status === 'Skipped' ? 'skipped' : ''}" data-alog="${esc(l.log_id)}">
          ${coverHtml(l)}
          <div class="name">${esc(l.album || l.link)}</div>
          <div class="artist">${esc(l.artist || '–')}</div>
          <div class="meta">${esc(l.user)} · ${sub(l)}</div>
          <div class="state">${status(l)}</div>
        </button>`).join('')}</div>`
    : list.map(l => `
        <div class="line-item" data-alog="${esc(l.log_id)}" role="button" tabindex="0">
          <div class="mini">${l.artwork_url ? `<img src="${esc(l.artwork_url)}" alt="" loading="lazy">` : ''}</div>
          <div class="txt">
            <div>${esc(l.album || l.link)}</div>
            <div class="y s">${esc(l.artist || '–')}</div>
            <div class="m xs">${esc(l.user)} · ${sub(l)}</div>
            <div class="m xs">kayıt ${esc(shortDate(l.created_at))}${l.listened_date ? ' · dinl. ' + esc(shortDate(String(l.listened_date).slice(0, 10))) : ''}</div>
          </div>
          <span class="s">${status(l)}</span>
        </div>`).join('');
  $$('[data-alog]').forEach(el => el.addEventListener('click', () => {
    const log = all.find(l => l.log_id === el.dataset.alog);
    showLog(log, { peers: all, phase: null, refresh: () => loadArchive(true) });
  }));
}

function showFilterSheet() {
  const draft = archivePref();
  const all = state.archive || [];
  const users = Array.from(new Set((state.meta.users || []).map(u => u.name).concat(all.map(l => l.user)))).filter(Boolean);
  const genreCount = {};
  all.forEach(l => { if (l.genre) genreCount[l.genre] = (genreCount[l.genre] || 0) + 1; });
  const genres = Object.keys(genreCount).sort((a, b) => genreCount[b] - genreCount[a] || a.localeCompare(b, 'tr'));
  const weeks = Array.from(new Set(all.map(l => normWeekLabel(l.week)))).sort((a, b) => weekStart(a) - weekStart(b));

  const pill = (group, value, label, on) => `<button type="button" class="pill ${on ? 'on' : ''}" data-g="${group}" data-v="${esc(value)}">${esc(label)}</button>`;
  const weekOpts = sel => `<option value="">…</option>` + weeks.map(w => `<option ${w === sel ? 'selected' : ''}>${w}</option>`).join('');

  const body = openSheet(`
    <div class="toolbar" style="margin-top:0;padding-right:30px"><h2 style="margin:0">sırala</h2><button class="link-btn" id="resetBtn" style="padding:0">sıfırla</button></div>
    <div>${SORTS.map(([k, label]) => pill('sort', k, label + (draft.sort === k ? (draft.dir === 'asc' ? ' ↑' : ' ↓') : ''), draft.sort === k)).join('')}</div>
    <p class="m xs">seçili olana tekrar dokununca yön değişir</p>
    <h2>kişi</h2><div>${users.map(u => pill('users', u, u, draft.f.users.includes(u))).join('')}</div>
    ${genres.length ? `<h2>tür</h2><div>${genres.map(g => pill('genres', g, g, draft.f.genres.includes(g))).join('')}</div>` : ''}
    <h2>durum</h2><div>${['Done', 'Listening', 'Planned', 'Skipped'].map(st => pill('statuses', st, STATUS_TR[st], draft.f.statuses.includes(st))).join('')}</div>
    <h2>plan</h2><div>${pill('plan', 'Yes', 'plan içi', draft.f.plan === 'Yes')}${pill('plan', 'No', 'bonus', draft.f.plan === 'No')}</div>
    <h2>puan</h2><div>${RATING_FILTERS.map(([v, label]) => pill('rating', v, label, draft.f.minRating === v)).join('')}</div>
    <h2>aralık</h2>
    <div class="row"><label class="field"><span>hafta: başlangıç</span><select id="wf">${weekOpts(draft.f.weekFrom)}</select></label>
      <label class="field"><span>bitiş</span><select id="wt">${weekOpts(draft.f.weekTo)}</select></label></div>
    <div class="row"><label class="field"><span>dinleme: başlangıç</span><input type="date" id="df" value="${esc(draft.f.dateFrom)}"></label>
      <label class="field"><span>bitiş</span><input type="date" id="dt" value="${esc(draft.f.dateTo)}"></label></div>
    <div class="row"><label class="field"><span>çıkış yılı: en erken</span><input type="number" inputmode="numeric" id="yf" placeholder="1990" value="${esc(draft.f.yearFrom)}"></label>
      <label class="field"><span>en geç</span><input type="number" inputmode="numeric" id="yt" placeholder="2026" value="${esc(draft.f.yearTo)}"></label></div>
    <button class="btn" id="applyBtn"></button>`);

  const read = () => {
    draft.f.weekFrom = $('#wf', body).value; draft.f.weekTo = $('#wt', body).value;
    draft.f.dateFrom = $('#df', body).value; draft.f.dateTo = $('#dt', body).value;
    draft.f.yearFrom = $('#yf', body).value.trim(); draft.f.yearTo = $('#yt', body).value.trim();
  };
  const count = () => { read(); $('#applyBtn', body).textContent = `> ${filterArchive(all, draft).length} KAYDI GÖSTER`; };
  $$('[data-g]', body).forEach(b => b.addEventListener('click', () => {
    const g = b.dataset.g, v = b.dataset.v;
    if (g === 'sort') {
      if (draft.sort === v) draft.dir = draft.dir === 'asc' ? 'desc' : 'asc';
      else { draft.sort = v; draft.dir = ['album', 'artist', 'genre'].includes(v) ? 'asc' : 'desc'; }
      $$('[data-g=sort]', body).forEach(x => {
        const k = x.dataset.v, label = (SORTS.find(s => s[0] === k) || [])[1];
        x.classList.toggle('on', k === draft.sort);
        x.textContent = label + (k === draft.sort ? (draft.dir === 'asc' ? ' ↑' : ' ↓') : '');
      });
    } else if (g === 'rating') {
      draft.f.minRating = draft.f.minRating === v ? '' : v;
      $$('[data-g=rating]', body).forEach(x => x.classList.toggle('on', x.dataset.v === draft.f.minRating));
    } else if (g === 'plan') {
      draft.f.plan = draft.f.plan === v ? '' : v;
      $$('[data-g=plan]', body).forEach(x => x.classList.toggle('on', x.dataset.v === draft.f.plan));
    } else {
      const arr = draft.f[g];
      const i = arr.indexOf(v);
      if (i >= 0) arr.splice(i, 1); else arr.push(v);
      b.classList.toggle('on', i < 0);
    }
    count();
  }));
  $$('select, input', body).forEach(el => el.addEventListener('change', count));
  $('#resetBtn', body).addEventListener('click', () => {
    pref.set('archive', Object.assign({}, ARCHIVE_DEFAULT, { q: draft.q, view: draft.view }));
    closeSheet();
    renderArchive();
  });
  $('#applyBtn', body).addEventListener('click', () => {
    read();
    pref.set('archive', draft);
    closeSheet();
    renderArchive();
  });
  count();
}

boot();
