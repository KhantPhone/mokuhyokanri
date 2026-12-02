// 学生ログイン: email + password. Already logged in → straight to マイページ (or the admin page for the admin).
const $ = id => document.getElementById(id);
const EMAIL_OK = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

async function start() {
  const { data: { session } } = await sb.auth.getSession();
  // already logged in: straight to マイページ without asking the server for the role first
  // (マイページ sends the admin on to /admin/)
  if (session) return location.replace('/students/');
  document.documentElement.classList.remove('booting');
  $('loginView').hidden = false;
  $('keep').checked = keepLogin();                 // the last choice
  if (matchMedia('(pointer: fine)').matches) $('email').focus();   // not on phones: it would pop the keyboard up at once
}

$('loginForm').addEventListener('submit', async e => {
  e.preventDefault();
  clearError();
  const email = $('email').value.trim().toLowerCase();
  // passwords are the 学籍番号 in capitals (26AW0101); typed in lowercase (26aw0101) it still works
  let password = $('password').value;
  if (/^\d{2}aw\d{4}$/i.test(password.trim())) password = password.trim().toUpperCase();

  // what's missing or mistyped, before asking the server
  if (!email && !password) return showError('メールアドレスとパスワードを入力してください。', 'email', 'password');
  if (!email) return showError('メールアドレスを入力してください。', 'email');
  if (!email.includes('@')) return showError('メールアドレスに「@」がありません。（例：25aw0000@jec.ac.jp）', 'email');
  if (!EMAIL_OK.test(email)) return showError('メールアドレスの形式が正しくありません。（例：25aw0000@jec.ac.jp）', 'email');
  if (!password) return showError('パスワードを入力してください。', 'password');

  $('loginBtn').disabled = true;
  pageLoading(true);                               // the whole-page loader (shows only if this takes a while)
  setKeepLogin($('keep').checked);                 // where the login is kept (assets/supabase.js)
  const { error } = await sb.auth.signInWithPassword({ email, password });
  if (error) {
    const why = await loginFailReason(error, email);
    pageLoading(false);
    $('loginBtn').disabled = false;
    if (why === 'no-account')     return showError('このメールアドレスは登録されていません。もう一度確認してください。', 'email');
    if (why === 'wrong-password') return showError('パスワードが正しくありません。', 'password');
    if (why === 'too-many')       return showError('ログインの試行回数が多すぎます。しばらく待ってからもう一度お試しください。');
    if (why === 'network')        return showError('通信エラーが発生しました。インターネット接続を確認してください。');
    return showError('メールアドレスまたはパスワードが正しくありません。', 'email', 'password');
  }
  // straight on to マイページ (it sends the admin on to /admin/) — one less trip to the server
  location.replace('/students/');
});

// the message, and the field(s) it is about get a red outline
function showError(msg, ...fields) {
  $('loginError').textContent = msg;
  $('loginError').hidden = false;
  for (const f of fields) $(f).setAttribute('aria-invalid', 'true');
}
function clearError() {
  $('loginError').hidden = true;
  document.querySelectorAll('[aria-invalid]').forEach(el => el.removeAttribute('aria-invalid'));
}
// typing in a field that was marked takes its red outline away
document.querySelectorAll('#loginForm input').forEach(el =>
  el.addEventListener('input', () => el.removeAttribute('aria-invalid')));

start();
