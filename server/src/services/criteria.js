/*
 * criteria.js — the lab grading policy, as pure functions (no database, no I/O).
 *
 *   Attempt is credit. Points come off only for
 *     • a required question that was not attempted   (−2 each by default)
 *     • lateness, counted in FULL days               (−2 per day by default)
 *     • handing in nothing                           (score 0)
 *   and the total never goes below 0. Whether an answer is RIGHT never changes
 *   the score — it only goes into the comment, so the student learns what
 *   went wrong.
 *
 * Anything that needs a person's judgement (a PDF the grader can't read, the
 * neighbouring problem answered, a file that matches the key …) is returned
 * as a review case instead of being decided silently.
 */

const DAY = 86400000;

/* ---------- time, in the course's time zone ---------- */

const formatters = new Map();
function fmt(timeZone, key, options) {
  const k = `${timeZone}|${key}`;
  if (!formatters.has(k)) formatters.set(k, new Intl.DateTimeFormat('en-US', { timeZone, ...options }));
  return formatters.get(k);
}

/* The wall clock at `date` in `timeZone`, read as if it were UTC, so that
   calendar arithmetic ("how many days after 11:59 PM?") ignores DST shifts. */
function wallClock(date, timeZone) {
  const p = {};
  const f = fmt(timeZone, 'parts', { hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' });
  for (const x of f.formatToParts(date)) if (x.type !== 'literal') p[x.type] = Number(x.value);
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
}

/* A wall-clock time in `timeZone` → the instant it names. */
function zonedTime({ y, m, d, hh = 0, mm = 0 }, timeZone) {
  const naive = Date.UTC(y, m - 1, d, hh, mm);
  let t = naive;
  for (let i = 0; i < 2; i++) t = naive - (wallClock(new Date(t), timeZone) - t);
  return new Date(t);
}

/* What a <input type="datetime-local"> holds, read as a time in the course's zone: "2026-09-30T23:59" → that instant. */
function fromLocalInput(text, timeZone) {
  const m = /^(\d{4})-(\d\d)-(\d\d)[T ](\d\d):(\d\d)/.exec(String(text || ''));
  if (!m) return null;
  const [y, mo, d, hh, mm] = m.slice(1).map(Number);
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || hh > 23 || mm > 59) return null;
  return zonedTime({ y, m: mo, d, hh, mm }, timeZone);
}
/* …and back: an instant → "2026-09-30T23:59" on the course's clock. */
function toLocalInput(iso, timeZone) {
  const d = new Date(iso);
  if (!iso || Number.isNaN(d.getTime())) return null;
  return new Date(wallClock(d, timeZone)).toISOString().slice(0, 16);
}

/*
 * Whole days past the deadline. Less than a day late is not late:
 * due Oct 7 11:59 PM → Oct 8 12:20 AM is 0, Oct 9 12:15 AM is 1.
 */
function fullDaysLate(turnedInAt, dueAt, timeZone) {
  if (!turnedInAt || !dueAt) return 0;
  const s = new Date(turnedInAt); const d = new Date(dueAt);
  if (Number.isNaN(s.getTime()) || Number.isNaN(d.getTime()) || s <= d) return 0;
  return Math.floor((wallClock(s, timeZone) - wallClock(d, timeZone)) / DAY);
}

const plainSpaces = (s) => s.replace(/[\u00a0\u202f]/g, ' ');
/* "Oct 7" */
const fmtDay = (iso, timeZone) => plainSpaces(fmt(timeZone, 'day', { month: 'short', day: 'numeric' }).format(new Date(iso)));
/* "Oct 9, 12:15 AM" */
const fmtMoment = (iso, timeZone) => `${fmtDay(iso, timeZone)}, ${plainSpaces(fmt(timeZone, 'time', { hour: 'numeric', minute: '2-digit', hour12: true }).format(new Date(iso)))}`;

/* Which class list an assignment belongs to: "Fall 2026". */
function termOf(iso, timeZone) {
  const d = iso ? new Date(iso) : new Date();
  const w = new Date(wallClock(Number.isNaN(d.getTime()) ? new Date() : d, timeZone));
  const m = w.getUTCMonth() + 1;
  return `${m <= 5 ? 'Spring' : m <= 8 ? 'Summer' : 'Fall'} ${w.getUTCFullYear()}`;
}

/* ---------- reading a file: is there real work in it? ---------- */

const MNEMONICS = new Set(('add sub mul div rem and or xor not cmp mov mvi mvr ld st ldr str lea cea push pop ret jmp bl blr jsr jsrr call '
  + 'br brz bre brnz brne brn brp brlt brgt brc brb bral halt nl dout udout hout aout sout din hin ain sin m r s bp sext srl sra sll rol ror').split(' '));
const DIRECTIVE = /^\.(word|zero|blkw|space|string|asciz|stringz|fill|start|global|globl|extern|org|orig)\b/;

const RUNNABLE = new Set(['a', 'bin', 'hex']);
const C_SOURCE = new Set(['c', 'cpp', 'cc', 'h', 'hpp']);
const ASSEMBLED = new Set(['e', 'o']);

const lines = (text) => String(text ?? '').replace(/\r\n?/g, '\n').split('\n');
/* Drop a ';' comment (but not a ';' inside quotes) and surrounding space. */
function stripComment(line) {
  let quote = null;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quote) { if (c === '\\') i++; else if (c === quote) quote = null; }
    else if (c === '"' || c === "'") quote = c;
    else if (c === ';') return line.slice(0, i).trim();
  }
  return line.trim();
}
/* Lines that carry something other than a comment. */
const codeLines = (text) => lines(text).map(stripComment).filter(Boolean);
/* Lines that are recognisably LCC: [label:] mnemonic|directive … */
function lccLines(text) {
  return codeLines(text).filter((l) => {
    const rest = l.replace(/^[A-Za-z_@$][\w@$]*:\s*/, '');
    if (!rest) return false;
    const word = rest.split(/[\s,]+/)[0].toLowerCase();
    return MNEMONICS.has(word) || DIRECTIVE.test(word);
  });
}
/* Machine-code words in a hand-written .bin / .hex file. */
function machineWords(text, ext) {
  const word = ext === 'hex' ? /^[0-9a-f]{4}$/i : /^[01]{16}$/;
  return codeLines(text).map((l) => l.replace(/\s+/g, '')).filter((l) => word.test(l));
}

