/**
 * AlbumLog arka ucu. Google Sheet'te Uzantılar > Apps Script'e yapıştır.
 *
 * 1. Bu dosyanın tamamını Code.gs'e yapıştır, kaydet.
 * 2. Üstteki fonksiyon listesinden "setupTriggers" seç, Çalıştır (izinleri onayla).
 * 3. Dağıt (Deploy) > Yeni dağıtım > Web uygulaması
 *      Şu kullanıcı olarak çalıştır: Ben
 *      Erişimi olanlar:              Herkes
 * 4. /exec ile biten linki kopyala. Tarayıcıda açınca "ok": true görmelisin.
 *
 * Kodu sonradan değiştirince: Dağıt > Dağıtımları yönet > ✏ > Sürüm: Yeni sürüm
 * (link aynı kalır).
 *
 * Giriş: herkes listeden adını seçer, ilk girişte kendi şifresini belirler.
 * Şifreler Users.password_hash sütununda karıştırılmış (hash) olarak durur.
 * Şifresini unutan olursa o hücreyi boşalt, kişi yeniden şifre belirler.
 */

const DAY = 24 * 60 * 60 * 1000;
const STATUSES = ['Planned', 'Listening', 'Done', 'Skipped'];
const EDITABLE = ['album', 'artist', 'genre', 'rating', 'fav_track', 'notes', 'link', 'apple_url',
  'spotify_url', 'artwork_url', 'release_year', 'track_count', 'listened_date'];
const TEXT_COLS = ['week', 'joined_week'];     // "50/26" tarih sanılmasın diye düz metin
const HIDDEN_COLS = ['password_hash'];          // ön yüze asla gönderilmez
const MIN_PASSWORD = 4;

// ---------- giriş noktaları ----------

function doGet() {
  try {
    const c = clock_(settings_());
    return json_({ ok: true, app: 'AlbumLog', week: c.week, phase: c.phase, now: c.now });
  } catch (err) {
    return json_({ ok: false, error: errText_(err) });
  }
}

function doPost(e) {
  try {
    const body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    const action = body.action;

    // Giriş gerektirmeyenler
    if (action === 'users') return json_(listUsers_());
    if (action === 'login') return json_(login_(body));
    if (action === 'setPassword') return json_(setPassword_(body));

    const me = auth_(body);
    if (!me) return json_({ ok: false, auth: false, error: 'Oturum geçersiz, tekrar giriş yap.' });

    switch (action) {
      case 'meta':       return json_(meta_(me));
      case 'getWeek':    return json_(getWeek_(body));
      case 'addLog':     return json_(addLog_(body, me));
      case 'updateLog':  return json_(updateLog_(body, me));
      case 'removeLog':  return json_(removeLog_(body, me));
      case 'getResults': return json_(getResults_(body));
      case 'getArchive': return json_(getArchive_(body));
      case 'enrich':     return json_(enrich_(body));
      default:           return json_({ ok: false, error: 'Bilinmeyen istek: ' + action });
    }
  } catch (err) {
    return json_({ ok: false, error: errText_(err) });
  }
}

// ---------- kullanıcı ve şifre ----------

function listUsers_() {
  const t = table_('Users');
  const users = activeUsers_(t).map(function (u) {
    return { name: u.name, platform: u.platform, hasPassword: !!u.hash };
  });
  return { ok: true, users: users };
}

function login_(body) {
  const u = findUser_(table_('Users'), body.user);
  if (!u || !u.active) return { ok: false, error: 'Bu isim listede yok.' };
  if (!u.hash) return { ok: false, needsPassword: true, error: 'Henüz şifre belirlenmemiş.' };
  if (!checkPassword_(String(body.password || ''), u.hash)) {
    Utilities.sleep(800);   // tahmin denemelerini yavaşlatır
    return { ok: false, error: 'Şifre yanlış.' };
  }
  return { ok: true, user: u.name, platform: u.platform, token: token_(u.name, u.hash) };
}

/** İlk girişte şifre belirler; şifre varsa eskisini ister. */
function setPassword_(body) {
  const password = String(body.password || '');
  if (password.length < MIN_PASSWORD) return { ok: false, error: 'Şifre en az ' + MIN_PASSWORD + ' karakter olmalı.' };
  return withLock_(function () {
    const t = table_('Users');
    need_(t, ['name', 'password_hash']);
    const u = findUser_(t, body.user);
    if (!u || !u.active) return { ok: false, error: 'Bu isim listede yok.' };
    if (u.hash && !checkPassword_(String(body.oldPassword || ''), u.hash)) {
      Utilities.sleep(800);
      return { ok: false, error: 'Eski şifre yanlış.' };
    }
    const hash = hashPassword_(password, Utilities.getUuid().slice(0, 8));
    writeCells_(t, u.rowNum, { password_hash: hash });
    return { ok: true, user: u.name, platform: u.platform, token: token_(u.name, hash) };
  });
}

/** İstekteki user + token doğruysa kullanıcıyı döner. Şifre değişince eski token'lar geçersiz olur. */
function auth_(body) {
  const token = String(body.token || '');
  if (!token) return null;
  const u = findUser_(table_('Users'), body.user);
  if (!u || !u.active || !u.hash) return null;
  return token_(u.name, u.hash) === token ? u : null;
}

function hashPassword_(password, salt) {
  const bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, salt + ':' + password,
    Utilities.Charset.UTF_8);
  return salt + '$' + hex_(bytes);
}

function checkPassword_(password, stored) {
  const salt = String(stored).split('$')[0];
  return hashPassword_(password, salt) === String(stored);
}

function token_(name, hash) {
  return hex_(Utilities.computeHmacSha256Signature(name + '|' + hash, tokenKey_()));
}

/** Token imzalama anahtarı; ilk kullanımda kendiliğinden oluşur, Script Properties'te durur. */
function tokenKey_() {
  const props = PropertiesService.getScriptProperties();
  let key = props.getProperty('TOKEN_KEY');
  if (!key) {
    key = Utilities.getUuid() + Utilities.getUuid();
    props.setProperty('TOKEN_KEY', key);
  }
  return key;
}

function activeUsers_(t) {
  const out = [];
  t.rows.forEach(function (r, i) {
    const raw = String(get_(t, r, 'name'));
    const name = raw.trim();
    if (!name) return;
    // Elle girilen adın başında/sonunda boşluk varsa düzelt; yoksa Logs'taki açılır liste adı reddeder.
    if (raw !== name) {
      t.sheet.getRange(i + 2, t.col.name + 1).setValue(name);
      r[t.col.name] = name;
    }
    out.push({
      rowNum: i + 2,
      name: name,
      platform: String(get_(t, r, 'platform')),
      active: String(get_(t, r, 'active')).trim().toLowerCase() !== 'no',
      hash: String(get_(t, r, 'password_hash'))
    });
  });
  return out.filter(function (u) { return u.active; });
}

function findUser_(t, name) {
  const n = String(name || '').trim();
  if (!n) return null;
  return activeUsers_(t).filter(function (u) { return sameText_(u.name, n); })[0] || null;
}

// ---------- okuma uç noktaları ----------

