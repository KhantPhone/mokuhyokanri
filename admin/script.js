// 管理画面: admin login, then the dashboard — student list (filters, search), summary cards; 回答一覧 has the Excel export and the KV zip.
const $ = id => document.getElementById(id);
let students = [];
let filter = 'all';
let query = '';

const FILTERS = {
  all:  () => true,
  g1:   s => s.gakunen === 1,
  g2:   s => s.gakunen === 2,
  none: s => s.stage < 3,                    // 未完了: not all 3 pages sent yet (incl. 1/3, 2/3)
};
const LABELS = { all: '全員', g1: '1年', g2: '2年', none: '未完了' };
const STAGE = ['未入力', '途中', '途中', '入力済み'];     // by pages sent (0–3): page 1 or 2 sent = 途中
const STAGE_CLS = ['no', 'part', 'part', 'yes'];

/* ---------- which screen ---------- */
async function start() {
  const role = await myRole();
  if (role === 'admin') return showDashboard();
  if (role === null && (await sb.auth.getSession()).data.session) {
    // logged in, but not as the admin (e.g. a student in the same browser)
    await logOut();
  }
  document.documentElement.classList.remove('booting');
  $('loginView').hidden = false;
  $('dashView').hidden = true;
  document.body.classList.remove('dashb');
  document.body.classList.add('auth');          // the login page: one screen, no scrolling
  $('keep').checked = keepLogin();              // the last choice
  if (matchMedia('(pointer: fine)').matches) $('username').focus();   // not on phones: it would pop the keyboard up at once
}

/* ---------- login ---------- */
$('loginForm').addEventListener('submit', async e => {
  e.preventDefault();
  clearError();
  const username = $('username').value.trim(), password = $('password').value;
  if (!username && !password) return showError('ユーザー名とパスワードを入力してください。', 'username', 'password');
  if (!username) return showError('ユーザー名を入力してください。', 'username');
  if (!password) return showError('パスワードを入力してください。', 'password');

  $('loginBtn').disabled = true;
  pageLoading(true);                               // the whole-page loader (shows only if this takes a while)
  setKeepLogin($('keep').checked);                 // where the login is kept (assets/supabase.js)
  const email = adminEmail(username);
  const { error } = await sb.auth.signInWithPassword({ email, password });
  if (error) {
    const why = await loginFailReason(error, email);
    pageLoading(false);
    $('loginBtn').disabled = false;
    if (why === 'no-account')     return showError('このユーザー名は登録されていません。', 'username');
    if (why === 'wrong-password') return showError('パスワードが正しくありません。', 'password');
    if (why === 'too-many')       return showError('ログインの試行回数が多すぎます。しばらく待ってからもう一度お試しください。');
    if (why === 'network')        return showError('通信エラーが発生しました。インターネット接続を確認してください。');
    return showError('ユーザー名またはパスワードが正しくありません。', 'username', 'password');
  }
  if ((await myRole()) !== 'admin') {
    await logOut();
    pageLoading(false);
    $('loginBtn').disabled = false;
    return showError('このアカウントには管理者の権限がありません。', 'username');
  }
  $('password').value = '';
  $('loginBtn').disabled = false;
  await showDashboard();
  pageLoading(false);
});
function showError(msg, ...fields) {
  $('loginError').textContent = msg;
  $('loginError').hidden = false;
  for (const f of fields) $(f).setAttribute('aria-invalid', 'true');
}
function clearError() {
  $('loginError').hidden = true;
  document.querySelectorAll('[aria-invalid]').forEach(el => el.removeAttribute('aria-invalid'));
}
document.querySelectorAll('#loginForm input').forEach(el =>
  el.addEventListener('input', () => el.removeAttribute('aria-invalid')));

