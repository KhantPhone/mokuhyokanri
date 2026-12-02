// The database connection for every page. The publishable key is meant to be public:
// what each login may read is decided by the rules in supabase/students.sql.
const SUPABASE_URL = 'https://pflkpymnidtheiqrwlcv.supabase.co';
const SUPABASE_KEY = 'sb_publishable_xPptPJExDU82PSeJvZaaIQ_04WEHduO';

// 「ログイン状態を保持する」: ticked → the login is kept in this browser until ログアウト;
// not ticked → it lives only in this tab and ends when the tab / browser is closed.
const KEEP_KEY = 'mk-keep-login';
const safe = fn => { try { return fn(); } catch { return null; } };
function keepLogin() { return safe(() => localStorage.getItem(KEEP_KEY)) !== '0'; }
function setKeepLogin(on) { safe(() => localStorage.setItem(KEEP_KEY, on ? '1' : '0')); }
const sessionStore = {
  getItem: k => safe(() => localStorage.getItem(k)) ?? safe(() => sessionStorage.getItem(k)),
  setItem: (k, v) => {
    const [keep, drop] = keepLogin() ? [localStorage, sessionStorage] : [sessionStorage, localStorage];
    safe(() => keep.setItem(k, v)); safe(() => drop.removeItem(k));
  },
  removeItem: k => { safe(() => localStorage.removeItem(k)); safe(() => sessionStorage.removeItem(k)); },
};

const sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY, {
  auth: { persistSession: true, autoRefreshToken: true, storage: sessionStore },
});

// the admin types a user name (e.g. @dmin4); the login underneath is an email made from it
function adminEmail(username) {
  return username.trim().replace(/^@/, '').toLowerCase() + '@admin.mokuhyo-kanri.app';
}

// why a login failed: 'no-account' | 'wrong-password' | 'too-many' | 'network' | 'unknown'
// (Supabase answers the same for an unknown email and a wrong password, so login_email_exists() tells them apart —
// supabase/login-check.sql. If that check isn't available, it's 'unknown'.)
async function loginFailReason(error, email) {
  if (error.status === 429 || /rate/i.test(error.code || '')) return 'too-many';
  if (!error.status || error.name === 'AuthRetryableFetchError') return 'network';
  if (error.code !== 'invalid_credentials' && error.status !== 400) return 'unknown';
  const { data, error: e } = await sb.rpc('login_email_exists', { p_email: email });
  if (e || typeof data !== 'boolean') return 'unknown';
  return data ? 'wrong-password' : 'no-account';
}

// this login's role: 'admin', 'team', or null (a student).
// "Who am I" comes from the login saved in this browser (no trip to the server); the database
// still checks every request, so this only decides which page to show.
async function myRole() {
  const { data: { session } } = await sb.auth.getSession();
  if (!session) return null;
  const { data } = await sb.from('staff').select('role').eq('user_id', session.user.id).maybeSingle();
  return data ? data.role : null;
}

// the whole-page loader (assets/auth.css): it only becomes visible after a short moment,
// so a fast connection never sees it; on slow Wi-Fi a "please wait" line appears after a while
function pageLoading(on) {
  document.documentElement.classList.toggle('loading', on);
}

// ログアウト in THIS browser only. The admin login is shared by several PCs, and a plain signOut()
// logs out every PC at once; after that the other PCs' saved login is dead and their own ログアウト
// could fail and leave them on the dashboard. This never gets stuck: if Supabase errors or doesn't
// answer within 3 seconds (offline, an expired login, a browser lock), the saved login is wiped anyway.
async function logOut() {
  try {
    await Promise.race([sb.auth.signOut({ scope: 'local' }), new Promise(r => setTimeout(r, 3000))]);
  } catch { /* wiped below */ }
  for (const store of [localStorage, sessionStorage]) {
    safe(() => Object.keys(store).filter(k => /^sb-.*-auth-token/.test(k)).forEach(k => store.removeItem(k)));
  }
}