function meta_(me) {
  const s = settings_();
  const genres = table_('Genres');
  const ratings = table_('Ratings');
  return {
    ok: true,
    me: { name: me.name, platform: me.platform },
    users: listUsers_().users,
    genres: genres.rows.filter(function (r) { return get_(genres, r, 'genre') !== ''; })
      .map(function (r) { return { genre: String(get_(genres, r, 'genre')), type: String(get_(genres, r, 'type')) }; }),
    ratings: ratings.rows.filter(function (r) { return get_(ratings, r, 'rating_label') !== ''; })
      .map(function (r) { return { label: String(get_(ratings, r, 'rating_label')), score: Number(get_(ratings, r, 'score')) }; })
      .sort(function (a, b) { return a.score - b.score; }),
    settings: s,
    clock: clock_(s)
  };
}

/** Bir haftanın tüm kayıtları, hedefleri ve herkesin ilerlemesi. */
function getWeek_(body) {
  const s = settings_();
  const c = clock_(s);
  const week = body.week ? normWeek_(body.week) : c.week;
  if (!week) return { ok: false, error: 'Hafta biçimi WW/YY olmalı (ör. 50/26).' };

  const logs = table_('Logs');
  const goals = table_('Goals');
  const weekLogs = logs.rows.filter(function (r) { return normWeek_(get_(logs, r, 'week')) === week; });
  const weekGoals = goals.rows.filter(function (r) { return normWeek_(get_(goals, r, 'week')) === week; });

  const progress = activeUsers_(table_('Users')).map(function (u) {
    const mine = weekLogs.filter(function (r) { return sameText_(get_(logs, r, 'user'), u.name); });
    const planned = mine.filter(function (r) { return isYes_(get_(logs, r, 'in_plan')); });
    const goal = weekGoals.filter(function (r) { return sameText_(get_(goals, r, 'user'), u.name); })[0];
    const locked = goal && get_(goals, goal, 'status') === 'Locked';
    return {
      user: u.name,
      planned: planned.length,
      done: planned.filter(function (r) { return get_(logs, r, 'status') === 'Done'; }).length,
      bonus: mine.filter(function (r) { return !isYes_(get_(logs, r, 'in_plan')) && get_(logs, r, 'status') === 'Done'; }).length,
      target: locked ? Number(get_(goals, goal, 'target')) || 0 : planned.length,
      locked: !!locked
    };
  });

  return {
    ok: true,
    week: week,
    phase: state_(week, s, nowWall_(s)),
    deadlines: deadlines_(week, s),
    maxAlbums: Number(s.max_albums) || 30,
    logs: weekLogs.map(function (r) { return asObj_(logs, r); }),
    goals: weekGoals.map(function (r) { return asObj_(goals, r); }),
    progress: progress
  };
}

/** Yayınlanmış karne. Hafta verilmezse en son yayınlanan. */
function getResults_(body) {
  const weeks = table_('Weeks');
  const published = weeks.rows
    .filter(function (r) { return normWeek_(get_(weeks, r, 'week')); })
    .sort(function (a, b) { return weekStart_(normWeek_(get_(weeks, b, 'week'))) - weekStart_(normWeek_(get_(weeks, a, 'week'))); });
  const list = published.map(function (r) { return normWeek_(get_(weeks, r, 'week')); });
  const week = body.week ? normWeek_(body.week) : list[0];
  if (!week) return { ok: true, week: null, weeks: list };

  const summary = published.filter(function (r) { return normWeek_(get_(weeks, r, 'week')) === week; })[0];
  if (!summary) return { ok: false, weeks: list, error: week + ' haftasının karnesi henüz yayınlanmadı.' };
  const results = table_('Results');
  const sum = asObj_(weeks, summary);
  // Haftanın albümünün kapağı ve linkleri: o haftanın kayıtlarından
  if (sum.album_of_week) {
    const logs = table_('Logs');
    const hit = logs.rows.filter(function (r) {
      return normWeek_(get_(logs, r, 'week')) === week && sameText_(get_(logs, r, 'album'), sum.album_of_week) &&
        sameText_(get_(logs, r, 'artist'), sum.artist);
    }).sort(function (a, b) { return (get_(logs, b, 'artwork_url') ? 1 : 0) - (get_(logs, a, 'artwork_url') ? 1 : 0); })[0];
    if (hit) {
      sum.artwork_url = get_(logs, hit, 'artwork_url');
      sum.apple_url = get_(logs, hit, 'apple_url');
      sum.spotify_url = get_(logs, hit, 'spotify_url');
      sum.link = get_(logs, hit, 'link');
    }
  }
  return {
    ok: true,
    week: week,
    weeks: list,
    summary: sum,
    results: results.rows
      .filter(function (r) { return normWeek_(get_(results, r, 'week')) === week; })
      .map(function (r) { return asObj_(results, r); })
  };
}

/** Herkesin tüm kayıtları; isteğe bağlı filtre: { filter: { user, week, genre } }. */
function getArchive_(body) {
  const logs = table_('Logs');
  const f = body.filter || {};
  const fUser = String(f.user || '').trim();
  const fWeek = f.week ? normWeek_(f.week) : '';
  const fGenre = String(f.genre || '').trim();
  const rows = logs.rows.filter(function (r) {
    if (!get_(logs, r, 'log_id')) return false;
    if (fUser && !sameText_(get_(logs, r, 'user'), fUser)) return false;
    if (fWeek && normWeek_(get_(logs, r, 'week')) !== fWeek) return false;
    if (fGenre && !sameText_(get_(logs, r, 'genre'), fGenre)) return false;
    return true;
  }).map(function (r) { return asObj_(logs, r); });
  rows.sort(function (a, b) {
    return (weekStart_(normWeek_(b.week)) || 0) - (weekStart_(normWeek_(a.week)) || 0) ||
      String(b.created_at).localeCompare(String(a.created_at));
  });
  return { ok: true, logs: rows };
}

// ---------- yazma uç noktaları ----------

/**
 * Albüm ekler. in_plan "Yes" = haftanın planına (yalnızca kilitten önce), "No" = bonus.
 * Zorunlu: link ya da album. Hafta verilmezse dinleme tarihinin haftası, o da yoksa bu hafta.
 */