$('logoutBtn').addEventListener('click', async () => {
  closeMenu();
  const yes = await confirmBox({
    title: 'ログアウトしますか？',
    text: 'もう一度使うときは、ユーザー名とパスワードでログインしてください。',
    ok: 'ログアウト',
  });
  if (!yes) return;
  pageLoading(true);
  await logOut();
  location.replace('/admin/');                  // a fresh page: nothing of the dashboard stays in memory
});

/* ---------- dashboard ---------- */
async function showDashboard() {
  document.documentElement.classList.remove('booting');
  $('loginView').hidden = true;
  $('dashView').hidden = false;
  document.body.classList.remove('auth');
  document.body.classList.add('dashb');
  $('who').textContent = 'Admin さん';
  const d = new Date();
  $('today').textContent = `${d.getMonth() + 1}月${d.getDate()}日（${'日月火水木金土'[d.getDay()]}）`;
  $('summary').textContent = '読み込み中…';
  await loadStudents();
  goLive();
}

// all students with how far they are: 0 = 未入力, 1 = 1/3, 2 = 2/3, 3 = 入力済み (all 3 pages sent)
async function loadStudents() {
  const BASE = 'id, student_no, name, gakunen, email, entered_at, team_name, work_title';
  let { data, error } = await sb.from('students')
    .select(BASE + ', site_profiles(page1_sent_at, page2_sent_at), reflections(id)')
    .order('student_no', { ascending: true });
  if (error && /site_profiles|reflections|relationship/i.test(error.message)) {
    // the 入力 tables aren't set up yet (supabase/entry.sql): load without them
    ({ data, error } = await sb.from('students').select(BASE).order('student_no', { ascending: true }));
  }
  if (error) { if (!students.length) $('summary').textContent = 'データを読み込めませんでした：' + error.message; return; }
  students = data.map(s => {
    const p = Array.isArray(s.site_profiles) ? s.site_profiles[0] : s.site_profiles;
    const stage = (s.reflections?.length || s.entered_at) ? 3 : p?.page2_sent_at ? 2 : p?.page1_sent_at ? 1 : 0;
    return { ...s, stage };
  });
  render();
  renderInfo();
}

/* ---------- live: when a student sends a page, the dashboard updates by itself ----------
   (Supabase Realtime — supabase/realtime.sql; plus a quiet check every minute and when the tab comes back) */
let live = null, liveTimer = null;
function goLive() {
  const refresh = () => {
    clearTimeout(liveTimer);
    liveTimer = setTimeout(async () => {
      await loadStudents();
      if ($('detail')?.open && detailId) openDetail(detailId, true);   // an open answer sheet updates too
      if (!$('viewAnswers').hidden) loadAnswers();                 // and the 回答一覧
    }, 700);
  };
  if (!live) {
    live = sb.channel('admin-live')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'site_profiles' }, refresh)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'reflections' }, refresh)
      .subscribe();
    setInterval(() => { if (!document.hidden && !$('dashView').hidden) refresh(); }, 60000);
    document.addEventListener('visibilitychange', () => { if (!document.hidden && !$('dashView').hidden) refresh(); });
  }
}

// what the list shows right now: the filter, then the search words (name / number / class / email)
function visible() {
  const q = query.trim().toLowerCase();
  return students.filter(FILTERS[filter]).filter(s => !q ||
    [s.student_no, s.name, s.email].some(v => (v || '').toLowerCase().includes(q)));
}

