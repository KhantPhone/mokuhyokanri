// 入力 (ワークショップ 1–3), used by two kinds of page:
//   /students/entry/        the three tabs. Only the next page not sent yet can be opened; sent pages are locked.
//   /students/entry/1/ 2/ 3/ one page of questions (<body data-page="N">). 送信 → a message → back to the tabs.
//   page 1 + 2 → site_profiles (one row per student), page 3 → reflections. The KV goes to storage "kv".
// Answers are kept as a draft on this phone while typing, so a refresh or a bad connection loses nothing.
const $ = id => document.getElementById(id);

// PAGES (the questions) comes from /assets/questions.js

let me = null;          // the student's row (id, student_no, name, gakunen)
let profile = null;     // their site_profiles row (pages 1 + 2), or null
let sentPage3 = false;  // page 3 is sent once (for now)
const page = Number(document.body.dataset.page) || 0;   // 1–3 on a question page, 0 on the tabs page
let kvFile = null;      // a newly chosen KV, uploaded on 送信
const HUB = '/students/entry/';

/* ---------- start ---------- */
async function start() {
  const { data: { session } } = await sb.auth.getSession();
  if (!session) { await sb.auth.signOut({ scope: 'local' }); return location.replace('/'); }
  const [role, mine] = await Promise.all([
    myRole(),
    sb.from('students').select('id, student_no, name, gakunen').eq('user_id', session.user.id).maybeSingle(),
  ]);
  if (role === 'admin') return location.replace('/admin/');
  me = mine.data;
  if (mine.error || !me) { document.documentElement.classList.remove('booting'); $('missingView').hidden = false; return; }

  const [p, r] = await Promise.all([
    sb.from('site_profiles').select('*').eq('student_id', me.id).maybeSingle(),
    sb.from('reflections').select('id', { count: 'exact', head: true }).eq('student_id', me.id),
  ]);
  profile = p.data || null;
  sentPage3 = (r.count || 0) > 0;
  if (page && nextPage() !== page) return location.replace(HUB);   // sent already, or an earlier page isn't sent yet
  document.documentElement.classList.remove('booting');
  $('pageView').hidden = false;
  if (page) showForm(); else showTabs();
}

// the one page that can be filled in now: the first not sent yet (0 = all three sent)
function nextPage() {
  if (!profile?.page1_sent_at) return 1;
  if (!profile?.page2_sent_at) return 2;
  if (!sentPage3) return 3;
  return 0;
}
const pageSent = n => (n === 1 ? !!profile?.page1_sent_at : n === 2 ? !!profile?.page2_sent_at : sentPage3);

/* ---------- the tabs page ---------- */
const CHECK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5.5 12.5l4.2 4.2L18.5 7.8"/></svg>';
const CHEV = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg>';
function showTabs() {
  const open = nextPage();
  $('doneView').hidden = open !== 0;
  $('tabs').hidden = open === 0;                   // all three sent: only the 完了 card
  $('tabs').replaceChildren(...[1, 2, 3].map(n => {
    const sent = pageSent(n), canGo = n === open;
    const li = document.createElement('li');
    const tab = document.createElement(canGo ? 'a' : 'div');
    tab.className = 'tab ' + (sent ? 'sent' : canGo ? 'open' : 'locked');
    if (canGo) tab.href = `${HUB}${n}/`;
    else tab.setAttribute('aria-disabled', 'true');
    tab.innerHTML = `
      <span class="tab-num">${sent ? CHECK : n}</span>
      <span class="tab-main"><b class="tab-title"></b><span class="tab-count">${PAGES[n].fields.length}問</span></span>
      <span class="tab-status">${sent ? '入力済み' : '未入力'}</span>
      ${canGo ? `<span class="tab-chev">${CHEV}</span>` : ''}`;
    tab.querySelector('.tab-title').textContent = PAGES[n].title;
    li.append(tab);
    return li;
  }));
}

/* ---------- a question page ---------- */
function showForm() {
  const P = PAGES[page];
  $('formTitle').textContent = `${page}. ${P.title}`;
  $('formLead').textContent = P.lead;
  $('fields').replaceChildren(...P.fields.map(renderField));
  $('sendBtn').textContent = '送信';
  restoreValues(page);
}

