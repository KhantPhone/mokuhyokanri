// Loads a student list into Supabase: a login for each student (email + student number as the password)
// (the password is the 学籍番号 in capitals, e.g. 26AW0101) and their row in the students table.
// Safe to run again: existing logins are kept, rows are updated.
//
//   node --env-file=.env scripts/import-students.js <file.xlsx | file.csv> [options]
//
//   --dry            only show what would happen; nothing is changed
//   --sheet 基本     which sheet of an Excel file (default: the first)
//   --domain jec.ac.jp   used to make emails from the number when there is no メール column
//
// Columns (header row): 番号 / 学籍番号, 名前 / 氏名, and optionally メール / メールアドレス,
// チーム名, 制作物のタイトル. Rows whose first cell is 「例」 are skipped.
// Numbers are stored in lowercase (26AW0101 → 26aw0101). 学年 comes from the number:
// 25aw… → 2年, 26aw… → 1年 (counted from the school year that starts in April).
const fs = require('fs');
const path = require('path');

const URL_ = (process.env.SUPABASE_URL || '').replace(/\/+$/, '');
const KEY = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
const args = process.argv.slice(2);
const opt = name => { const i = args.indexOf('--' + name); return i >= 0 ? args[i + 1] : undefined; };
const DRY = args.includes('--dry');
const file = args.find((a, i) => !a.startsWith('--') && !(i > 0 && args[i - 1].startsWith('--') && args[i - 1] !== '--dry'));
if (!URL_ || !KEY) { console.error('SUPABASE_URL / SUPABASE_SECRET_KEY が .env にありません'); process.exit(1); }
if (!file) { console.error('使い方: node --env-file=.env scripts/import-students.js 名簿.xlsx [--dry] [--sheet 基本]'); process.exit(1); }

const H = { apikey: KEY, Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json' };

/* ---------- read the file into rows (arrays of cells) ---------- */
function readRows() {
  if (/\.xlsx?$/i.test(file)) {
    const XLSX = require(path.join(__dirname, 'node_modules', 'xlsx'));   // scripts/node_modules (npm install in scripts/)
    const wb = XLSX.readFile(file);
    const sheet = opt('sheet') || wb.SheetNames[0];
    if (!wb.Sheets[sheet]) { console.error(`シート「${sheet}」がありません（${wb.SheetNames.join(', ')}）`); process.exit(1); }
    return XLSX.utils.sheet_to_json(wb.Sheets[sheet], { header: 1, defval: '' }).map(r => r.map(v => String(v)));
  }
  const buf = fs.readFileSync(file);
  let text;
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(buf).replace(/^﻿/, ''); }
  catch { text = new TextDecoder('shift_jis').decode(buf); }
  return parseCSV(text);
}
function parseCSV(text) {
  const rows = [];
  let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') q = false;
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); cell = ''; rows.push(row); row = [];
    } else cell += c;
  }
  row.push(cell); rows.push(row);
  return rows;
}

const COLS = {
  student_no: ['番号', '学籍番号', '学生番号'],
  name:       ['名前', '氏名'],
  email:      ['メール', 'メールアドレス'],
  team_name:  ['チーム名'],
  work_title: ['制作物のタイトル', '制作物タイトル'],
};
const REQUIRED = ['student_no', 'name'];

function gakunen(no) {
  const m = /^(\d{2})/.exec(no);
  if (!m) return null;
  const now = new Date();
  const schoolYear = now.getMonth() >= 3 ? now.getFullYear() : now.getFullYear() - 1;   // April starts the year
  const g = schoolYear - (2000 + Number(m[1])) + 1;
  return g === 1 || g === 2 ? g : null;
}

/* ---------- Supabase ---------- */
async function allUsers() {
  const users = [];
  for (let page = 1; ; page++) {
    const r = await fetch(`${URL_}/auth/v1/admin/users?page=${page}&per_page=1000`, { headers: H });
    const j = await r.json();
    if (!r.ok) throw new Error('ユーザー一覧を取得できません: ' + JSON.stringify(j));
    users.push(...j.users);
    if (j.users.length < 1000) return users;
  }
}