function addLog_(body, me) {
  const s = settings_();
  const now = nowWall_(s);
  const current = weekOf_(now);
  const inPlan = isYes_(body.in_plan);
  const warnings = [];

  const listened = body.listened_date ? cleanDate_(body.listened_date) : '';
  if (body.listened_date && !listened) return { ok: false, error: 'Tarih biçimi yyyy-aa-gg olmalı.' };
  if (listened && dateWall_(listened) > now) return { ok: false, error: 'Gelecekteki bir tarih girilemez.' };

  const week = body.week ? normWeek_(body.week) : (listened ? weekOf_(dateWall_(listened)) : current);
  if (!week) return { ok: false, error: 'Hafta biçimi WW/YY olmalı (ör. 50/26).' };
  const check = checkWeek_(week, inPlan, s, now);
  if (check) return { ok: false, error: check };
  if (listened && weekOf_(dateWall_(listened)) !== week) {
    warnings.push('Dinleme tarihi ' + weekOf_(dateWall_(listened)) + ' haftasına düşüyor; albüm ' + week + ' haftasına kaydedildi.');
  }

  const fields = pick_(body, EDITABLE);
  if (!fields.link && !fields.album) return { ok: false, error: 'Link ya da albüm adı gerekli.' };
  const status = body.status ? String(body.status) : (inPlan ? 'Planned' : 'Done');
  if (STATUSES.indexOf(status) < 0) return { ok: false, error: 'Geçersiz durum: ' + status };
  const rating = normRating_(fields.rating);
  if (rating.error) return { ok: false, error: rating.error };
  if (fields.rating !== undefined) fields.rating = rating.value;
  fields.listened_date = listened || (status === 'Done' && week === current ? fmtWall_(now, false) : '');

  return withLock_(function () {
    const t = table_('Logs');
    if (inPlan) {
      const max = Number(s.max_albums) || 30;
      const count = t.rows.filter(function (r) {
        return sameText_(get_(t, r, 'user'), me.name) && normWeek_(get_(t, r, 'week')) === week &&
          isYes_(get_(t, r, 'in_plan'));
      }).length;
      if (count >= max) return { ok: false, error: 'Bir haftaya en fazla ' + max + ' albüm planlanabilir.' };
    }
    const stamp = fmtWall_(now, true);
    const log = Object.assign({
      log_id: nextId_(t, 'log_id', 'LOG-'),
      user: me.name,
      week: week,
      status: status,
      in_plan: inPlan ? 'Yes' : 'No',
      created_at: stamp,
      updated_at: stamp
    }, fields);
    appendRow_(t, log);
    if (inPlan) ensureGoal_(week, me.name, stamp);
    if (fields.genre) ensureGenre_(fields.genre, body.genre_type === 'Apple' ? 'Apple' : 'Custom', me.name);
    return { ok: true, log: log, warnings: warnings };
  });
}

/**
 * Kendi kaydını değiştirir: { log_id, changes: { status, rating, fav_track, ... } }.
 * Kilitten sonra planlı albümün haftası, linki ve plan durumu değişmez.
 */
function updateLog_(body, me) {
  const s = settings_();
  const now = nowWall_(s);
  const current = weekOf_(now);
  const changes = body.changes || {};
  const warnings = [];

  return withLock_(function () {
    const t = table_('Logs');
    const idx = findRow_(t, 'log_id', body.log_id);
    if (idx < 0) return { ok: false, error: 'Bu kayıt artık sheet\'te yok.' };
    const row = t.rows[idx];
    if (!sameText_(get_(t, row, 'user'), me.name)) return { ok: false, error: 'Yalnızca kendi kayıtlarını değiştirebilirsin.' };

    const oldWeek = normWeek_(get_(t, row, 'week'));
    const oldInPlan = isYes_(get_(t, row, 'in_plan'));
    const out = pick_(changes, EDITABLE);

    const newWeek = changes.week !== undefined ? normWeek_(changes.week) : oldWeek;
    if (!newWeek) return { ok: false, error: 'Hafta biçimi WW/YY olmalı (ör. 50/26).' };
    const newInPlan = changes.in_plan !== undefined ? isYes_(changes.in_plan) : oldInPlan;
    const planChanged = newWeek !== oldWeek || newInPlan !== oldInPlan ||
      (out.link !== undefined && out.link !== String(get_(t, row, 'link')));

    if (planChanged) {
      if (oldInPlan && state_(oldWeek, s, now) !== 'plan') {
        return { ok: false, error: oldWeek + ' haftasının planı kilitlendi; bu albümün haftası, linki ve plan durumu artık değişmez.' };
      }
      const check = checkWeek_(newWeek, newInPlan, s, now);
      if (check) return { ok: false, error: check };
      if (newInPlan && (newWeek !== oldWeek || !oldInPlan)) {
        const max = Number(s.max_albums) || 30;
        const count = t.rows.filter(function (r) {
          return sameText_(get_(t, r, 'user'), me.name) && normWeek_(get_(t, r, 'week')) === newWeek &&
            isYes_(get_(t, r, 'in_plan'));
        }).length;
        if (count >= max) return { ok: false, error: 'Bir haftaya en fazla ' + max + ' albüm planlanabilir.' };
      }
      if (newWeek !== oldWeek) out.week = newWeek;
      if (newInPlan !== oldInPlan) out.in_plan = newInPlan ? 'Yes' : 'No';
    }

    if (changes.status !== undefined) {
      if (STATUSES.indexOf(String(changes.status)) < 0) return { ok: false, error: 'Geçersiz durum: ' + changes.status };
      out.status = String(changes.status);
    }
    const rating = normRating_(out.rating);
    if (rating.error) return { ok: false, error: rating.error };
    if (out.rating !== undefined) out.rating = rating.value;

    if (out.listened_date !== undefined && out.listened_date !== '') {
      const d = cleanDate_(out.listened_date);
      if (!d) return { ok: false, error: 'Tarih biçimi yyyy-aa-gg olmalı.' };
      if (dateWall_(d) > now) return { ok: false, error: 'Gelecekteki bir tarih girilemez.' };
      if (weekOf_(dateWall_(d)) !== newWeek) {
        warnings.push('Dinleme tarihi ' + weekOf_(dateWall_(d)) + ' haftasına düşüyor; albüm ' + newWeek + ' haftasında kaldı.');
      }
      out.listened_date = d;
    } else if (out.status === 'Done' && !get_(t, row, 'listened_date') && newWeek === current) {
      out.listened_date = fmtWall_(now, false);
    }

    if (Object.keys(out).length === 0) return { ok: true, log: asObj_(t, row), warnings: warnings };
    const stamp = fmtWall_(now, true);
    out.updated_at = stamp;
    writeCells_(t, idx + 2, out);
    if (newInPlan) ensureGoal_(newWeek, me.name, stamp);
    if (out.genre) ensureGenre_(out.genre, changes.genre_type === 'Apple' ? 'Apple' : 'Custom', me.name);
    return { ok: true, log: Object.assign(asObj_(t, row), out), warnings: warnings };
  });
}

/** Kaydı siler. Planlı albüm yalnızca kilitten önce silinebilir. */
function removeLog_(body, me) {
  const s = settings_();
  const now = nowWall_(s);
  return withLock_(function () {
    const t = table_('Logs');
    const idx = findRow_(t, 'log_id', body.log_id);
    if (idx < 0) return { ok: false, error: 'Bu kayıt artık sheet\'te yok.' };
    const row = t.rows[idx];
    if (!sameText_(get_(t, row, 'user'), me.name)) return { ok: false, error: 'Yalnızca kendi kayıtlarını silebilirsin.' };
    const week = normWeek_(get_(t, row, 'week'));
    if (isYes_(get_(t, row, 'in_plan')) && state_(week, s, now) !== 'plan') {
      return { ok: false, error: week + ' haftasının planı kilitlendi; planlı albüm artık silinemez.' };
    }
    t.sheet.deleteRow(idx + 2);
    return { ok: true, deleted: String(get_(t, row, 'log_id')) };
  });
}

