/*
 * answer-key.js — the answers a new lab is filled in with.
 *
 * Staff upload them as a zip of the private ilcc-answers repository and they
 * are kept in the database (table answer_key). They are not in this
 * repository or in the image, and only staff routes read them.
 *
 * Which problems each lab asks for is in courseLabs.json, without answers.
 */
const AdmZip = require('adm-zip');
const db = require('../db');
const config = require('../config');
const criteria = require('./criteria');
const { runTestCase } = require('./grader');
const { cleanText, extOf } = require('./submissions-zip');
const { source, labs } = require('../courseLabs.json');

const EXTS = new Set(['a', 'bin', 'hex', 'txt', 'c']);
const bad = (msg, status = 400) => Object.assign(new Error(msg), { status });

const q = {
  answers: db.prepare('SELECT ext, text FROM answer_key WHERE ref = ?'),
  put: db.prepare(`INSERT INTO answer_key (ref, ext, text, updated_by_email) VALUES (@ref, @ext, @text, @by)
    ON CONFLICT(ref, ext) DO UPDATE SET text = excluded.text, updated_by_email = excluded.updated_by_email, updated_at = datetime('now')`),
  status: db.prepare('SELECT COUNT(*) AS files, MAX(updated_at) AS updated_at FROM answer_key'),
  titles: db.prepare('SELECT title FROM assignments WHERE term = ? OR due_at > ?'),
};

const labNumber = (title) => Number(/\blab\s*#?\s*0*(\d{1,2})\b/i.exec(title || '')?.[1] ?? 0);

/*
 * What a file of the key answers, from its name and the folder it is in:
 *   textbook/ch04/c0401.a → c0401        Chapter3/q12.a     → ch3/q12
 *   c-practice/q1.c       → practice/q1  labs/lab12/q1.txt  → lab12/q1
 */
function refOf(path) {
  const dirs = path.split('/').filter(Boolean);
  const name = criteria.stem(dirs.pop());
  if (/^(?:c|ex)\d{4}[a-z]?$/.test(name)) return name;
  const n = /^(?:q|problem)[ _-]*0*(\d{1,2})$/.exec(name)?.[1];
  if (!n) return null;
  for (const dir of dirs.reverse()) {
    if (/c[ _-]?practice/i.test(dir)) return `practice/q${n}`;
    const m = /^(ch|lab)[a-z]*[ _-]*0*(\d{1,2})$/i.exec(dir);
    if (m) return `${m[1].toLowerCase()}${m[2]}/q${n}`;
  }
  return null;
}

/* Where the key would have the answer to a question: what its title names, or its number in this lab. */
function refsFor({ title, number }, lab) {
  const t = String(title || '').trim();
  const [id] = criteria.bookIds(t);
  if (id) return [id];                                                       // "c0401", "Ch11 Q3 (c1102)"
  const practice = /\bpractice\D*0*(\d{1,2})\b/i.exec(t);
  if (practice) return [`practice/q${practice[1]}`];                         // "C practice 1"
  const refs = [`lab${labNumber(lab.title)}/q${number}`];
  const m = /\bch(?:apter)?\W*0*(\d{1,2})\D+0*(\d{1,2})\b/i.exec(t);
  if (m) refs.push(`ch${m[1]}/q${m[2]}`);                                    // "Ch3 Q12"
  else if (!t || /^q\d+$/i.test(t)) refs.push(`ch${lab.chapter}/q${number}`); // question 12 of a chapter 3 lab
  return refs;
}

/*
 * Add a zip's answers to the key. An answer to the same thing is replaced and
 * the rest stays, so one lab's solutions can be added on their own.
 */
function load(buffer, by) {
  const found = new Map();
  try {
    for (const e of new AdmZip(buffer).getEntries()) {
      const ext = extOf(e.entryName);
      const ref = refOf(e.entryName);
      if (e.isDirectory || !ref || !EXTS.has(ext) || /(^|\/)__MACOSX\//.test(e.entryName) || e.header.size > config.maxCodeBytes) continue;
      const text = cleanText(e.getData());
      /* A template nobody filled in is not an answer. */
      if (criteria.RUNNABLE.has(ext) ? criteria.codeLines(text).length : text.trim()) found.set(`${ref}.${ext}`, { ref, ext, text, by });
    }
  } catch { throw bad('This file is not a zip, or it is damaged.'); }
  if (!found.size) throw bad('No answers were found in this zip. Upload the zip of the ilcc-answers repository, or solutions named like c0401.a or Chapter3/q12.a.');
  db.transaction(() => { for (const row of found.values()) q.put.run(row); })();
  return { added: found.size, ...status() };
}
const status = () => q.status.get();

/*
 * The answer to each question of a lab, null where the key has none.
 *   lab: { title, chapter }, questions: [{ title, number, kind, input }]
 *   → [{ key_text, testCases }]
 * A program translated from the book prints exactly what the C program does,
 * so its expected output is made here by running the key. For other problems
 * students word their output themselves: only with an `input` line is there
 * something to compare.
 */
async function answersFor(lab, questions) {
  const out = [];
  for (const question of questions) {
    const written = question.kind === 'written';
    const order = written ? ['txt', 'c', 'a', 'bin', 'hex'] : ['a', 'bin', 'hex'];
    let hit = null; let ref;
    for (ref of refsFor(question, lab)) {
      const rows = q.answers.all(ref);
      hit = order.map((ext) => rows.find((r) => r.ext === ext)).find(Boolean);
      if (hit) break;
    }
    if (!hit) { out.push(null); continue; }
    const testCases = [];
    if (!written && (question.input != null || !ref.includes('/'))) {
      const stdin = String(question.input ?? '');
      const r = await runTestCase(hit.text, stdin, { ext: hit.ext });
      if (!r.error && !r.inputExhausted) testCases.push({ name: 'output', stdin, expected_stdout: r.stdout });
    }
    out.push({ key_text: hit.text, testCases });
  }
  return out;
}

/* The lab a new assignment opens with: the one after the last lab made this term, else one that was skipped. Null when all are made. */
function nextLab() {
  const made = q.titles.all(criteria.termOf(null, config.courseTimeZone), new Date().toISOString()).map((a) => labNumber(a.title));
  const left = labs.filter((l) => !made.includes(labNumber(l.title)));
  return (left.find((l) => labNumber(l.title) > Math.max(0, ...made)) ?? left[0])?.title ?? null;
}

module.exports = { source, labs, nextLab, status, load, answersFor, refOf };
