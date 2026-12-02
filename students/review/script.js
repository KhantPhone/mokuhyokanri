// 振り返り: every 制作の振り返り the student has sent (newest first), the full text of each.
// The same entries as the list on マイページ, which only shows a few lines of each.
const $ = id => document.getElementById(id);

async function start() {
  const { data: { session } } = await sb.auth.getSession();
  if (!session) {
    await sb.auth.signOut({ scope: 'local' });
    return location.replace('/');
  }
  const [role, { data: me, error }] = await Promise.all([
    myRole(),
    sb.from('students').select('id, reflections(progress, created_at)').eq('user_id', session.user.id).maybeSingle(),
  ]);
  if (role === 'admin') return location.replace('/admin/');
  document.documentElement.classList.remove('booting');
  if (error || !me) { $('missingView').hidden = false; return; }
  $('pageView').hidden = false;
  show(me.reflections || []);
}

function show(refl) {
  const list = [...refl].sort((a, b) => b.created_at.localeCompare(a.created_at));
  $('reviewEmpty').hidden = list.length > 0;
  $('reviewCount').textContent = list.length ? `${list.length}件` : '';
  $('reviewAll').replaceChildren(...list.map(r => {
    const d = new Date(r.created_at);
    const li = document.createElement('li');
    li.className = 'soft-card review-item';
    const date = document.createElement('time');
    date.className = 'review-date';
    date.dateTime = r.created_at;
    date.textContent = `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日`;
    const text = document.createElement('p');
    text.className = 'review-text';
    text.textContent = r.progress || '';
    li.append(date, text);
    return li;
  }));
}

/* ---------- logout, sidebar menu (phones) ---------- */
async function logout() { await logOut(); location.replace('/'); }
$('logoutBtn').addEventListener('click', async () => {
  closeMenu();
  const yes = await confirmBox({
    title: 'ログアウトしますか？',
    text: 'もう一度使うときは、メールアドレスとパスワードでログインしてください。',
    ok: 'ログアウト',
  });
  if (yes) logout();
});
$('missingLogout').addEventListener('click', logout);
function openMenu() { document.body.classList.add('menu-open'); $('menuBtn').setAttribute('aria-expanded', 'true'); }
function closeMenu() { document.body.classList.remove('menu-open'); $('menuBtn').setAttribute('aria-expanded', 'false'); }
$('menuBtn').addEventListener('click', () => document.body.classList.contains('menu-open') ? closeMenu() : openMenu());
$('scrim').addEventListener('click', closeMenu);

start();