/** Hafta kuralları. Sorun yoksa boş döner, varsa hata metni. */
function checkWeek_(week, inPlan, s, now) {
  const current = weekOf_(now);
  if (inPlan) {
    if (weekStart_(week) > weekStart_(current) + 7 * DAY) return 'En fazla gelecek haftayı planlayabilirsin.';
    if (state_(week, s, now) !== 'plan') return week + ' haftasının planı kilitlendi. Plan dışı (bonus) olarak ekleyebilirsin.';
  } else if (weekStart_(week) > weekStart_(current)) {
    return 'Bu hafta henüz gelmedi.';
  }
  return '';
}

/**
 * Puan: 0.5 ile 5 arası, buçuklu yıldız (Letterboxd gibi). Boş = puansız.
 * Eski sürümden kalan ifade ("dinlenir") gelirse Ratings sekmesindeki karşılığına çevrilir.
 */
function normRating_(rating) {
  if (rating === undefined) return { value: undefined };
  if (rating === '' || rating === null || Number(rating) === 0) return { value: '' };
  const n = Number(String(rating).replace(',', '.'));
  if (!isNaN(n)) {
    if (n >= 0.5 && n <= 5 && Math.round(n * 2) === n * 2) return { value: n };
    return { error: 'Puan 0,5 ile 5 arasında, buçuklu olmalı.' };
  }
  const t = table_('Ratings');
  const hit = t.rows.filter(function (r) { return String(get_(t, r, 'rating_label')) === String(rating); })[0];
  const score = hit ? Number(get_(t, hit, 'score')) : NaN;
  return score >= 0.5 && score <= 5 ? { value: score } : { error: 'Bilinmeyen puan: ' + rating };
}

function ensureGoal_(week, user, stamp) {
  const t = table_('Goals');
  const exists = t.rows.some(function (r) {
    return normWeek_(get_(t, r, 'week')) === week && sameText_(get_(t, r, 'user'), user);
  });
  if (exists) return;
  appendRow_(t, { goal_id: nextId_(t, 'goal_id', 'GOAL-'), week: week, user: user, status: 'Open', created_at: stamp });
}

function ensureGenre_(genre, type, user) {
  const t = table_('Genres');
  if (t.rows.some(function (r) { return sameText_(get_(t, r, 'genre'), genre); })) return;
  appendRow_(t, { genre: genre, type: type, added_by: type === 'Apple' ? '' : user });
}

// ---------- linkten otomatik doldurma ----------
// Tek bilgi kaynağı Apple (iTunes) kataloğu: albüm, sanatçı, tür, kapak, yıl, parça sayısı, parça listesi.
// Spotify linki: Spotify API (Script Properties'te SPOTIFY_CLIENT_ID / SPOTIFY_CLIENT_SECRET varsa) → UPC →
// iTunes lookup?upc. API yoksa ya da çalışmazsa Spotify'ın açık albüm sayfası okunur, Apple'da adla aranır.
// Apple linki: iTunes lookup; Spotify API varsa Spotify'da aranıp spotify_url bulunur.

const ENRICH_CACHE_SECONDS = 6 * 60 * 60;

function enrich_(body) {
  const link = String(body.link || '').trim();
  if (!link) return { ok: false, error: 'Link boş.' };
  const cache = CacheService.getScriptCache();
  const key = 'enrich:' + hex_(Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, link, Utilities.Charset.UTF_8));
  const hit = cache.get(key);
  if (hit) return JSON.parse(hit);
  const out = enrichLink_(link);
  if (out.ok) cache.put(key, JSON.stringify(out), ENRICH_CACHE_SECONDS);
  return out;
}

function enrichLink_(link) {
  const src = parseMusicLink_(link);
  if (!src) return { ok: false, error: 'Bu bir Spotify ya da Apple Music albüm linki değil.' };
  let apple = null, spotify = null;

  if (src.platform === 'apple') {
    apple = appleLookup_('id=' + src.id, src.country);
    if (!apple) return { ok: false, error: 'Apple Music\'te bu albüm bulunamadı.' };
    spotify = spotifySearch_(apple);
  } else {
    spotify = spotifyAlbum_(src.id);
    if (!spotify) return { ok: false, error: 'Spotify albümü okunamadı. Albüm adını elle yazabilirsin.' };
    if (spotify.upc) apple = appleLookup_('upc=' + spotify.upc, 'tr');
    if (!apple) apple = appleSearch_(spotify);
  }

  const main = apple || spotify;
  return {
    ok: true,
    album: main.album,
    artist: main.artist,
    genre: apple ? apple.genre : '',
    artwork_url: (apple && apple.artwork) || (spotify && spotify.artwork) || '',
    release_year: main.year || (spotify && spotify.year) || '',
    track_count: main.trackCount || (spotify && spotify.trackCount) || '',
    tracks: apple && apple.tracks.length ? apple.tracks : (spotify ? spotify.tracks : []),
    apple_url: apple ? apple.url : '',
    spotify_url: spotify ? spotify.url : '',
    source: (src.platform === 'apple' ? 'apple' : 'spotify' + (spotify.viaApi ? '-api' : '-page')) + (apple ? '+itunes' : '')
  };
}