const labelOf = (question) => String(question.title || '').trim() || `Q${question.number}`;
const dotExt = (file) => (file.ext ? `.${file.ext}` : 'file');
const hasBytes = (file) => (file.is_text ? String(file.content_text ?? '').trim().length > 0 : (file.size ?? 0) > 0);

/* Is this question mentioned inside a document? Used for labs where one file answers everything. */
function mentions(text, question) {
  const t = String(text ?? '').toLowerCase();
  const squashed = t.replace(/[^a-z0-9]+/g, '');
  for (const p of explicitPatterns(question)) if (!FILE_NAME.test(p) && containsId(squashed, p)) return true;
  const n = question.number;
  if (n == null) return false;
  const tagged = new RegExp(`(?:^|[^a-z0-9])(?:q|ques|question|prob|problem|p|ex|exercise|number|no|#)\\s*[.:#-]?\\s*0*${n}(?![0-9])`, 'm');
  const leading = new RegExp(`^\\s*\\(?0*${n}\\s*[.):\\-]`, 'm');
  return tagged.test(t) || leading.test(t);
}

/*
 * Did the student attempt this question?
 *   question: { number, title, kind, patterns }
 *   file:     the file mapped to it, or null — { name, ext, is_text, content_text, size }
 *   docs:     every other document in the submission — { name, ext, readable, text, setAside }
 * → { attempted: true | false | null (can't tell), reason (why, for the TA), note (for the comment), flags: [{ code, text, decide }] }
 */