function render() {
  for (const k of Object.keys(FILTERS)) {
    document.querySelector(`[data-count="${k}"]`).textContent = students.filter(FILTERS[k]).length;
  }
  document.querySelectorAll('.filter').forEach(b => b.setAttribute('aria-pressed', b.dataset.f === filter));
  const list = visible();
  $('summary').textContent = `${LABELS[filter]}${query.trim() ? '・「' + query.trim() + '」' : ''}：${list.length}人`;

  // rows
  const box = $('rows');
  box.replaceChildren();
  if (!list.length) {
    const p = document.createElement('p');
    p.className = 'empty';
    p.textContent = students.length ? '該当する学生はいません。' : '学生データがまだありません。';
    box.append(p);
  }
  for (const s of list) {
    // a tap on a student opens their answers
    const row = document.createElement('button');
    row.type = 'button';
    row.className = 'row open';
    row.setAttribute('aria-label', `${s.name ?? ''}の回答を見る`);
    row.addEventListener('click', () => openDetail(s.id));
    const cell = (cls, text) => { const c = document.createElement('span'); c.className = cls; c.textContent = text; row.append(c); return c; };
    cell('no', s.student_no ?? '');
    cell('name', s.name ?? '');
    cell('g g' + (s.gakunen || 0), s.gakunen ? s.gakunen + '年' : '—');
    cell('mail', s.email ?? '');
    cell('st ' + STAGE_CLS[s.stage], STAGE[s.stage]);
    box.append(row);
  }

  // summary cards
  const all = students.length, done = students.filter(s => s.stage === 3).length;
  const part = students.filter(s => s.stage === 1 || s.stage === 2).length;
  const pct = all ? Math.round(done / all * 100) : 0;
  $('doneN').textContent = done;
  $('allN').textContent = all;
  $('doneBar').style.width = pct + '%';
  $('donePct').textContent = all ? `入力済み ${done}人・途中 ${part}人・未入力 ${all - done - part}人` : '学生データがまだありません';
}

$('filters').addEventListener('click', e => {
  const b = e.target.closest('.filter');
  if (!b) return;
  filter = b.dataset.f;
  render();
});
$('search').addEventListener('input', e => { query = e.target.value; render(); });

/* ---------- a student's answers (pages 1–3 and the KV) ---------- */
// the exact question words the students see (PAGES in /assets/questions.js), never reworded here
const QUESTIONS = [1, 2, 3].map(n => [`${n}. ${PAGES[n].title}`, PAGES[n].fields.map(f => [f.key, f.q])]);
let detailId = null;

async function openDetail(id, quiet = false) {
  detailId = id;
  const s = students.find(x => x.id === id);
  if (!s) return;
  const dlg = $('detail');
  $('dName').textContent = s.name ?? '';
  $('dMeta').textContent = [s.student_no, s.gakunen ? s.gakunen + '年' : '', s.team_name].filter(Boolean).join('・');
  $('dStage').textContent = STAGE[s.stage];
  $('dStage').className = 'st ' + STAGE_CLS[s.stage];
  if (!quiet) { $('dBody').replaceChildren(loadingLine()); if (!dlg.open) dlg.showModal(); }

  const [{ data: p }, { data: refl }] = await Promise.all([
    sb.from('site_profiles').select('*').eq('student_id', id).maybeSingle(),
    sb.from('reflections').select('*').eq('student_id', id).order('created_at', { ascending: false }),
  ]);
  if (detailId !== id) return;                          // another student was opened meanwhile
  $('dBody').replaceChildren(buildAnswers(p, refl?.[0] || null));
}

// the character rules from the PDFs: [min, max] (null = no limit) — only to point out answers that break them
const LIMITS = {
  job_vision: [50, null], mind: [null, 30], mind_detail: [50, 100], reason: [50, 100], experience: [50, 100],
  future_self: [50, 100], concept: [null, 30], highlight: [50, 100], worries: [50, null], next_steps: [50, null],
};