/** Albüm linkinden platform ve kimlik. Kısa spotify.link adresleri açılır. */
function parseMusicLink_(link) {
  let m = link.match(/(?:music|itunes)\.apple\.com\/(?:([a-z]{2})\/)?album\/(?:[^\/?#]+\/)?(?:id)?(\d+)/i);
  if (m) return { platform: 'apple', id: m[2], country: (m[1] || 'tr').toLowerCase() };
  m = link.match(/open\.spotify\.com\/(?:intl-[a-z-]+\/)?album\/([A-Za-z0-9]{22})/) || link.match(/spotify:album:([A-Za-z0-9]{22})/);
  if (m) return { platform: 'spotify', id: m[1] };
  if (/^https?:\/\/(spotify\.link|spotify\.app\.link)\//i.test(link)) {
    const r = http_(link, { followRedirects: false });
    const loc = r && (r.headers.Location || r.headers.location);
    if (loc && loc !== link) return parseMusicLink_(loc);
  }
  return null;
}

function http_(url, opts) {
  try {
    const r = UrlFetchApp.fetch(url, Object.assign({ muteHttpExceptions: true }, opts || {}));
    return { code: r.getResponseCode(), text: r.getContentText(), headers: r.getHeaders() };
  } catch (e) {
    return null;
  }
}

function httpJson_(url, opts) {
  const r = http_(url, opts);
  if (!r || r.code !== 200) return null;
  try { return JSON.parse(r.text); } catch (e) { return null; }
}

// ----- Apple / iTunes -----

/** query: "id=…" ya da "upc=…". Önce linkin ülkesi, sonra TR, sonra US mağazası denenir. */
function appleLookup_(query, country) {
  const countries = [country, 'tr', 'us'].filter(function (c, i, a) { return c && a.indexOf(c) === i; });
  for (let i = 0; i < countries.length; i++) {
    const d = httpJson_('https://itunes.apple.com/lookup?' + query + '&entity=song&limit=200&country=' + countries[i]);
    const results = d && d.results ? d.results : [];
    const col = results.filter(function (r) { return r.wrapperType === 'collection'; })[0];
    if (col) return appleFrom_(col, results);
  }
  return null;
}

function appleFrom_(col, results) {
  const tracks = results
    .filter(function (r) { return r.wrapperType === 'track' && r.kind === 'song'; })
    .sort(function (a, b) { return (a.discNumber - b.discNumber) || (a.trackNumber - b.trackNumber); })
    .map(function (r) { return r.trackName; });
  return {
    album: col.collectionName,
    artist: col.artistName,
    genre: col.primaryGenreName || '',
    artwork: String(col.artworkUrl100 || '').replace(/\/\d+x\d+bb\./, '/600x600bb.'),
    year: String(col.releaseDate || '').slice(0, 4),
    trackCount: col.trackCount || tracks.length || '',
    tracks: tracks,
    url: String(col.collectionViewUrl || '').split('?')[0]
  };
}

/**
 * Spotify'dan gelen albümü Apple'da adla arar; ad, sanatçı ve parça sayısı tutmazsa kabul etmez.
 * Albüm araması bazı albümleri hiç döndürmediği için parça araması da yapılır (parçaların albümleri aday olur).
 */
function appleSearch_(sp) {
  const term = encodeURIComponent((cleanTitle_(sp.album) + ' ' + sp.artist).slice(0, 100));
  const countries = ['tr', 'us'];
  for (let i = 0; i < countries.length; i++) {
    const seen = {}, candidates = [];
    ['album', 'song'].forEach(function (entity) {
      const d = httpJson_('https://itunes.apple.com/search?term=' + term + '&entity=' + entity + '&limit=' + (entity === 'song' ? 50 : 25) + '&country=' + countries[i]);
      (d && d.results || []).forEach(function (r) {
        if (!r.collectionId || seen[r.collectionId]) return;
        seen[r.collectionId] = true;
        candidates.push({ id: r.collectionId, album: r.collectionName, artist: r.collectionArtistName || r.artistName, trackCount: r.trackCount, year: String(r.releaseDate || '').slice(0, 4) });
      });
    });
    const best = bestMatch_(sp, candidates);
    if (best) return appleLookup_('id=' + best.id, countries[i]);
  }
  return null;
}

// ----- Spotify -----

function spotifyToken_() {
  const props = PropertiesService.getScriptProperties();
  const id = props.getProperty('SPOTIFY_CLIENT_ID'), secret = props.getProperty('SPOTIFY_CLIENT_SECRET');
  if (!id || !secret) return null;
  const cache = CacheService.getScriptCache();
  const cached = cache.get('spotify_token');
  if (cached) return cached;
  const d = httpJson_('https://accounts.spotify.com/api/token', {
    method: 'post',
    payload: { grant_type: 'client_credentials' },
    headers: { Authorization: 'Basic ' + Utilities.base64Encode(id + ':' + secret) }
  });
  if (!d || !d.access_token) return null;
  cache.put('spotify_token', d.access_token, Math.max(60, Math.min(21600, (d.expires_in || 3600) - 120)));
  return d.access_token;
}

/** Spotify albümü: önce Web API (UPC dahil), olmazsa herkese açık albüm sayfası. */
function spotifyAlbum_(id) {
  const url = 'https://open.spotify.com/album/' + id;
  const token = spotifyToken_();
  if (token) {
    const a = httpJson_('https://api.spotify.com/v1/albums/' + id + '?market=TR', { headers: { Authorization: 'Bearer ' + token } });
    if (a && a.name) {
      return {
        album: a.name,
        artist: (a.artists || []).map(function (x) { return x.name; }).join(', '),
        year: String(a.release_date || '').slice(0, 4),
        trackCount: a.total_tracks || '',
        upc: a.external_ids && a.external_ids.upc || '',
        artwork: a.images && a.images[0] ? a.images[0].url : '',
        tracks: (a.tracks && a.tracks.items || []).map(function (t) { return t.name; }),
        url: url,
        viaApi: true
      };
    }
  }
  // Yedek: albüm sayfasındaki og: etiketleri + oEmbed
  const out = { album: '', artist: '', year: '', trackCount: '', upc: '', artwork: '', tracks: [], url: url, viaApi: false };
  const o = httpJson_('https://open.spotify.com/oembed?url=' + encodeURIComponent(url));
  if (o) { out.album = o.title || ''; out.artwork = o.thumbnail_url || ''; }
  const page = http_(url, { headers: { 'User-Agent': 'Mozilla/5.0', 'Accept-Language': 'en' } });
  if (page && page.code === 200) {
    const meta = function (name) {
      const m = page.text.match(new RegExp('<meta (?:property|name)="' + name + '" content="([^"]*)"'));
      return m ? decodeEntities_(m[1]) : '';
    };
    const desc = meta('og:description').split(' · ');          // "Sanatçı · Album · 2024 · 12 songs"
    if (desc.length >= 3) out.artist = desc[0];
    out.year = meta('music:release_date').slice(0, 4) || (desc[2] || '').replace(/\D/g, '').slice(0, 4);
    const songs = (desc[3] || '').match(/(\d+)/);
    out.trackCount = songs ? +songs[1] : '';
    out.artwork = meta('og:image') || out.artwork;
    if (!out.album) out.album = meta('og:title').replace(/^Listen to /, '').replace(/ - (Album|Single|EP|Compilation) by .*$/, '');
  }
  return out.album ? out : null;
}

/** Apple'dan gelen albümün Spotify linki (yalnızca Spotify API varsa). */
function spotifySearch_(apple) {
  const token = spotifyToken_();
  if (!token) return null;
  const q = encodeURIComponent('album:' + cleanTitle_(apple.album) + ' artist:' + apple.artist);
  const d = httpJson_('https://api.spotify.com/v1/search?type=album&limit=10&market=TR&q=' + q, { headers: { Authorization: 'Bearer ' + token } });
  const items = d && d.albums ? d.albums.items : [];
  const best = bestMatch_(apple, items.map(function (a) {
    return {
      url: a.external_urls && a.external_urls.spotify,
      album: a.name,
      artist: (a.artists || []).map(function (x) { return x.name; }).join(', '),
      trackCount: a.total_tracks,
      year: String(a.release_date || '').slice(0, 4)
    };
  }));
  return best ? { url: best.url, album: best.album, artist: best.artist, year: best.year, trackCount: best.trackCount, tracks: [], artwork: '', viaApi: true } : null;
}

// ----- eşleştirme -----

/** Ad ve sanatçısı tutan en iyi aday (parça sayısı ve yıl eşitliği öne geçirir). */
function bestMatch_(target, candidates) {
  const tName = norm_(cleanTitle_(target.album)), tArtist = norm_(target.artist);
  let best = null, bestScore = 0;
  candidates.forEach(function (c) {
    const n = norm_(cleanTitle_(c.album)), a = norm_(c.artist);
    const nameScore = n === tName ? 4 : (n && tName && (n.indexOf(tName) >= 0 || tName.indexOf(n) >= 0)) ? 2 : 0;
    const artistScore = a === tArtist ? 4 : (a && tArtist && (a.indexOf(tArtist) >= 0 || tArtist.indexOf(a) >= 0)) ? 2 : 0;
    if (!nameScore || !artistScore) return;
    // 10 parçalık albüme karşı 1 parçalık single gibi: parça sayısı yarıdan azsa aynı albüm değildir
    if (target.trackCount >= 4 && c.trackCount && +c.trackCount <= target.trackCount / 2) return;
    const score = nameScore + artistScore +
      (target.trackCount && +c.trackCount === +target.trackCount ? 1 : 0) +
      (target.year && c.year === target.year ? 1 : 0);
    if (score > bestScore) { best = c; bestScore = score; }
  });
  return best;
}

/** "GNX - Single", "Blonde (Deluxe Edition)" → "GNX", "Blonde" */
function cleanTitle_(s) {
  return String(s || '').replace(/\s+-\s+(Single|EP)$/i, '').replace(/\s*[\(\[][^\)\]]*(edition|deluxe|remaster|version|expanded)[^\)\]]*[\)\]]/ig, '').trim();
}