function renderField(f) {
  const wrap = document.createElement('div');
  wrap.className = 'q';
  wrap.dataset.key = f.key;
  const label = document.createElement('label');
  label.className = 'q-label';
  label.htmlFor = 'f_' + f.key;
  label.textContent = f.q;
  const req = document.createElement('span'); req.className = 'req'; req.textContent = '必須';
  label.append(req);
  wrap.append(label);
  if (f.note) {
    const note = document.createElement('p'); note.className = 'q-note'; note.textContent = f.note;
    wrap.append(note);
  }
  if (f.type === 'kv') {
    wrap.append(renderKv(f));
  } else if (f.type === 'choice') {
    label.htmlFor = 'f_' + f.key + '_0';
    wrap.append(renderChoice(f, wrap));
  } else {
    const input = f.type === 'short' ? document.createElement('input') : document.createElement('textarea');
    input.id = 'f_' + f.key;
    input.name = f.key;
    if (f.type === 'short') input.type = 'text'; else input.rows = 5;
    input.placeholder = f.ex || '';
    const count = document.createElement('p'); count.className = 'q-count';
    const upd = () => { count.textContent = `${[...input.value].length}文字`; };
    input.addEventListener('input', () => { upd(); wrap.classList.remove('bad'); saveDraft(); });
    input._upd = upd;
    wrap.append(input, count);
  }
  const err = document.createElement('p'); err.className = 'q-err'; err.textContent = '入力してください';
  wrap.append(err);
  return wrap;
}

function renderKv(f) {
  const box = document.createElement('div');
  box.className = 'kv';
  box.innerHTML = `
    <label class="kv-pick" for="f_kv">
      <input type="file" id="f_kv" accept=".jpg,.jpeg,image/jpeg">
      <span class="kv-btn"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 16V4"/><path d="M7.5 8.5L12 4l4.5 4.5"/><path d="M5 20h14"/></svg>画像を選択（JPG）</span>
    </label>
    <div class="kv-preview" hidden><img alt="選択したKVのプレビュー"><p class="kv-name"></p></div>
    <p class="kv-warn" hidden></p>
    <p class="kv-bad" hidden></p>
    <div class="kv-progress" hidden><i></i><span>0%</span></div>`;
  const input = box.querySelector('input');
  input.addEventListener('change', () => pickKv(input.files[0], box));
  return box;
}

// JPG only (error); a size other than 1920×1080 is only a gentle warning
async function pickKv(file, box) {
  const bad = box.querySelector('.kv-bad'), warn = box.querySelector('.kv-warn'), pre = box.querySelector('.kv-preview');
  bad.hidden = warn.hidden = true;
  box.closest('.q').classList.remove('bad');
  if (!file) return;
  const isJpg = file.type === 'image/jpeg' || /\.jpe?g$/i.test(file.name);
  if (!isJpg) {
    kvFile = null;
    box.querySelector('input').value = '';
    bad.textContent = 'JPG形式の画像を選択してください。';
    bad.hidden = false;
    return;
  }
  kvFile = file;
  const url = URL.createObjectURL(file);
  const img = pre.querySelector('img');
  img.onload = () => {
    if (img.naturalWidth !== 1920 || img.naturalHeight !== 1080) {
      warn.textContent = `推奨サイズ（1920×1080px）と異なります（${img.naturalWidth}×${img.naturalHeight}px）。このまま提出できます。`;
      warn.hidden = false;
    }
  };
  img.src = url;
  pre.querySelector('.kv-name').textContent = `${file.name}（${(file.size / 1024 / 1024).toFixed(1)}MB）`;
  pre.hidden = false;
}