// every question of pages 1–3, answered or not: 未回答 badges, and a character count with a soft note
// when an answer is outside the PDF's rule. Used by the answer sheet and by 回答一覧.
// only = 1–3: that page only (回答一覧's page tabs); left out: all three (the dashboard's detail box)
function buildAnswers(p, r, only) {
  const body = document.createDocumentFragment();
  const sent = [p?.page1_sent_at, p?.page2_sent_at, r?.created_at];
  for (const [k, [title, qs]] of QUESTIONS.entries()) {
    if (only && k !== only - 1) continue;
    const src = k < 2 ? p : r;
    const sec = document.createElement('section');
    sec.className = 'd-sec';
    const h = document.createElement('h3');
    h.textContent = title;
    const when = document.createElement('small');
    when.textContent = sent[k] ? `送信：${fmt(sent[k])}` : '未送信';
    h.append(when);
    sec.append(h);
    for (const [key, label] of qs) {
      const q = document.createElement('div');
      q.className = 'd-q';
      const top = document.createElement('div'); top.className = 'd-top';
      const l = document.createElement('p'); l.className = 'd-label'; l.textContent = label;
      top.append(l);
      q.append(top);
      if (key === 'kv') {
        if (p?.kv_path) {
          const holder = document.createElement('p'); holder.className = 'd-answer'; holder.textContent = '画像を読み込み中…';
          q.append(holder);
          kvBlock(p).then(b => holder.replaceWith(b));
        } else { top.append(badge('未回答', 'miss')); q.classList.add('missing'); }
      } else {
        const v = (src?.[key] || '').trim();
        if (!v) { top.append(badge('未回答', 'miss')); q.classList.add('missing'); }
        else {
          const n = [...v].length, [min, max] = LIMITS[key] || [null, null];
          let note = `${n}文字`, cls = 'count';
          if (min != null && n < min) { note += `・下限${min}文字より少ない`; cls = 'warn'; }
          if (max != null && n > max) { note += `・上限${max}文字より多い`; cls = 'warn'; }
          top.append(badge(note, cls));
          const a = document.createElement('p'); a.className = 'd-answer'; a.textContent = v;
          q.append(a);
        }
      }
      sec.append(q);
    }
    body.append(sec);
  }
  return body;
}
function badge(text, cls) { const b = document.createElement('span'); b.className = 'd-badge ' + cls; b.textContent = text; return b; }

async function kvBlock(p) {
  const box = document.createElement('div');
  if (!p?.kv_path) { box.className = 'd-answer'; box.textContent = '—'; return box; }
  box.className = 'd-kv';
  const [view, dl] = await Promise.all([
    sb.storage.from('kv').createSignedUrl(p.kv_path, 3600),
    sb.storage.from('kv').createSignedUrl(p.kv_path, 3600, { download: p.kv_filename || 'kv.jpg' }),
  ]);
  // the image exactly as sent: never cropped or stretched (only scaled down to fit the screen),
  // and its real pixel size, checked against the required 1920×1080px
  const size = document.createElement('p'); size.className = 'd-kv-size'; size.textContent = 'サイズを確認中…';
  if (view.data?.signedUrl) {
    const img = document.createElement('img');
    img.alt = 'KV'; img.loading = 'lazy';
    img.onload = () => {
      const w = img.naturalWidth, h = img.naturalHeight, ok = w === 1920 && h === 1080;
      size.className = 'd-kv-size ' + (ok ? 'ok' : 'ng');
      size.textContent = ok ? `${w}×${h}px（指定サイズ 1920×1080px）` : `${w}×${h}px ・ 指定サイズ（1920×1080px）と異なります`;
    };
    img.onerror = () => { size.textContent = '画像を読み込めませんでした'; };
    img.src = view.data.signedUrl;
    const frame = document.createElement('div'); frame.className = 'd-kv-frame';
    frame.append(img);
    box.append(size, frame);
  }
  const row = document.createElement('div'); row.className = 'd-kv-row';
  const name = document.createElement('span'); name.textContent = p.kv_filename || 'kv.jpg';
  row.append(name);
  if (dl.data?.signedUrl) {
    const a = document.createElement('a');
    a.href = dl.data.signedUrl; a.className = 'd-dl'; a.textContent = '元の画像をダウンロード';
    row.append(a);
  }
  box.append(row);
  return box;
}
function loadingLine() { const p = document.createElement('p'); p.className = 'd-loading'; p.textContent = '読み込み中…'; return p; }
function fmt(t) { const d = new Date(t); return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; }
$('dClose').addEventListener('click', () => $('detail').close());
$('detail').addEventListener('click', e => { if (e.target === $('detail')) $('detail').close(); });
$('detail').addEventListener('close', () => { detailId = null; });