function norm_(s) {
  return String(s || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .replace(/&/g, 'and').replace(/[^a-z0-9Ѐ-ӿ぀-ヿ一-鿿]+/g, ' ').trim();
}

function decodeEntities_(s) {
  return String(s).replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#x27;|&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>');
}

/** Editörden elle çalıştır: Spotify bağlantısını ve örnek linkleri dener, sonucu Yürütme günlüğüne yazar. */
function testEnrich() {
  Logger.log('Spotify API: ' + (spotifyToken_() ? 'bağlı ✓' : 'kimlik bilgisi yok ya da çalışmıyor (yedek yol kullanılacak)'));
  ['https://music.apple.com/tr/album/gnx/1781316864', 'https://open.spotify.com/album/0hvT3yIEysuuvkK73vgdcW'].forEach(function (l) {
    const r = enrichLink_(l);
    Logger.log(l + '\n→ ' + JSON.stringify(Object.assign({}, r, { tracks: (r.tracks || []).length + ' parça' })));
  });
}

// ---------- zamanlanmış işler: kilit ve yayın ----------

/** Bir kez elle çalıştır: her 15 dakikada bir "tick"i çalıştıran tetikleyiciyi kurar. */
function setupTriggers() {
  ScriptApp.getProjectTriggers().forEach(function (tr) {
    if (tr.getHandlerFunction() === 'tick') ScriptApp.deleteTrigger(tr);
  });
  ScriptApp.newTrigger('tick').timeBased().everyMinutes(15).create();
  tokenKey_();
  tick();
  Logger.log('Tetikleyici kuruldu. Şu an: ' + JSON.stringify(clock_(settings_())));
}

/** Tetikleyici çalıştırır: vakti gelen haftaları kilitler ve yayınlar. Tekrar çalışması zararsızdır. */
function tick() {
  const s = settings_();
  const now = nowWall_(s);
  const current = weekOf_(now);
  for (let n = -3; n <= 1; n++) {
    const week = addWeeks_(current, n);
    if (now >= moment_(week, 'plan_lock', s)) lockWeek_(week, s, now);
    if (now >= moment_(week, 'publish', s)) publishWeek_(week, s, now);
  }
}

/** Haftanın planlarını kilitler: hedef = o an planlı albüm sayısı. */
function lockWeek_(week, s, now) {
  return withLock_(function () { return lockWeekInner_(week, now); });
}

function lockWeekInner_(week, now) {
  const stamp = fmtWall_(now, true);
  const logs = table_('Logs');
  const counts = {};
  logs.rows.forEach(function (r) {
    if (normWeek_(get_(logs, r, 'week')) !== week || !isYes_(get_(logs, r, 'in_plan'))) return;
    const u = String(get_(logs, r, 'user')).trim();
    counts[u] = (counts[u] || 0) + 1;
  });
  Object.keys(counts).forEach(function (u) { ensureGoal_(week, u, stamp); });

  const goals = table_('Goals');
  let locked = 0;
  goals.rows.forEach(function (r, i) {
    if (normWeek_(get_(goals, r, 'week')) !== week || get_(goals, r, 'status') === 'Locked') return;
    const user = String(get_(goals, r, 'user')).trim();
    const target = Object.keys(counts).filter(function (u) { return sameText_(u, user); })
      .reduce(function (a, u) { return a + counts[u]; }, 0);
    writeCells_(goals, i + 2, { status: 'Locked', target: target, locked_at: stamp });
    locked++;
  });
  return locked;
}

/** Karneyi hesaplar, Results ve Weeks'e bir kez yazar. Weeks'te varsa hiçbir şey yapmaz. */
function publishWeek_(week, s, now) {
  return withLock_(function () {
    const weeks = table_('Weeks');
    if (weeks.rows.some(function (r) { return normWeek_(get_(weeks, r, 'week')) === week; })) return false;

    const logs = table_('Logs');
    const weekLogs = logs.rows.filter(function (r) {
      return get_(logs, r, 'log_id') && normWeek_(get_(logs, r, 'week')) === week;
    });
    const goalsBefore = table_('Goals');
    const hasGoals = goalsBefore.rows.some(function (r) { return normWeek_(get_(goalsBefore, r, 'week')) === week; });
    if (weekLogs.length === 0 && !hasGoals) return false;   // boş hafta: karne yok

    lockWeekInner_(week, now);
    const goals = table_('Goals');
    const stamp = fmtWall_(now, true);

    // Kimler karnede: aktif kullanıcılar + o hafta kaydı/hedefi olan herkes
    const names = activeUsers_(table_('Users')).map(function (u) { return u.name; });
    const addName = function (n) {
      n = String(n).trim();
      if (n && !names.some(function (x) { return sameText_(x, n); })) names.push(n);
    };
    weekLogs.forEach(function (r) { addName(get_(logs, r, 'user')); });
    goals.rows.forEach(function (r) { if (normWeek_(get_(goals, r, 'week')) === week) addName(get_(goals, r, 'user')); });

    const rows = names.map(function (name) {
      const mine = weekLogs.filter(function (r) { return sameText_(get_(logs, r, 'user'), name); });
      const done = mine.filter(function (r) { return get_(logs, r, 'status') === 'Done'; });
      const goal = goals.rows.filter(function (r) {
        return normWeek_(get_(goals, r, 'week')) === week && sameText_(get_(goals, r, 'user'), name);
      })[0];
      const target = goal ? Number(get_(goals, goal, 'target')) || 0 : 0;
      const inPlan = done.filter(function (r) { return isYes_(get_(logs, r, 'in_plan')); }).length;
      const bonus = done.length - inPlan;
      return {
        week: week, user: name, target: target, done_in_plan: inPlan, bonus: bonus,
        total_done: done.length,
        pct: target > 0 ? Math.round(inPlan / target * 10000) / 10000 : '',
        hit: target > 0 ? (inPlan >= target ? 'Yes' : 'No') : '',
        published_at: stamp
      };
    });

    const results = table_('Results');
    rows.forEach(function (r) { appendRow_(results, r); });
    appendRow_(weeks, Object.assign({ week: week, published_at: stamp }, summarize_(rows, weekLogs, logs)));
    return true;
  });
}

/** Haftanın ödülleri. Saf hesap; sheet'e dokunmaz. */
function summarize_(rows, weekLogs, logs) {
  // 💿 Haftanın albümü: en çok kişinin Done yaptığı albüm, eşitlikte rastgele
  const albums = {};
  weekLogs.forEach(function (r) {
    if (get_(logs, r, 'status') !== 'Done') return;
    const key = albumKey_(get_(logs, r, 'album'), get_(logs, r, 'artist'), get_(logs, r, 'apple_url'),
      get_(logs, r, 'spotify_url'), get_(logs, r, 'link'));
    if (!albums[key]) albums[key] = { album: get_(logs, r, 'album'), artist: get_(logs, r, 'artist'), users: {} };
    albums[key].users[String(get_(logs, r, 'user')).trim().toLowerCase()] = true;
  });
  const list = Object.keys(albums).map(function (k) {
    return { album: albums[k].album, artist: albums[k].artist, n: Object.keys(albums[k].users).length };
  });
  const top = list.length ? Math.max.apply(null, list.map(function (a) { return a.n; })) : 0;
  const tied = list.filter(function (a) { return a.n === top; });
  const pick = tied.length ? tied[Math.floor(Math.random() * tied.length)] : null;

  // 🏆 En çok bitiren
  const maxDone = Math.max.apply(null, [0].concat(rows.map(function (r) { return r.total_done; })));
  const mostDone = maxDone > 0
    ? rows.filter(function (r) { return r.total_done === maxDone; }).map(function (r) { return r.user; }).join(', ') + ' (' + maxDone + ')'
    : '';

  // 🎯 Hedefi en iyi tutturan: oran, eşitlikte büyük hedef
  const withGoal = rows.filter(function (r) { return r.target > 0; });
  withGoal.sort(function (a, b) { return b.pct - a.pct || b.target - a.target; });
  const best = withGoal.length && withGoal[0].done_in_plan > 0
    ? withGoal.filter(function (r) { return r.pct === withGoal[0].pct && r.target === withGoal[0].target; })
      .map(function (r) { return r.user + ' (' + r.done_in_plan + '/' + r.target + ')'; }).join(', ')
    : '';

  return {
    album_of_week: pick ? pick.album : '',
    artist: pick ? pick.artist : '',
    finishers: pick ? pick.n : 0,
    tie_count: tied.length,
    most_done: mostDone,
    best_hit: best,
    missed: withGoal.filter(function (r) { return r.hit === 'No'; })
      .map(function (r) { return r.user + ' (' + r.done_in_plan + '/' + r.target + ')'; }).join(', '),
    no_goal: rows.filter(function (r) { return r.target === 0; }).map(function (r) { return r.user; }).join(', ')
  };
}

function albumKey_(album, artist, apple, spotify, link) {
  const url = String(apple || spotify || link || '').trim().toLowerCase();
  const name = (String(album).trim() + '|' + String(artist).trim()).toLowerCase();
  return name !== '|' ? name : url;
}

// ---------- hafta ve saat ----------
// Tüm hesaplar "duvar saati" ile yapılır: Settings.timezone'daki yerel saat, UTC sayıymış gibi.
// Böylece saat dilimi dönüşümüyle uğraşmadan kıyaslanabilir.

function settings_() {
  const t = table_('Settings');
  const s = {};
  t.rows.forEach(function (r) {
    const k = String(get_(t, r, 'key')).trim();
    if (k) s[k] = String(get_(t, r, 'value')).trim();
  });
  ['plan_lock', 'listen_end', 'mark_deadline', 'publish'].forEach(function (k) {
    if (parseMoment_(s[k]) === null) throw new Error('Settings: "' + k + '" değeri "gün saat" biçiminde olmalı (ör. 4 00:00).');
  });
  return s;
}

function clock_(s) {
  const now = nowWall_(s);
  const week = weekOf_(now);
  const prev = addWeeks_(week, -1);
  return {
    now: fmtWall_(now, true),
    week: week,
    phase: state_(week, s, now),
    deadlines: deadlines_(week, s),
    prevWeek: prev,
    prevPhase: state_(prev, s, now),
    prevDeadlines: deadlines_(prev, s)
  };
}

function deadlines_(week, s) {
  const out = {};
  ['plan_lock', 'listen_end', 'mark_deadline', 'publish'].forEach(function (k) {
    out[k] = fmtWall_(moment_(week, k, s), true);
  });
  return out;
}

/** plan → listen → mark → waiting → closed */
function state_(week, s, now) {
  if (now < moment_(week, 'plan_lock', s)) return 'plan';
  if (now < moment_(week, 'listen_end', s)) return 'listen';
  if (now < moment_(week, 'mark_deadline', s)) return 'mark';
  if (now < moment_(week, 'publish', s)) return 'waiting';
  return 'closed';
}

/** Settings'teki an: haftanın pazartesisi + (gün-1) gün + saat. "23:59" o dakikanın sonuna kadar sürer. */
function moment_(week, key, s) {
  const m = parseMoment_(s[key]);
  return weekStart_(week) + m;
}

/** "4 00:00" → milisaniye (pazartesi 00:00'dan itibaren). "x 23:59" o dakikanın sonu sayılır. */
function parseMoment_(v) {
  const m = String(v || '').trim().match(/^(\d{1,2})\s+(\d{1,2}):(\d{2})$/);
  if (!m) return null;
  const day = +m[1], h = +m[2], min = +m[3];
  if (day < 1 || h > 23 || min > 59) return null;
  return (day - 1) * DAY + h * 3600000 + min * 60000 + (min === 59 ? 59999 : 0);
}

function nowWall_(s) {
  const tz = (s && s.timezone) || Session.getScriptTimeZone();
  return wallFromText_(Utilities.formatDate(new Date(), tz, 'yyyy-MM-dd HH:mm:ss'));
}

function wallFromText_(text) {
  const m = String(text).match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?/);
  if (!m) return NaN;
  return Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0));
}