/* ---------- a radio question (like Google Forms): pick one; その他 opens a box to type freely ---------- */
// the answer saved is just the text: the option picked, or what was typed after その他
function renderChoice(f, wrap) {
  const box = document.createElement('div');
  box.className = 'choices';
  box.setAttribute('role', 'radiogroup');
  const radio = (value, text, id) => {
    const l = document.createElement('label'); l.className = 'choice';
    const r = document.createElement('input'); r.type = 'radio'; r.name = 'f_' + f.key; r.value = value; r.id = id;
    const t = document.createElement('span'); t.textContent = text;
    l.append(r, t);
    return l;
  };
  f.options.forEach((o, i) => box.append(radio(o, o, 'f_' + f.key + '_' + i)));
  const otherRow = document.createElement('div'); otherRow.className = 'choice-other';
  otherRow.append(radio('__other', f.other, 'f_' + f.key + '_other'));
  const free = document.createElement('input');
  free.type = 'text'; free.id = 'f_' + f.key + '_free'; free.className = 'other-input';
  free.placeholder = '職種を入力してください'; free.hidden = true; free.setAttribute('aria-label', f.other + 'の職種');
  otherRow.append(free);
  box.append(otherRow);
  box.addEventListener('change', e => {
    if (e.target.type !== 'radio') return;
    free.hidden = !otherPicked(f);
    if (!free.hidden) free.focus();
    wrap.classList.remove('bad');
    saveDraft();
  });
  free.addEventListener('input', () => { wrap.classList.remove('bad'); saveDraft(); });
  return box;
}
const otherPicked = f => !!document.querySelector(`input[name="f_${f.key}"][value="__other"]:checked`);
function getChoice(f) {
  const r = document.querySelector(`input[name="f_${f.key}"]:checked`);
  if (!r) return '';
  return r.value === '__other' ? $('f_' + f.key + '_free').value : r.value;
}
// a listed option → tick it; any other text (or その他 picked in the draft) → その他 + the text in the box
function setChoice(f, v, other) {
  const free = $('f_' + f.key + '_free');
  const listed = f.options.indexOf(v);
  if (listed >= 0 && !other) $('f_' + f.key + '_' + listed).checked = true;
  else if (v || other) { $('f_' + f.key + '_other').checked = true; free.value = v; }
  free.hidden = !otherPicked(f);
}

/* ---------- values: saved answers, then the draft on this phone on top ---------- */
const draftKey = n => `mk-draft-${me.student_no}-p${n}`;
function restoreValues(n) {
  let draft = {};
  try { draft = JSON.parse(localStorage.getItem(draftKey(n)) || '{}'); } catch {}
  for (const f of PAGES[n].fields) {
    if (f.type === 'kv') {
      if (profile?.kv_path) showSavedKv();
      continue;
    }
    if (f.type === 'choice') {
      setChoice(f, draft[f.key] || (n < 3 ? profile?.[f.key] ?? '' : ''), draft[f.key + '__other']);
      continue;
    }
    const el = $('f_' + f.key);
    // a draft only wins when it has text (an empty draft must not hide the saved answer)
    el.value = draft[f.key] || (n < 3 ? profile?.[f.key] ?? '' : '');
    el._upd();
  }
}
let draftTimer;
function saveDraft() {
  clearTimeout(draftTimer);
  draftTimer = setTimeout(() => {
    const v = {};
    for (const f of PAGES[page].fields) {
      if (f.type === 'kv') continue;
      if (f.type === 'choice') { v[f.key] = getChoice(f); v[f.key + '__other'] = otherPicked(f); }
      else v[f.key] = $('f_' + f.key).value;
    }
    try { localStorage.setItem(draftKey(page), JSON.stringify(v)); } catch {}
  }, 300);
}

// the KV already sent: show it (a short-lived private link) with its file name
async function showSavedKv() {
  const box = document.querySelector('.kv');
  if (!box) return;
  const pre = box.querySelector('.kv-preview');
  pre.querySelector('.kv-name').textContent = `提出済み：${profile.kv_filename || 'kv.jpg'}（選び直すと差し替えます）`;
  pre.hidden = false;
  const { data } = await sb.storage.from('kv').createSignedUrl(profile.kv_path, 600);
  if (data?.signedUrl && !kvFile) pre.querySelector('img').src = data.signedUrl;
}

