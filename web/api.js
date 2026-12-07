// AlbumLog'un sunucuyla konuştuğu tek dosya. Veritabanı değişirse (ör. Supabase) yalnızca bu dosya değişir.
// Apps Script'e "text/plain" ile POST atılır: tarayıcı ön kontrol (CORS preflight) yapmaz,
// Google cevabı script.googleusercontent.com'a yönlendirir, fetch bunu kendisi takip eder.

const API_URL = 'https://script.google.com/macros/s/AKfycbyKKzFK75927YmJq40xR_CrvRn9M5A3axzP0KkoiPYROxiPFMWpa86TNeSae7yCA7g_ew/exec';

const Api = (() => {
  // Yerel deneme için: index.html?api=http://localhost:8787/api
  const override = new URLSearchParams(location.search).get('api');
  if (override) sessionStorage.setItem('albumlog.api', override);
  const url = sessionStorage.getItem('albumlog.api') || API_URL;

  const SESSION_KEY = 'albumlog.session';
  let session = null;
  try { session = JSON.parse(localStorage.getItem(SESSION_KEY)); } catch { session = null; }

  function saveSession(s) {
    session = s;
    if (s) localStorage.setItem(SESSION_KEY, JSON.stringify(s));
    else localStorage.removeItem(SESSION_KEY);
  }

  class ApiError extends Error {
    constructor(message, data) { super(message); this.data = data || {}; }
  }

  async function call(action, data, needsAuth = true) {
    const body = Object.assign({ action }, data || {});
    if (needsAuth) {
      if (!session) throw new ApiError('Giriş yapman gerekiyor.', { auth: false });
      body.user = session.user;
      body.token = session.token;
    }
    let res;
    try {
      res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify(body),
        redirect: 'follow',
      });
    } catch {
      throw new ApiError('İnternete ulaşılamadı. Bağlantını kontrol edip tekrar dene.', { offline: true });
    }
    let json;
    try { json = await res.json(); } catch { throw new ApiError('Sunucudan anlaşılmayan bir cevap geldi.'); }
    if (json.auth === false) saveSession(null);
    if (!json.ok) throw new ApiError(json.error || 'Bir şeyler ters gitti.', json);
    return json;
  }

  async function signIn(action, data) {
    const r = await call(action, data, false);
    saveSession({ user: r.user, token: r.token, platform: r.platform });
    return r;
  }

  return {
    ApiError,
    get session() { return session; },
    signOut: () => saveSession(null),

    users:       ()                          => call('users', {}, false),
    login:       (user, password)            => signIn('login', { user, password }),
    setPassword: (user, password, oldPassword) => signIn('setPassword', { user, password, oldPassword }),

    meta:        ()                 => call('meta'),
    getWeek:     (week)             => call('getWeek', { week }),
    addLog:      (log)              => call('addLog', log),
    updateLog:   (log_id, changes)  => call('updateLog', { log_id, changes }),
    removeLog:   (log_id)           => call('removeLog', { log_id }),
    getResults:  (week)             => call('getResults', { week }),
    getArchive:  (filter)           => call('getArchive', { filter }),
    enrich:      (link)             => call('enrich', { link }),
  };
})();