function fmtWall_(ms, withTime) {
  const d = new Date(ms);
  const p = function (x) { return (x < 10 ? '0' : '') + x; };
  const day = d.getUTCFullYear() + '-' + p(d.getUTCMonth() + 1) + '-' + p(d.getUTCDate());
  return withTime ? day + ' ' + p(d.getUTCHours()) + ':' + p(d.getUTCMinutes()) + ':' + p(d.getUTCSeconds()) : day;
}

/** "2026-12-07" ya da Date → "2026-12-07"; geçersizse boş. */
function cleanDate_(v) {
  if (v instanceof Date) return Utilities.formatDate(v, Session.getScriptTimeZone(), 'yyyy-MM-dd');
  const m = String(v || '').trim().match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (!m) return '';
  const ms = Date.UTC(+m[1], +m[2] - 1, +m[3]);
  const back = fmtWall_(ms, false);
  return back === m[1] + '-' + ('0' + m[2]).slice(-2) + '-' + ('0' + m[3]).slice(-2) ? back : '';
}

function dateWall_(text) { return wallFromText_(text); }

/** Duvar saatinin ISO haftası: "WW/YY". */
function weekOf_(ms) {
  const day = Math.floor(ms / DAY) * DAY;
  const dow = (new Date(day).getUTCDay() + 6) % 7;          // pazartesi = 0
  const thursday = day - dow * DAY + 3 * DAY;
  const year = new Date(thursday).getUTCFullYear();
  const week = Math.floor((thursday - firstMonday_(year)) / (7 * DAY)) + 1;
  return ('0' + week).slice(-2) + '/' + ('0' + (year % 100)).slice(-2);
}