/* ---------- 送信 ---------- */
$('entryForm')?.addEventListener('submit', async e => {      // (only the question pages have the form)
  e.preventDefault();
  $('formError').hidden = true;
  const P = PAGES[page];
  const values = {};
  let firstBad = null;
  for (const f of P.fields) {
    const wrap = document.querySelector(`.q[data-key="${f.key}"]`);
    let ok;
    if (f.type === 'kv') ok = !!kvFile || !!profile?.kv_path;
    else { values[f.key] = (f.type === 'choice' ? getChoice(f) : $('f_' + f.key).value).trim(); ok = !!values[f.key]; }
    wrap.classList.toggle('bad', !ok);
    if (!ok && !firstBad) firstBad = wrap;
  }
  if (firstBad) {
    $('formError').textContent = '未入力の項目があります。';
    $('formError').hidden = false;
    firstBad.scrollIntoView({ behavior: 'smooth', block: 'center' });
    return;
  }

  $('sendBtn').disabled = true;
  pageLoading(true);
  try {
    if (page === 3) {
      await retry(() => sb.from('reflections').insert({ student_id: me.id, ...values }));
      sentPage3 = true;
    } else {
      const row = { student_id: me.id, ...values, updated_at: new Date().toISOString() };
      if (page === 2 && kvFile) {
        const path = `${me.student_no}/kv.jpg`;
        await uploadKv(path, kvFile);
        row.kv_path = path;
        row.kv_filename = kvFile.name;
      }
      row[page === 1 ? 'page1_sent_at' : 'page2_sent_at'] = new Date().toISOString();
      const { data } = await retry(() => sb.from('site_profiles').upsert(row, { onConflict: 'student_id' }).select().single());
      profile = data;
    }
    try { localStorage.removeItem(draftKey(page)); } catch {}
    pageLoading(false);
    await confirmBox({
      title: page === 3 ? 'すべての入力が終わりました！' : `${page}ページ目の入力が終わりました`,
      text: page === 3 ? 'ご協力ありがとうございました。' : '続けて、次のページを入力してください。',
      ok: 'OK', cancel: null,
    });
    location.replace(HUB);                         // back to the three tabs
  } catch (err) {
    console.error(err);
    pageLoading(false);
    $('sendBtn').disabled = false;
    $('formError').textContent = '送信できませんでした。通信状況を確認して、もう一度「送信」を押してください。（入力した内容は残っています）';
    $('formError').hidden = false;
  }
});

// a database call, tried up to 3 times (slow / dropping Wi-Fi)
async function retry(fn) {
  let last;
  for (let i = 0; i < 3; i++) {
    const res = await fn();
    if (!res.error) return res;
    last = res.error;
    if (res.error.code && res.error.code !== 'PGRST301' && !/fetch|network/i.test(res.error.message || '')) break;   // a real error: don't repeat
    await new Promise(r => setTimeout(r, 1200 * (i + 1)));
  }
  throw last;
}

// the KV upload, full quality, with a progress bar; tried up to 3 times
async function uploadKv(path, file) {
  const bar = document.querySelector('.kv-progress');
  bar.hidden = false;
  const { data: { session } } = await sb.auth.getSession();
  const url = `${SUPABASE_URL}/storage/v1/object/kv/${path.split('/').map(encodeURIComponent).join('/')}`;
  let lastErr;
  for (let i = 0; i < 3; i++) {
    try {
      await new Promise((ok, no) => {
        const x = new XMLHttpRequest();
        x.open('POST', url);
        x.setRequestHeader('Authorization', 'Bearer ' + session.access_token);
        x.setRequestHeader('apikey', SUPABASE_KEY);
        x.setRequestHeader('x-upsert', 'true');
        x.setRequestHeader('Content-Type', 'image/jpeg');
        x.upload.onprogress = ev => {
          if (!ev.lengthComputable) return;
          const p = Math.round(ev.loaded / ev.total * 100);
          bar.querySelector('i').style.width = p + '%';
          bar.querySelector('span').textContent = p + '%';
        };
        x.onload = () => (x.status >= 200 && x.status < 300 ? ok() : no(new Error('upload ' + x.status + ' ' + x.responseText)));
        x.onerror = () => no(new Error('network'));
        x.send(file);
      });
      return;
    } catch (e) {
      lastErr = e;
      if (!/network|5\d\d/.test(e.message)) break;
      await new Promise(r => setTimeout(r, 1500 * (i + 1)));
    }
  }
  throw lastErr;
}

/* ---------- menu, logout ---------- */
function openMenu() { document.body.classList.add('menu-open'); $('menuBtn').setAttribute('aria-expanded', 'true'); }
function closeMenu() { document.body.classList.remove('menu-open'); $('menuBtn').setAttribute('aria-expanded', 'false'); }
$('menuBtn').addEventListener('click', () => document.body.classList.contains('menu-open') ? closeMenu() : openMenu());
$('scrim').addEventListener('click', closeMenu);
async function logout() { await logOut(); location.replace('/'); }
$('logoutBtn').addEventListener('click', async () => {
  closeMenu();
  if (await confirmBox({ title: 'ログアウトしますか？', text: '入力途中の内容は、この端末に下書きとして残ります。', ok: 'ログアウト' })) logout();
});
$('missingLogout').addEventListener('click', logout);

start();