async function main() {
  const rows = readRows().filter(r => r.some(v => v.trim()));
  const headAt = rows.findIndex(r => r.some(h => COLS.student_no.includes(h.trim())));
  if (headAt < 0) { console.error('見出し行（学籍番号）が見つかりません'); process.exit(1); }
  const head = rows[headAt].map(h => h.trim());
  const idx = {};
  for (const [k, names] of Object.entries(COLS)) idx[k] = head.findIndex(h => names.includes(h));
  for (const k of REQUIRED) if (idx[k] < 0) { console.error(`列「${COLS[k][0]}」が見つかりません`); process.exit(1); }
  const domain = opt('domain') || 'jec.ac.jp';
  if (idx.email < 0) console.log(`メール列なし → 学籍番号@${domain} を使います`);

  // the columns this file fills in (every record gets the same keys)
  const keys = ['student_no', 'name', 'email', 'gakunen', 'user_id',
    ...(idx.team_name >= 0 ? ['team_name'] : []),
    ...(idx.work_title >= 0 ? ['work_title'] : [])];

  const students = [];
  let skipped = 0;
  for (const r of rows.slice(headAt + 1)) {
    if ((r[0] || '').trim() === '例') { skipped++; continue; }
    const get = k => (idx[k] >= 0 ? (r[idx[k]] || '').trim() : '');
    const s = { student_no: get('student_no').toLowerCase(), name: get('name') };
    if (!s.student_no || !s.name) { skipped++; continue; }
    s.email = (get('email') || `${s.student_no}@${domain}`).toLowerCase();
    s.gakunen = gakunen(s.student_no);
    if (keys.includes('team_name')) s.team_name = get('team_name') || null;
    if (keys.includes('work_title')) s.work_title = get('work_title') || null;
    students.push(s);
  }

  const byEmail = new Map((await allUsers()).map(u => [u.email.toLowerCase(), u.id]));
  const willCreate = students.filter(s => !byEmail.has(s.email)).length;
  const teams = new Set(students.map(s => s.team_name).filter(Boolean));
  console.log(`学生 ${students.length}人（スキップ ${skipped}行）・チーム ${teams.size}・学年 ${[...new Set(students.map(s => s.gakunen))].join('/')}年`);
  console.log(`新しいログイン ${willCreate}・既存 ${students.length - willCreate}・保存する列: ${keys.filter(k => k !== 'user_id').join(', ')}`);
  if (DRY) { console.log('（テスト実行：何も変更していません）'); return; }

  let made = 0, failed = 0;
  const records = [];
  for (const s of students) {
    let id = byEmail.get(s.email);
    if (!id) {
      const res = await fetch(`${URL_}/auth/v1/admin/users`, {
        method: 'POST', headers: H,
        body: JSON.stringify({ email: s.email, password: s.student_no.toUpperCase(), email_confirm: true }),
      });
      const j = await res.json();
      if (!res.ok) { console.warn(`× ${s.student_no} のログインを作れませんでした:`, j.msg || j.message || JSON.stringify(j)); failed++; continue; }
      id = j.id; made++;
    }
    records.push(Object.fromEntries(keys.map(k => [k, k === 'user_id' ? id : s[k] ?? null])));
  }
  if (records.length) {
    const res = await fetch(`${URL_}/rest/v1/students?on_conflict=student_no`, {
      method: 'POST',
      headers: { ...H, Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify(records),
    });
    if (!res.ok) { console.error('students テーブルに保存できませんでした:', await res.text()); process.exit(1); }
  }
  console.log(`完了: ${records.length}人を保存（新しいログイン ${made} / 失敗 ${failed}）`);
}

main().catch(e => { console.error(e); process.exit(1); });
