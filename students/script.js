// マイページ: only for a logged-in student, and it shows only their own row
// (the database itself refuses everyone else's rows).
const $ = id => document.getElementById(id);

async function start() {
  // who: from the login saved in this browser (no trip to the server)
  const { data: { session } } = await sb.auth.getSession();
  if (!session) {
    await sb.auth.signOut({ scope: 'local' });       // nothing usable saved: forget it (no bounce back here)
    return location.replace('/');
  }
  // "am I the admin?" and "my data + my answers" at the same time, not one after the other (slow Wi-Fi)
  const BASE = 'id, student_no, name, gakunen, email, entered_at, team_name, work_title';
  const mine = () => sb.from('students')
    .select(BASE + ', site_profiles(job, job_vision, mind, mind_detail, future_self, page1_sent_at, page2_sent_at), reflections(progress, next_steps, created_at)')
    .eq('user_id', session.user.id).maybeSingle();
  let [role, { data: me, error }] = await Promise.all([myRole(), mine()]);
  if (error && /site_profiles|reflections|relationship/i.test(error.message)) {
    // the 入力 tables aren't set up yet (supabase/entry.sql): load without the answers
    ({ data: me, error } = await sb.from('students').select(BASE).eq('user_id', session.user.id).maybeSingle());
  }
  if (role === 'admin') return location.replace('/admin/');
  document.documentElement.classList.remove('booting');     // ready: the loader goes away
  if (error || !me) { $('missingView').hidden = false; return; }

  $('pName').textContent = me.name ?? '';
  $('pNo').textContent = me.student_no ?? '';
  $('pInfo').textContent = me.gakunen ? me.gakunen + '年' : '';
  $('avatar').textContent = (me.name || '?').trim().charAt(0);   // the first letter of their name
  $('pageView').hidden = false;
  showAnswers(Array.isArray(me.site_profiles) ? me.site_profiles[0] : me.site_profiles, me.reflections || []);
}

// the goal cards and the 振り返り list
function showAnswers(p, refl) {
  const fill = (card, map) => {
    const has = Object.values(map).some(v => v);
    $(card).querySelector('.goal-body').hidden = !has;
    $(card).querySelector('.empty-goal').hidden = has;
    for (const [id, v] of Object.entries(map)) $(id).textContent = v || '';
  };
  fill('jobCard', { jobText: p?.job, jobVision: p?.job_vision });
  fill('futureCard', { futureText: p?.future_self });
  const newest = [...refl].sort((a, b) => b.created_at.localeCompare(a.created_at));
  fill('nextCard', { nextText: newest[0]?.next_steps });     // from the newest 振り返り (page 3)

  const list = $('reviews');
  list.replaceChildren();
  for (const r of newest) {
    const d = new Date(r.created_at);
    const li = document.createElement('li');
    const date = document.createElement('span'); date.className = 'r-date'; date.textContent = `${d.getMonth() + 1}/${d.getDate()}`;
    const text = document.createElement('span'); text.className = 'r-text'; text.textContent = r.progress || '';
    li.append(date, text);
    list.append(li);
  }
  $('reviewEmpty').hidden = refl.length > 0;
  watchMore(list);
}

// the 振り返り list: a short rail at the top right shows where you are in the list,
// and the list fades out at the bottom while there is more to scroll to
function watchMore(el) {
  const card = el.closest('#review');
  let rail = card.querySelector('.r-rail');
  if (!rail) { rail = document.createElement('span'); rail.className = 'r-rail'; rail.innerHTML = '<i></i>'; rail.setAttribute('aria-hidden', 'true'); card.append(rail); }
  const thumb = rail.firstChild;
  const upd = () => {
    const H = rail.clientHeight, all = el.scrollHeight, seen = el.clientHeight;
    const size = all > seen ? Math.max(14, H * seen / all) : H;          // the whole list fits → a full thumb
    const room = all - seen;
    thumb.style.height = size + 'px';
    thumb.style.top = (room > 0 ? (H - size) * el.scrollTop / room : 0) + 'px';
    rail.style.top = (el.offsetTop + 6) + 'px';
    rail.hidden = !el.children.length;                                   // no 振り返り yet: no rail
    el.classList.toggle('more', all - el.scrollTop - seen > 4);
  };
  el.addEventListener('scroll', upd, { passive: true });
  addEventListener('resize', upd);
  upd();
}

async function logout() {
  await logOut();
  location.replace('/');
}
// the sidebar's ログアウト asks first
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

/* ---------- sidebar menu (phones) and its links ---------- */
function openMenu() { document.body.classList.add('menu-open'); $('menuBtn').setAttribute('aria-expanded', 'true'); }
function closeMenu() { document.body.classList.remove('menu-open'); $('menuBtn').setAttribute('aria-expanded', 'false'); }
$('menuBtn').addEventListener('click', () => document.body.classList.contains('menu-open') ? closeMenu() : openMenu());
$('scrim').addEventListener('click', closeMenu);
document.querySelectorAll('[data-nav]').forEach(a => a.addEventListener('click', e => {
  e.preventDefault();
  document.querySelectorAll('[data-nav]').forEach(x => x.classList.toggle('on', x === a));
  closeMenu();
  if (a.getAttribute('href') === '#top') scrollTo({ top: 0, behavior: 'smooth' });
  else document.querySelector(a.getAttribute('href')).scrollIntoView({ behavior: 'smooth', block: 'start' });
}));

start();