function evidence(question, file, docs = []) {
  const label = labelOf(question);
  const out = { attempted: false, reason: '', note: '', flags: [] };
  /* `same`: what this says apart from the question's name, so the same thing about five questions is listed once. */
  const cantTell = (text, same) => { out.attempted = null; out.flags.push({ code: 'check', text, decide: true, ...same }); return out; };

  if (question.kind === 'written') {
    if (file) {
      if (!hasBytes(file)) { out.reason = `${file.name} is empty`; return out; }
      out.attempted = true;
      return out;
    }
    /* Programs are not where written answers live; look in the documents. */
    const papers = docs.filter((d) => !RUNNABLE.has(d.ext));
    const where = papers.find((d) => nameCovers(d.name, question) || (d.readable && mentions(d.text, question)));
    if (where) { out.attempted = true; out.reason = `an answer was found in ${where.name}`; return out; }
    const unread = papers.filter((d) => !d.readable);
    if (unread.length) return cantTell(`${label}: the answer may be in ${listOf(unread.map((d) => d.name))}, which the autograder cannot read`, { why: 'unread', files: listOf(unread.map((d) => d.name)) });
    const read = papers.filter((d) => d.readable && String(d.text).trim());
    if (read.length) return cantTell(`${label}: no answer labelled ${label} was found in ${listOf(read.map((d) => d.name))}`, { why: 'unlabelled', files: listOf(read.map((d) => d.name)) });
    return out;
  }

  /* An LCC program. */
  if (!file) {
    const shared = docs.find((d) => RUNNABLE.has(d.ext) && !d.setAside && nameCovers(d.name, question));
    if (shared) return cantTell(`${label}: ${shared.name} is named for more than one question, so ${label} may be inside it`);
    return out;
  }
  const ext = file.ext || '';
  if (ext === 'a') {
    const n = codeLines(file.content_text).length;
    if (!n) { out.reason = `${file.name} has no code in it`; return out; }
    out.attempted = true;
    if (n < 3) out.flags.push({ code: 'tiny', text: `${label}: ${file.name} has only ${n} line${n === 1 ? '' : 's'} of code` });
    return out;
  }
  if (ext === 'bin' || ext === 'hex') {
    if (!file.is_text) { out.attempted = true; out.note = `${label} was uploaded as an assembled file named ${dotExt(file)}, not hand-written machine code`; return out; }
    if (!machineWords(file.content_text, ext).length && !codeLines(file.content_text).length) { out.reason = `${file.name} is empty`; return out; }
    out.attempted = true;
    return out;
  }
  if (ASSEMBLED.has(ext)) {
    if (!(file.size > 0)) { out.reason = `${file.name} is empty`; return out; }
    out.attempted = true;
    out.note = `${label} was uploaded as the assembled ${dotExt(file)} file, so the source could not be checked`;
    return out;
  }
  if (C_SOURCE.has(ext)) {
    out.reason = `only the C file ${file.name} was submitted`;
    out.flags.push({ code: 'c_only', text: `${label}: only C source (${file.name}) was submitted, no translation` });
    return out;
  }
  if (file.is_text) {
    if (lccLines(file.content_text).length >= 3) {
      out.attempted = true;
      out.note = `${label} was submitted as a ${dotExt(file)} file instead of a .a file`;
      return out;
    }
    if (!hasBytes(file)) { out.reason = `${file.name} is empty`; return out; }
    return cantTell(`${label}: ${file.name} does not look like LCC code`);
  }
  if (!hasBytes(file)) { out.reason = `${file.name} is empty`; return out; }
  return cantTell(`${label}: ${file.name} cannot be read by the autograder`);
}