/* ---------- sidebar menu (phones) ---------- */
function openMenu() { document.body.classList.add('menu-open'); $('menuBtn').setAttribute('aria-expanded', 'true'); }
function closeMenu() { document.body.classList.remove('menu-open'); $('menuBtn').setAttribute('aria-expanded', 'false'); }
$('menuBtn').addEventListener('click', () => document.body.classList.contains('menu-open') ? closeMenu() : openMenu());
$('scrim').addEventListener('click', closeMenu);
// three views on this page: the dashboard (ダッシュボード / 学生一覧), 学生基本情報 and 回答一覧
const VIEW_TITLES = { dash: 'ダッシュボード', info: '学生基本情報', answers: '回答一覧' };
document.querySelectorAll('[data-nav]').forEach(a => a.addEventListener('click', e => {
  e.preventDefault();
  document.querySelectorAll('[data-nav]').forEach(x => x.classList.toggle('on', x === a));
  closeMenu();
  const v = a.dataset.view;
  $('viewDash').hidden = v !== 'dash';
  $('viewInfo').hidden = v !== 'info';
  $('viewAnswers').hidden = v !== 'answers';
  $('crumbPage').textContent = VIEW_TITLES[v];
  if (v === 'answers') loadAnswers();
  const href = a.getAttribute('href');
  if (href === '#top' || v !== 'dash') scrollTo({ top: 0, behavior: v !== 'dash' ? 'auto' : 'smooth' });
  else document.querySelector(href).scrollIntoView({ behavior: 'smooth', block: 'start' });
}));

/* ---------- 回答一覧: every student's answers, by 学籍番号 ---------- */
let answers = new Map();          // student id → { p: site_profiles row, r: latest reflection }
let ansGrade = 1, ansQuery = '', ansOnlyDone = false;
let ansPage = 1;                  // which page's answers (1 学生について / 2 作品について / 3 制作について)

// when a student sent page n (null = not yet)
function sentAt(s, n) {
  const { p = null, r = null } = answers.get(s.id) || {};
  return n === 1 ? p?.page1_sent_at : n === 2 ? p?.page2_sent_at : r?.created_at;
}

async function loadAnswers() {
  if (!answers.size) { $('ansSummary').textContent = '読み込み中…'; $('ansSummary').hidden = false; }
  const [{ data: ps, error: e1 }, { data: rs, error: e2 }] = await Promise.all([
    sb.from('site_profiles').select('*'),
    sb.from('reflections').select('*').order('created_at', { ascending: false }),
  ]);
  if (e1 || e2) { $('ansSummary').textContent = '回答を読み込めませんでした：' + (e1 || e2).message; $('ansSummary').hidden = false; return; }
  answers = new Map();
  for (const p of ps) answers.set(p.student_id, { p, r: null });
  for (const r of rs) {
    const a = answers.get(r.student_id) || { p: null, r: null };
    if (!a.r) a.r = r;                                  // the newest one
    answers.set(r.student_id, a);
  }
  renderAnswers();
}