/** "WW/YY" haftasının pazartesi 00:00'ı (duvar saati). Sheet'teki week_start formülüyle aynı hesap. */
function weekStart_(week) {
  const m = String(week).match(/^(\d{1,2})\/(\d{2})$/);
  if (!m) return NaN;
  return firstMonday_(2000 + +m[2]) + (+m[1] - 1) * 7 * DAY;
}

function firstMonday_(year) {
  const jan4 = Date.UTC(year, 0, 4);
  return jan4 - ((new Date(jan4).getUTCDay() + 6) % 7) * DAY;
}

function addWeeks_(week, n) { return weekOf_(weekStart_(week) + n * 7 * DAY); }

/** "1/27", "01/27" → "01/27"; geçersizse boş. */
function normWeek_(v) {
  const m = String(v || '').trim().match(/^(\d{1,2})\/(\d{2})$/);
  if (!m || +m[1] < 1 || +m[1] > 53) return '';
  const w = ('0' + +m[1]).slice(-2) + '/' + m[2];
  return weekOf_(weekStart_(w)) === w ? w : '';   // 53. haftası olmayan yıllar elenir
}

// ---------- sheet yardımcıları ----------

/** Sekmeyi okur; sütunları 1. satırdaki başlık adıyla bulur. Başlığında formül olan sütunlar yazılmaz. */
function table_(name) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName(name);
  if (!sheet) throw new Error('"' + name + '" sekmesi bulunamadı.');
  const width = Math.max(sheet.getLastColumn(), 1);
  const head = sheet.getRange(1, 1, 1, width);
  const header = head.getValues()[0].map(function (h) { return String(h).trim(); });
  const formulas = head.getFormulas()[0];
  const col = {}, formula = {};
  header.forEach(function (h, i) {
    if (!h) return;
    col[h] = i;
    if (formulas[i]) formula[h] = true;
  });
  const tz = ss.getSpreadsheetTimeZone();
  const last = sheet.getLastRow();
  let rows = last > 1 ? sheet.getRange(2, 1, last - 1, width).getValues() : [];
  rows = rows.map(function (r) { return r.map(function (v) { return cell_(v, tz); }); });
  let n = rows.length;
  while (n > 0 && String(rows[n - 1][0]).trim() === '') n--;   // formüllerin boş satırlarını at
  return { name: name, sheet: sheet, header: header, col: col, formula: formula, width: width, rows: rows.slice(0, n) };
}

function cell_(v, tz) {
  if (!(v instanceof Date)) return v;
  const full = Utilities.formatDate(v, tz, 'yyyy-MM-dd HH:mm:ss');
  return full.slice(11) === '00:00:00' ? full.slice(0, 10) : full;
}

function need_(t, cols) {
  cols.forEach(function (c) {
    if (!(c in t.col)) throw new Error('"' + t.name + '" sekmesinde "' + c + '" sütunu yok.');
  });
}

function get_(t, row, key) {
  return key in t.col ? row[t.col[key]] : '';
}

function asObj_(t, row) {
  const o = {};
  t.header.forEach(function (h, i) { if (h && HIDDEN_COLS.indexOf(h) < 0) o[h] = row[i]; });
  return o;
}

/**
 * Bir satıra yalnızca verilen sütunları yazar; yan yana olanları tek seferde.
 * Formül sütunlarına yazmayı reddeder (yazılırsa ARRAYFORMULA bozulur).
 */
function writeCells_(t, rowNum, obj) {
  const cols = Object.keys(obj).map(function (k) {
    if (!(k in t.col)) throw new Error('"' + t.name + '" sekmesinde "' + k + '" sütunu yok.');
    if (t.formula[k]) throw new Error('"' + k + '" formül sütunu, yazılamaz.');
    const v = obj[k];
    return { i: t.col[k], k: k, v: v === undefined || v === null ? '' : v };
  }).sort(function (a, b) { return a.i - b.i; });

  let start = 0;
  while (start < cols.length) {
    let end = start;
    while (end + 1 < cols.length && cols[end + 1].i === cols[end].i + 1) end++;
    const part = cols.slice(start, end + 1);
    part.forEach(function (c) {
      if (TEXT_COLS.indexOf(c.k) >= 0) t.sheet.getRange(rowNum, c.i + 1).setNumberFormat('@');
    });
    t.sheet.getRange(rowNum, part[0].i + 1, 1, part.length).setValues([part.map(function (c) { return c.v; })]);
    start = end + 1;
  }
  // Okunmuş tabloyu da güncel tut
  const idx = rowNum - 2;
  if (!t.rows[idx]) t.rows[idx] = new Array(t.width).fill('');
  cols.forEach(function (c) { t.rows[idx][c.i] = c.v; });
}

/** Yeni satır ekler. Yazma yarıda kalırsa (ör. veri doğrulama reddi) satırı temizler, yarım kayıt bırakmaz. */
function appendRow_(t, obj) {
  const rowNum = t.rows.length + 2;
  try {
    writeCells_(t, rowNum, obj);
  } catch (e) {
    Object.keys(obj).forEach(function (k) {
      if (k in t.col && !t.formula[k]) t.sheet.getRange(rowNum, t.col[k] + 1).clearContent();
    });
    t.rows.length = rowNum - 2;
    throw new Error('Kayıt sheet\'e yazılamadı: ' + (e && e.message ? e.message : e));
  }
}

function findRow_(t, key, value) {
  const v = String(value || '').trim();
  if (!v) return -1;
  for (let i = 0; i < t.rows.length; i++) if (String(get_(t, t.rows[i], key)).trim() === v) return i;
  return -1;
}

/** "LOG-0007" → bir sonraki "LOG-0008". */
function nextId_(t, key, prefix) {
  let max = 0;
  t.rows.forEach(function (r) {
    const m = String(get_(t, r, key)).match(/(\d+)\s*$/);
    if (m) max = Math.max(max, +m[1]);
  });
  return prefix + ('000' + (max + 1)).slice(-Math.max(4, String(max + 1).length));
}

function pick_(src, keys) {
  const o = {};
  keys.forEach(function (k) {
    if (src[k] !== undefined && src[k] !== null) o[k] = typeof src[k] === 'string' ? src[k].trim() : src[k];
  });
  return o;
}

function withLock_(fn) {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const out = fn();
    SpreadsheetApp.flush();
    return out;
  } finally {
    lock.releaseLock();
  }
}

function isYes_(v) { return v === true || String(v).trim().toLowerCase() === 'yes'; }

function sameText_(a, b) { return String(a).trim().toLowerCase() === String(b).trim().toLowerCase(); }

function hex_(bytes) {
  return bytes.map(function (b) { return ('0' + ((b + 256) % 256).toString(16)).slice(-2); }).join('');
}

function errText_(err) { return String((err && err.message) || err); }

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