function listOf(names) {
  const n = [...new Set(names)];
  if (n.length <= 1) return n[0] || '';
  if (n.length > 3) return `${n.slice(0, 3).join(', ')} and ${n.length - 3} more`;
  return `${n.slice(0, -1).join(', ')} and ${n[n.length - 1]}`;
}
const allOf = (names) => (names.length <= 1 ? names[0] || '' : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`);

/*
 * One unreadable PDF holding all five answers would be five cases saying the
 * same thing. Cases that differ only in the question are listed once, for all
 * of those questions (each question keeps its own flag for the TA's call).
 */
function mergeSame(review) {
  const out = [];
  const groups = new Map();
  for (const { why, files, label, ...c } of review) {
    if (!why) { out.push(c); continue; }
    const key = `${c.code}|${why}|${files}`;
    const g = groups.get(key);
    if (g) { g.labels.push(label); g.ids.push(c.questionId); continue; }
    groups.set(key, { entry: c, why, files, labels: [label], ids: [c.questionId] });
    out.push(c);
  }
  for (const g of groups.values()) {
    if (g.labels.length < 2) continue;
    delete g.entry.questionId;
    g.entry.questionIds = g.ids;
    g.entry.text = g.why === 'unread'
      ? `${allOf(g.labels)}: the answers may be in ${g.files}, which the autograder cannot read`
      : `${allOf(g.labels)}: no answers with these labels were found in ${g.files}`;
  }
  return out;
}

/* ---------- file names → questions ---------- */

/* "C0401 (1).a" → "c0401": lower case, no extension, no "(1)" / " - Copy". */
function stem(name) {
  return String(name).replace(/\.[A-Za-z0-9]+$/, '').toLowerCase().replace(/\s*\(\d+\)\s*$/, '').replace(/\s*-\s*copy\s*$/, '').trim();
}
const squash = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '');
/* Textbook program ids in a string: "lab5_c0401" → ["c0401"]. */
const bookIds = (s) => squash(s).match(/(?:c|ex)\d{4}(?!\d)/g) || [];

/* `id` occurs in `hay` (both squashed) and is not just the start of a longer number: c0401 is not in c04011. */
function containsId(hay, id) {
  const p = squash(id);
  if (!p) return false;
  for (let i = hay.indexOf(p); i !== -1; i = hay.indexOf(p, i + 1)) {
    const next = hay[i + p.length];
    const prev = hay[i - 1];
    const digitAfter = /\d/.test(p[p.length - 1]) && next !== undefined && /\d/.test(next);
    const digitBefore = /\d/.test(p[0]) && prev !== undefined && /\d/.test(prev);
    if (!digitAfter && !digitBefore) return true;
  }
  return false;
}

/* Question numbers a file name claims: "ch3q24-25" → [24, 25], "lab4 q5, q12" → [5, 12]. */
function numbersIn(name) {
  const s = stem(name);
  const m = s.match(/(?:q|ques|question|p|prob|problem|part|ex|exercise|#)\s*[_.\- ]?\s*0*(\d{1,2})((?:\s*(?:-|,|&|_|\+|and|to)\s*(?:q|p)?\s*0*\d{1,2})*)(?!\d)/);
  if (!m) return [];
  const rest = [...m[2].matchAll(/\d{1,2}/g)].map((x) => Number(x[0]));
  const first = Number(m[1]);
  if (rest.length === 1 && /-|to/.test(m[2]) && rest[0] > first && rest[0] - first <= 6) {
    return Array.from({ length: rest[0] - first + 1 }, (_, i) => first + i);
  }
  return [first, ...rest];
}
/* A pattern can be a whole file name: "q1.c" is only a C file with q1 in its name. */
const FILE_NAME = /\.([a-z]+)$/i;
/* The file name carries the question's own name ("lab5_c0401.a" for c0401): a match nobody has to doubt. */
function namedFor(name, question) {
  const s = squash(stem(name));
  return patternsOf(question).some((p) => (FILE_NAME.test(p)
    ? containsId(s, stem(p)) && name.toLowerCase().endsWith(p.toLowerCase().match(FILE_NAME)[0])
    : containsId(s, p)));
}
/* Does this file's NAME say it answers the question? */
function nameCovers(name, question) {
  if (namedFor(name, question)) return true;
  return question.number != null && !bookIds(stem(name)).length && numbersIn(name).includes(question.number);
}

/* What a TA typed into "File name contains": "c0401, ex0401". */
const explicitPatterns = (question) => String(question.patterns || '').split(/[,\n]+/).map((p) => p.trim()).filter(Boolean);
/* …or, when that is empty, textbook ids found in the title ("c0401 — locals"). */
function patternsOf(question) {
  const p = explicitPatterns(question);
  return p.length ? p : bookIds(question.title || '');
}

/*
 * The questions a file can answer by the number in its name, likeliest first.
 * A lab with problems of two chapters numbers them 204 and 304. "ch3 problem 4"
 * and "3_4" say which; a bare "q4" can be either, and then machine code is the
 * earlier chapter and a program the later one.
 */
function numbered(file, questions) {
  const n = file.questionNumber;
  const exact = questions.filter((q) => q.number === n);
  if (exact.length) return exact;
  const either = questions.filter((q) => q.number > 100 && q.number % 100 === n).sort((x, y) => (file.ext === 'a' ? y.number - x.number : x.number - y.number));
  const chapter = Number(/(\d{1,2})\D{1,9}\d{1,2}$/.exec(stem(file.name).replace(/^lab[ _.-]*(?:\d+|[ivx]+)/, ''))?.[1]);
  const said = either.filter((q) => Math.floor(q.number / 100) === chapter);
  return said.length ? said : either;
}

/* How good is this file as THE file for a question? Lower is better. */
function fileRank(file, question) {
  const ext = file.ext || '';
  if (question.kind === 'written') return ['txt', 'md', 'pdf', 'docx', 'doc'].indexOf(ext) + 1 || 9;
  return ['a', 'bin', 'hex', 'e', 'o', 'txt', 'lst'].indexOf(ext) + 1 || (C_SOURCE.has(ext) ? 12 : 9);
}

/*
 * Decide which file answers which question.
 *   files:     [{ name, ext, questionNumber (number read from the name, or null), questionGuessed }]
 *   questions: [{ number, title, kind, patterns }]
 * → { byName: { [fileName]: { number, by: 'name'|'number'|'order', also: [numbers] } },
 *     strays: [{ name, id }]     — files that name a problem this lab does not have
 *     extras: [{ name, number }] — files that name a question another file already answers }
 *
 * A name match ("c0401") always beats a bare number, and nothing is ever
 * numbered by alphabetical position unless every program is present, so a
 * skipped question can no longer shift the files after it.
 */
function assignFiles(allFiles, questions) {
  /* A number that was only guessed from alphabetical order is no number at all here. */
  const files = allFiles.map((f) => (f.questionGuessed ? { ...f, questionNumber: null } : f));
  const byName = {};
  const taken = new Map();           // question number → file
  const named = questions.filter((q) => patternsOf(q).length);
  const claim = (file, q, by) => {
    const cur = taken.get(q.number);
    if (cur && fileRank(cur, q) <= fileRank(file, q)) return false;
    if (cur) delete byName[cur.name];
    taken.set(q.number, file);
    byName[file.name] = { number: q.number, by, also: [] };
    return true;
  };

  const hitsOf = new Map();
  for (const f of files) hitsOf.set(f, named.filter((q) => namedFor(f.name, q)));
  /* Best file first, so a .a wins its question before a .txt of the same name is looked at. */
  const ordered = [...files].sort((x, y) => (['a', 'bin', 'hex'].indexOf(x.ext) + 1 || 9) - (['a', 'bin', 'hex'].indexOf(y.ext) + 1 || 9) || x.name.localeCompare(y.name, undefined, { numeric: true }));
  for (const f of ordered) {
    const hits = hitsOf.get(f);
    const free = hits.find((q) => !taken.has(q.number)) || hits[0];
    if (free && claim(f, free, 'name') && hits.length > 1) byName[f.name].also = hits.filter((q) => q !== free).map((q) => q.number);
  }
  for (const f of ordered) {
    if (byName[f.name] || hitsOf.get(f).length) continue;
    if (f.questionNumber == null || bookIds(stem(f.name)).length) continue;   // "c0404" is a program id, not question 4
    const q = numbered(f, questions).find((x) => !taken.has(x.number));
    /* "q2.a" for a question that is really called c0402 is only a guess: the 2 may mean something else. */
    if (q) claim(f, q, patternsOf(q).length ? 'order' : 'number');
  }
  /* Last resort, only when nothing can shift: as many unnamed programs as open program questions. */
  const openQs = questions.filter((q) => q.kind !== 'written' && !taken.has(q.number));
  const loose = ordered.filter((f) => f.ext === 'a' && !byName[f.name] && f.questionNumber == null && !bookIds(stem(f.name)).length);
  if (!named.length && loose.length && loose.length === openQs.length && openQs.length === questions.filter((q) => q.kind !== 'written').length) {
    loose.forEach((f, i) => claim(f, openQs[i], 'order'));
  }

  const strays = [];
  const extras = [];
  for (const f of files) {
    if (byName[f.name]) continue;
    const hits = hitsOf.get(f);
    const ids = bookIds(stem(f.name));
    if (hits.length) extras.push({ name: f.name, number: hits[0].number });        // a second c0401: not a wrong problem
    else if (ids.length) strays.push({ name: f.name, id: ids[0] });
    else if (f.questionNumber != null && numbered(f, questions).length) extras.push({ name: f.name, number: numbered(f, questions)[0].number });
    else if (f.questionNumber != null && RUNNABLE.has(f.ext)) strays.push({ name: f.name, id: `Q${f.questionNumber}` });
  }
  return { byName, strays, extras };
}

/* The nearest "wrong problem" file for a question nobody answered: c0404.a for a missing c0405. */
function strayFor(question, strays, used = new Set()) {
  const key = (s) => Number(String(s).replace(/\D+/g, '')) || null;
  const mine = key(patternsOf(question)[0] ?? question.number);
  let best = null;
  for (const s of strays) {
    if (used.has(s.name)) continue;
    const k = key(s.id);
    if (mine == null || k == null) continue;
    const dist = Math.abs(k - mine);
    if (dist <= 3 && (!best || dist < best.dist)) best = { ...s, dist };
  }
  return best;
}

/* ---------- comparing programs ---------- */

const normalizedCode = (text) => codeLines(text).map((l) => l.replace(/\s+/g, ' ').toLowerCase()).join('\n');
const sameProgram = (a, b) => { const x = normalizedCode(a); return !!x && x === normalizedCode(b); };

/*
 * A near-verbatim copy of a non-trivial key file (comments, spacing and all) → { same, total }, else null.
 * The spacing is what tells: two right translations of one C program often have the same lines.
 */
function keyMatch(studentText, keyText) {
  const clean = (t) => lines(t).map((l) => l.trimEnd()).filter(Boolean);
  const key = new Set(clean(keyText));
  const mine = clean(studentText);
  if (key.size < 8 || mine.length < 6) return null;
  const same = mine.filter((l) => key.has(l)).length;
  return same / mine.length >= 0.9 ? { same, total: mine.length } : null;
}

/* ---------- what went wrong, in one line for the comment ---------- */

const clip = (s, n = 48) => { const t = String(s ?? ''); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };

/*
 * runs: [{ name, passed, error, phase ('assemble'|'run'|null), line, timedOut, inputExhausted, diff: [{ line, expected, actual }] }]
 * checked: were there test cases (expected output) at all?
 */
function runNote(label, runs, checked) {
  const broken = runs.find((r) => r.phase === 'assemble');
  if (broken) return `${label} does not assemble (${broken.line ? `line ${broken.line}: ` : ''}${broken.error})`;
  const bad = runs.find((r) => !r.passed);
  if (!bad) return '';
  const which = runs.length > 1 && bad.name ? ` in the test "${bad.name}"` : '';
  if (bad.timedOut || /infinite loop/i.test(bad.error || '')) return `${label} never halts${which}`;
  if (bad.error) return `${label} stops with an error${which} (${String(bad.error).replace(/^Runtime error:\s*/i, '')})`;
  if (!checked) return '';
  const d = (bad.diff || [])[0];
  if (!d) return bad.inputExhausted ? `${label} asks for more input than expected${which}` : '';
  const where = d.line > 1 || (bad.diff || []).length > 1 ? `line ${d.line} of its output is` : 'it prints';
  if (d.actual == null) return `${label} stops before printing "${clip(d.expected)}"${which}`;
  if (d.expected == null) return `${label} prints an extra line "${clip(d.actual)}"${which}`;
  return `${label}: ${where} "${clip(d.actual)}" where "${clip(d.expected)}" is expected${which}`;
}

/* ---------- the score and the comment ---------- */

const money = (n) => String(Math.round(n * 100) / 100);
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

/*
 * settle(input) → { score, max, comment, pending, late, missing, deductions, notes, review }
 *
 *   assignment: { title, points, question_penalty, late_penalty, due_at }
 *   submission: { is_missing, turned_in_at, late_excused, late_days_override, student_comment, folders: [{ when }] }
 *   questions:  [{ id, number, title, kind, is_optional, mark: { attempted, attempted_by_ta, correct, reason, note, flags } }]
 *   extra:      [{ code, text }] — review cases found outside a single question (stray files, duplicates …)
 */
function settle({ assignment, submission, questions, extra = [], timeZone }) {
  const points = Number(assignment.points);
  const title = assignment.title;
  const review = [];

  if (submission.is_missing) {
    /* An excused student who has handed in nothing yet stays pending instead of getting a 0. */
    if (submission.late_excused) {
      return { score: null, max: points, comment: '', pending: true, late: { days: 0, auto: 0, excused: true, penalty: 0 }, missing: [], deductions: [], notes: [], review };
    }
    return {
      score: 0, max: points, pending: false,
      comment: `No submission was received for ${title}, so the score is 0/${money(points)}. If this is a mistake or you have an extension, let me know.`,
      late: { days: 0, auto: 0, excused: false, penalty: 0 }, missing: questions.filter((q) => !q.is_optional).map((q) => q.id),
      deductions: [{ amount: points, text: 'no submission' }], notes: [], review,
    };
  }

  const deductions = [];
  const notes = [];
  const missing = [];
  let anyAttempt = false;
  for (const q of questions) {
    const m = q.mark || {};
    const label = labelOf(q);
    const ta = m.attempted_by_ta;
    /* What the autograder cannot tell counts as attempted until a TA says otherwise — and is listed for them. */
    const attempted = ta != null ? !!ta : m.attempted == null ? true : !!m.attempted;
    for (const f of m.flags || []) {
      if (f.decide && ta != null) continue;                 // the TA has made the call
      review.push({ code: f.code, text: f.text, questionId: q.id, decide: !!f.decide, ...(f.why ? { why: f.why, files: f.files, label } : {}) });
    }
    if (attempted) {
      anyAttempt = true;
      if (m.note) notes.push(m.note);
      continue;
    }
    if (q.is_optional) continue;
    missing.push(q.id);
    const verb = q.kind === 'written' ? 'not answered' : 'not submitted';
    const text = ta === 0 && m.attempted !== 0 ? `${label} not attempted` : `${label} ${verb}${m.reason ? ` (${m.reason})` : ''}`;
    deductions.push({ amount: Number(assignment.question_penalty), text });
  }

  const auto = fullDaysLate(submission.turned_in_at, assignment.due_at, timeZone);
  const days = submission.late_days_override != null ? Math.max(0, Number(submission.late_days_override)) : auto;
  const excused = !!submission.late_excused;
  const latePenalty = excused ? 0 : days * Number(assignment.late_penalty);
  if (latePenalty > 0) {
    const known = submission.turned_in_at && assignment.due_at;
    /* Days a TA set by hand are not what the clock says, so the sentence must not claim they are. */
    const when = days !== auto
      ? `counted as ${plural(days, 'day')} late${known ? ` (submitted ${fmtMoment(submission.turned_in_at, timeZone)})` : ''}`
      : known
        ? `submitted ${plural(days, 'day')} after the ${fmtDay(assignment.due_at, timeZone)} deadline (${fmtMoment(submission.turned_in_at, timeZone)})`
        : `submitted ${plural(days, 'day')} late`;
    deductions.push({ amount: latePenalty, text: when });
  }

  /* Things only a person can weigh. */
  const folders = (submission.folders || []).filter((f) => f.when).sort((a, b) => String(a.when).localeCompare(String(b.when)));
  if (folders.length > 1 && assignment.due_at) {
    const first = folders[0].when; const last = folders[folders.length - 1].when;
    const was = fullDaysLate(first, assignment.due_at, timeZone);
    /* Handed in again later, and the later one costs more than the first would have. */
    if (fullDaysLate(last, assignment.due_at, timeZone) > was) {
      review.push({ code: 'resubmitted_late', text: `Resubmitted after the deadline: first on ${fmtMoment(first, timeZone)} (${was ? `${plural(was, 'day')} late` : new Date(first) <= new Date(assignment.due_at) ? 'on time' : 'less than a day late'}), again on ${fmtMoment(last, timeZone)}. The late days are counted from the last one` });
    }
  }
  if (assignment.due_at && !submission.turned_in_at) review.push({ code: 'no_time', text: 'No submission time is known, so lateness was not checked' });
  if (String(submission.student_comment || '').trim()) review.push({ code: 'student_comment', text: `Left a comment in Brightspace: "${clip(String(submission.student_comment).trim(), 300)}"` });
  for (const x of extra) review.push({ code: x.code, text: x.text });
  /* …unless a TA has already gone through every question. */
  const undecided = questions.some((q) => !q.is_optional && (q.mark || {}).attempted_by_ta == null);
  if (!anyAttempt && undecided && !extra.some((x) => x.code === 'nothing_matched')) review.push({ code: 'nothing_attempted', text: 'Files were submitted, but none of them counts as an attempt at any question' });

  const off = deductions.reduce((n, d) => n + d.amount, 0);
  const score = Math.max(0, Math.round((points - off) * 100) / 100);
  let comment = deductions.length ? 'Good work!' : 'Great work!';
  for (const d of deductions) comment += ` -${money(d.amount)}: ${d.text}.`;
  if (notes.length) {
    const lead = deductions.length ? 'Notes:' : notes.length === 1 ? 'One note:' : 'A few notes:';
    comment += ` ${lead} ${notes.join('; ')}.`;
  }
  if (excused && days > 0) comment += ' Late submission excused per our emails.';

  return { score, max: points, comment, pending: false, late: { days, auto, excused, penalty: latePenalty }, missing, deductions, notes, review: mergeSame(review) };
}

/*
 * The cross-check from the grading procedure: the "-N:" amounts written in a
 * comment must add up to what was taken off (at least the full points when
 * the total was floored at 0).
 */
function deductionsAddUp(comment, points, score) {
  const written = [...String(comment || '').matchAll(/(?:^|\s)-(\d+(?:\.\d+)?):/g)].reduce((n, m) => n + Number(m[1]), 0);
  const off = Number(points) - Number(score);
  if (/^No submission was received/.test(String(comment || ''))) return Number(score) === 0;
  return Number(score) === 0 ? written >= Number(points) : Math.abs(written - off) < 0.005;
}

module.exports = {
  wallClock, zonedTime, fromLocalInput, toLocalInput, fullDaysLate, fmtDay, fmtMoment, termOf,
  codeLines, lccLines, machineWords, labelOf, mentions, evidence,
  stem, bookIds, containsId, patternsOf, numbersIn, namedFor, nameCovers, numbered, assignFiles, strayFor,
  sameProgram, keyMatch, runNote, settle, deductionsAddUp,
  RUNNABLE,
};