// the list: one row per student (学籍番号 · 名前 · チーム · stage); tap to open their answers underneath
const ansOpen = new Set();        // students whose answers are open
function renderAnswers() {
  document.querySelectorAll('#ansGradeSeg button').forEach(b => b.setAttribute('aria-pressed', Number(b.dataset.g) === ansGrade));
  document.querySelectorAll('#ansPageTabs button').forEach(b => b.setAttribute('aria-pressed', Number(b.dataset.p) === ansPage));
  const q = ansQuery.trim().toLowerCase();
  const year = students.filter(s => s.gakunen === ansGrade);
  const list = year
    .filter(s => !ansOnlyDone || sentAt(s, ansPage))                  // 入力済みのみ: sent THIS page
    .filter(s => !q || [s.student_no, s.name].some(v => (v || '').toLowerCase().includes(q)))
    .sort((a, b) => a.student_no.localeCompare(b.student_no));
  const sentN = year.filter(s => sentAt(s, ansPage)).length;
  // the 入力状況 card for this page and 学年
  $('ansStatTitle').textContent = `入力状況（${ansPage}ページ目・${ansGrade}年生）`;
  $('ansDoneN').textContent = sentN;
  $('ansAllN').textContent = year.length;
  $('ansDoneBar').style.width = (year.length ? sentN / year.length * 100 : 0) + '%';
  $('ansDoneNote').textContent = year.length ? `入力済み ${sentN}人・未入力 ${year.length - sentN}人` : '学生データがまだありません';
  // the count line only when the list is narrowed (the card above already has the totals)
  $('ansSummary').hidden = !(ansOnlyDone || q);
  $('ansSummary').textContent = `表示：${list.length}人` + (q ? `（「${ansQuery.trim()}」）` : '') + (ansOnlyDone ? '・入力済みのみ' : '');
  const box = $('ansList');
  box.replaceChildren();
  if (!list.length) {
    const p = document.createElement('p'); p.className = 'empty'; p.textContent = '該当する学生はいません。';
    box.append(p);
  }
  for (const s of list) {
    const open = ansOpen.has(s.id);
    const item = document.createElement('article');
    item.className = 'ans-item' + (open ? ' open' : '');
    const head = document.createElement('button');
    head.type = 'button';
    head.className = 'ans-head';
    head.setAttribute('aria-expanded', open);
    const no = document.createElement('span'); no.className = 'no'; no.textContent = s.student_no;
    const nm = document.createElement('span'); nm.className = 'name'; nm.textContent = s.name ?? '';
    const tm = document.createElement('span'); tm.className = 'team'; tm.textContent = s.team_name || '';
    const at = sentAt(s, ansPage);                                      // this page: 入力済み (with the date) or 未入力
    const st = document.createElement('span'); st.className = 'st ' + (at ? 'yes' : 'no');
    st.textContent = at ? `入力済み ${new Date(at).getMonth() + 1}/${new Date(at).getDate()}` : '未入力';
    const chev = document.createElement('span'); chev.className = 'chev'; chev.setAttribute('aria-hidden', 'true');
    head.append(no, nm, tm, st, chev);
    head.addEventListener('click', () => {
      if (ansOpen.has(s.id)) ansOpen.delete(s.id); else ansOpen.add(s.id);
      renderAnswers();
    });
    item.append(head);
    if (open) item.append(answerBody(s));
    box.append(item);
  }
}

// one student's answers for the selected page; the KV picture loads only for the students that are open
function answerBody(s) {
  const { p = null, r = null } = answers.get(s.id) || {};
  const body = document.createElement('div');
  body.className = 'ans-body';
  body.append(buildAnswers(p, r, ansPage));
  return body;
}
$('ansPageTabs').addEventListener('click', e => {
  const b = e.target.closest('button');
  if (!b) return;
  ansPage = Number(b.dataset.p);
  renderAnswers();
});

$('ansGradeSeg').addEventListener('click', e => {
  const b = e.target.closest('button');
  if (!b) return;
  ansGrade = Number(b.dataset.g);
  renderAnswers();
});
$('ansSearch').addEventListener('input', e => { ansQuery = e.target.value; renderAnswers(); });
$('ansOnlyDone').addEventListener('change', e => { ansOnlyDone = e.target.checked; renderAnswers(); });

/* ---------- 学生基本情報: 学年 switch → team dropdown → the students of that year / team, in 学籍番号 order ---------- */
let infoGrade = 1;
let infoTeam = '';                                      // '' = すべてのチーム
const NO_TEAM = 'チーム未定';

function teamsOf(list) {                                // [{ name, title, members }] in order of first student number
  const map = new Map();
  for (const s of list) {
    const name = s.team_name || NO_TEAM;
    if (!map.has(name)) map.set(name, { name, title: s.work_title || '', members: [] });
    const t = map.get(name);
    if (!t.title && s.work_title) t.title = s.work_title;
    t.members.push(s);
  }
  return [...map.values()];
}

function renderInfo() {
  document.querySelectorAll('#gradeSeg button').forEach(b => b.setAttribute('aria-pressed', Number(b.dataset.g) === infoGrade));
  const year = students.filter(s => s.gakunen === infoGrade);
  const teams = teamsOf(year);
  if (infoTeam && !teams.some(t => t.name === infoTeam)) infoTeam = '';

  // dropdown
  const sel = $('teamSel');
  sel.replaceChildren(new Option('すべてのチーム', ''));
  for (const t of teams) sel.append(new Option(`${t.name}（${t.members.length}人）`, t.name));
  sel.value = infoTeam;
  sel.disabled = !teams.length;

  const shown = infoTeam ? teams.filter(t => t.name === infoTeam) : teams;
  const people = shown.flatMap(t => t.members).sort((a, b) => a.student_no.localeCompare(b.student_no));
  $('infoSummary').textContent = year.length
    ? `${infoGrade}年生：${infoTeam ? infoTeam + '・' : ''}${people.length}人`
    : `${infoGrade}年生のデータはまだありません。`;

  // students, in 学籍番号 order
  const box = $('infoRows');
  box.replaceChildren();
  if (!people.length) {
    const p = document.createElement('p'); p.className = 'empty'; p.textContent = '該当する学生はいません。';
    box.append(p);
  }
  for (const s of people) {
    const row = document.createElement('div');
    row.className = 'row info-row';
    for (const [cls, v] of [['no', s.student_no], ['name', s.name], ['team', s.team_name || '—'], ['title', s.work_title || '—']]) {
      const c = document.createElement('span'); c.className = cls; c.textContent = v ?? ''; row.append(c);
    }
    box.append(row);
  }
}

$('gradeSeg').addEventListener('click', e => {
  const b = e.target.closest('button');
  if (!b) return;
  infoGrade = Number(b.dataset.g);
  infoTeam = '';
  renderInfo();
});
$('teamSel').addEventListener('change', e => { infoTeam = e.target.value; renderInfo(); });


start();

/* ---------- breadcrumbs: ホーム → the dashboard, the page name → back to the top ---------- */
$('crumbHome').addEventListener('click', e => {
  e.preventDefault();
  document.querySelector('[data-nav][data-view="dash"]').click();
});
$('crumbPage').addEventListener('click', e => {
  e.preventDefault();
  scrollTo({ top: 0, behavior: 'smooth' });
});

/* ---------- 回答一覧 → Excel: every student's answers, one row each, a sheet per 学年 ----------
   Header: 番号 / 名前 / 学年 / チーム名 / 制作物のタイトル / 入力状況 / every question / KVファイル名 / 送信日時 */
$('ansExport').addEventListener('click', async () => {
  if (!answers.size) await loadAnswers();
  const date = t => { if (!t) return ''; const d = new Date(t); return `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
  const qCols = QUESTIONS.flatMap(([, qs], k) => qs.map(([key, label]) => ({ k, key, label })));   // the exact question words (the KV column holds its file name)
  const header = ['番号', '名前', '学年', 'チーム名', '制作物のタイトル', '入力状況', ...qCols.map(c => c.label), '1ページ送信', '2ページ送信', '3ページ送信'];
  const wb = XLSX.utils.book_new();
  for (const g of [1, 2]) {
    const rows = students.filter(s => s.gakunen === g).sort((a, b) => a.student_no.localeCompare(b.student_no)).map(s => {
      const { p = null, r = null } = answers.get(s.id) || {};
      return [
        s.student_no, s.name ?? '', `${g}年`, s.team_name ?? '', s.work_title ?? '', STAGE[s.stage],
        ...qCols.map(c => (c.key === 'kv' ? (p?.kv_filename || '') : ((c.k < 2 ? p : r)?.[c.key] || ''))),
        date(p?.page1_sent_at), date(p?.page2_sent_at), date(r?.created_at),
      ];
    });
    const ws = XLSX.utils.aoa_to_sheet([header, ...rows]);
    ws['!cols'] = header.map((h, i) => ({ wch: i === 0 ? 11 : i === 1 ? 16 : i < 6 ? 14 : i >= header.length - 3 ? 16 : 40 }));
    ws['!freeze'] = { xSplit: 2, ySplit: 1 };
    XLSX.utils.book_append_sheet(wb, ws, `${g}年生`);
  }
  const d = new Date(), day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  XLSX.writeFile(wb, `回答一覧_${day}.xlsx`);
});

/* ---------- 回答一覧 → KV zip: every student's KV, folders 1年生 / 2年生, each file under the name the student uploaded ---------- */
$('kvZip').addEventListener('click', async () => {
  const btn = $('kvZip'), label = $('kvZipLabel'), note = $('kvNote');
  const say = t => { note.textContent = t; note.hidden = false; };
  btn.disabled = true;
  label.textContent = '準備中…';
  note.hidden = true;
  try {
    if (!answers.size) await loadAnswers();
    const zip = new JSZip();
    const used = { 1: new Set(), 2: new Set() };
    const jobs = [];
    let missing = 0;
    for (const s of [...students].sort((a, b) => a.student_no.localeCompare(b.student_no))) {
      const p = answers.get(s.id)?.p;
      if (!p?.kv_path || !(s.gakunen === 1 || s.gakunen === 2)) { missing++; continue; }
      // keep the student's own file name; only characters a zip / OS can't hold are swapped out
      let name = (p.kv_filename || `${s.student_no}_kv.jpg`).replace(/[\/\\:*?"<>|]/g, '_').trim() || `${s.student_no}_kv.jpg`;
      if (used[s.gakunen].has(name.toLowerCase())) {            // same name twice in one folder → add the 学籍番号
        const dot = name.lastIndexOf('.');
        name = dot > 0 ? `${name.slice(0, dot)}_${s.student_no}${name.slice(dot)}` : `${name}_${s.student_no}`;
      }
      used[s.gakunen].add(name.toLowerCase());
      jobs.push({ s, path: p.kv_path, file: `${s.gakunen}年生/${name}` });
    }
    if (!jobs.length) { say('まだKVをアップロードした学生はいません。'); return; }

    zip.folder('1年生'); zip.folder('2年生');
    let done = 0;
    const failed = [];
    const next = async () => {                                  // 4 downloads at a time
      while (jobs.length) {
        const j = jobs.shift();
        const { data, error } = await sb.storage.from('kv').download(j.path);
        if (error || !data) failed.push(j.s.student_no);
        else zip.file(j.file, data, { binary: true });
        label.textContent = `ダウンロード中… ${++done}/${total}`;
      }
    };
    const total = jobs.length;
    await Promise.all(Array.from({ length: Math.min(4, total) }, next));

    label.textContent = 'ZIPを作成中…';
    const blob = await zip.generateAsync({ type: 'blob', compression: 'STORE' });   // JPGs are already compressed
    const d = new Date(), day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `KV_${day}.zip`;
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);

    const parts = [`${total - failed.length}人分のKVをダウンロードしました。`];
    if (missing) parts.push(`${missing}人はまだKVがありません。`);
    if (failed.length) parts.push(`読み込めなかった学生：${failed.join('、')}`);
    say(parts.join(' '));
  } catch (err) {
    say('KVをダウンロードできませんでした：' + (err?.message || err));
  } finally {
    btn.disabled = false;
    label.textContent = 'KVを一括ダウンロード';
  }
});
