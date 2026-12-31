/*
 * /autograder/new and /autograder/:id/edit — assignment + how it is graded + questions + test case editor.
 * A new assignment opens on the next lab of the course, with its questions, answers and expected output filled in.
 */
import { useEffect, useRef, useState } from 'react';
import { useNavigate, useParams, Link } from 'react-router-dom';
import { AlertTriangle, Plus, Trash2, ArrowUp, ArrowDown, Info, Save, Play } from 'lucide-react';
import Page from '../../components/Page';
import ps from '../../components/Page.module.css';
import s from './autograder.module.css';
import { api } from '../../lib/api';
import { ANSWERS_URL } from '../../lib/repo';
import { fmtDate, toLocalInput, zoneName } from './util';

const blankCase = () => ({ id: null, name: '', stdin: '', expected_stdout: '', weight: 1 });
const blankQuestion = (number = 1, cases = 1) => ({
  id: null, number, title: '', description: '', kind: 'program', patterns: '', is_optional: false, key_text: '',
  testCases: Array.from({ length: cases }, blankCase),
});
const isBlank = (c) => !c.name.trim() && !c.stdin && !c.expected_stdout;
/* A lab of the course (GET /grader/settings) as questions of the form; '' is the blank form. */
const questionsOf = (lab) => (lab ? lab.questions.map((q) => ({ ...blankQuestion(q.number, 0), ...q })) : [blankQuestion(1, 0)]);

/* GET /assignments/:id → editable questions[]; legacy testCases at top level → question 1. */
function fromServer(a) {
  const policy = a.grading_mode === 'completion';
  const byOrd = (x, y) => (x.ordinal ?? 0) - (y.ordinal ?? 0);
  const caseOf = (t) => ({ id: t.id ?? null, name: t.name || '', stdin: t.stdin || '', expected_stdout: t.expected_stdout || '', weight: t.weight ?? 1 });
  const qs = [...(a.questions || [])].sort(byOrd).map((q) => ({
    id: q.id ?? null, number: q.number ?? 1, title: q.title || '', description: q.description || '',
    kind: q.kind || 'program', patterns: q.patterns || '', is_optional: !!q.is_optional, key_text: q.key_text || '',
    testCases: [...(q.testCases || [])].sort(byOrd).map(caseOf),
  }));
  /* By test cases every question needs at least one; under the lab policy they are optional. */
  if (qs.length) return qs.map((q) => (q.testCases.length || policy ? q : { ...q, testCases: [blankCase()] }));
  const legacy = [...(a.testCases || [])].sort(byOrd).map(caseOf);
  return [{ ...blankQuestion(1), testCases: legacy.length ? legacy : [blankCase()] }];
}

/* Whether the answers are on this site, and the way to put them there. */
function AnswerKey({ files, updatedAt, busy, onFile }) {
  const link = <a href={ANSWERS_URL} target="_blank" rel="noreferrer">private answer key</a>;
  const input = (
    <input type="file" accept=".zip,application/zip" className={ps.input} style={{ marginTop: 8 }} disabled={busy} aria-label="Answer key zip"
      onChange={(e) => { onFile(e.target.files?.[0]); e.target.value = ''; }} />
  );
  if (!files) {
    return (
      <div className={`${ps.callout} ${ps.calloutWarn}`} style={{ marginBottom: 0 }}>
        <AlertTriangle size={16} className={ps.calloutIcon} />
        <div>
          <b>The answers are not on this site yet</b>, so only the questions are filled in. Open the {link} on GitHub, choose <b>Code → Download ZIP</b> and
          upload that zip here. This is needed once. The answers are kept on the server and only staff can see them.
          {input}
        </div>
      </div>
    );
  }
  return (
    <details className={s.key}>
      <summary>Answer key <span className={ps.muted}>({files} files on this site, uploaded {fmtDate(updatedAt)})</span></summary>
      <div className={`${ps.small} ${ps.muted}`}>
        To update it, upload a newer zip of the {link}, or a zip with one lab&apos;s solutions. An answer to the same question is replaced and the rest stays.
        Labs that are already created keep the answers they have.
      </div>
      {input}
    </details>
  );
}

export default function AssignmentForm() {
  const { id } = useParams();
  const nav = useNavigate();
  const editing = !!id;
  /* New labs are graded by the lab policy; an existing assignment keeps the mode it has. */
  const [form, setForm] = useState({
    title: '', chapter: '', description: '', due: '', is_open: true,
    grading_mode: 'completion', points: 15, question_penalty: 2, late_penalty: 2, term: '',
  });
  /* The deadline is typed on the course's clock (the zone Brightspace's times are in), not the browser's. */
  const [tz, setTz] = useState('');
  const [questions, setQuestions] = useState([blankQuestion(1, 0)]);
  const [course, setCourse] = useState(null);       // new assignment only: { labs, from, key: { files, updated_at } }
  const [lab, setLab] = useState('');               // the course lab the form was filled in from
  const filledIn = useRef('');                      // …and its questions at that moment, to tell whether they were edited
  const [filling, setFilling] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState('');
  const [quick, setQuick] = useState('');           // "c0401 c0402 q22" → one question each
  const [keyBusy, setKeyBusy] = useState(null);     // index of the question whose key is running
  const [keyErr, setKeyErr] = useState({});         // question index → message

  useEffect(() => {
    if (!editing) {
      api('/grader/settings').then((x) => {
        setTz(x.time_zone || '');
        setCourse({ labs: x.labs || [], from: x.labs_from, key: x.answer_key || {} });
        return startFrom(x.next_lab || '', x.labs || []);
      }).catch((e) => setErr(e.message)).finally(() => setLoading(false));
      return;
    }
    api(`/grader/assignments/${id}`).then((a) => {
      setTz(a.time_zone || '');
      setForm({
        title: a.title || '', chapter: a.chapter ?? '', description: a.description || '', due: a.due_local ?? toLocalInput(a.due_at), is_open: !!a.is_open,
        grading_mode: a.grading_mode || 'tests', points: a.points ?? 15, question_penalty: a.question_penalty ?? 2, late_penalty: a.late_penalty ?? 2, term: a.term || '',
      });
      setQuestions(fromServer(a));
    }).catch((e) => setErr(e.message)).finally(() => setLoading(false));
  }, [id, editing]); // eslint-disable-line react-hooks/exhaustive-deps

  const policy = form.grading_mode === 'completion';

  /*
   * Ask the site's answer key about questions → a function that puts the answers into a list of questions.
   * Only a question without an answer gets one, and only one without test cases gets the expected output.
   */
  const findAnswers = async (qs, { title, chapter }) => {
    const { answers } = await api('/grader/answer-key/find', {
      method: 'POST', body: { title, chapter, questions: qs.map((q) => ({ title: q.title, number: q.number, kind: q.kind, input: q.input })) },
    });
    const found = new Map(qs.map((q, i) => [Number(q.number), answers[i]]));
    return (list) => list.map((q) => {
      const a = found.get(Number(q.number));
      if (!a || q.key_text) return q;
      const cases = a.testCases.map((c) => ({ ...blankCase(), ...c }));
      return { ...q, key_text: a.key_text, testCases: cases.length && q.testCases.every(isBlank) ? cases : q.testCases };
    });
  };
  /* Fill the form in from a lab of the course ('' = a blank form). What the lab does not say, such as the due date, stays. */
  const startFrom = async (title, labs = course.labs) => {
    const from = labs.find((l) => l.title === title);
    let qs = questionsOf(from);
    setFilling(true); setErr(''); setKeyErr({});
    try { if (from) qs = (await findAnswers(qs, from))(qs); } catch (e) { setErr(e.message); }
    setForm((f) => ({ ...f, title, chapter: from?.chapter ?? '', points: from?.points ?? 15, grading_mode: 'completion' }));
    setQuestions(qs); setLab(title); setFilling(false);
    filledIn.current = JSON.stringify(qs);
  };
  const edited = () => JSON.stringify(questions) !== filledIn.current;
  const pickLab = (title) => {
    if (edited() && !window.confirm(`Replace the questions below with ${title ? `the ones of ${title}` : 'a blank form'}?`)) return;
    startFrom(title);
  };
  const uploadKey = async (file) => {
    if (!file) return;
    setFilling(true); setErr('');
    try {
      const body = new FormData();
      body.append('zip', file);
      const key = await api('/grader/answer-key', { method: 'POST', body });
      setCourse((c) => ({ ...c, key }));
      /* Nothing edited since the lab was filled in: take every answer from the new key, not only the missing ones. */
      const fresh = lab && !edited();
      const qs = fresh ? questionsOf(course.labs.find((l) => l.title === lab)) : questions;
      const next = (await findAnswers(qs, form))(qs);
      setQuestions(next);
      if (fresh) filledIn.current = JSON.stringify(next);
    } catch (e) { setErr(e.message); } finally { setFilling(false); }
  };

  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));
  const setMode = (mode) => {
    set('grading_mode', mode);
    /* Test-case grading needs a case per question to score anything. */
    if (mode === 'tests') setQuestions((qs) => qs.map((q) => (q.testCases.length ? q : { ...q, testCases: [blankCase()] })));
  };
  const setQ = (qi, k, v) => setQuestions((qs) => qs.map((q, j) => (j === qi ? { ...q, [k]: v } : q)));
  const setCases = (qi, fn) => setQuestions((qs) => qs.map((q, j) => (j === qi ? { ...q, testCases: fn(q.testCases) } : q)));
  const setCase = (qi, i, k, v) => setCases(qi, (cs) => cs.map((c, j) => (j === i ? { ...c, [k]: v } : c)));
  const moveCase = (qi, i, d) => setCases(qi, (cs) => {
    const j = i + d; if (j < 0 || j >= cs.length) return cs;
    const n = [...cs]; [n[i], n[j]] = [n[j], n[i]]; return n;
  });
  const removeCase = (qi, i) => setCases(qi, (cs) => (cs.length > 1 || policy ? cs.filter((_, j) => j !== i) : cs));
  const addCase = (qi) => setCases(qi, (cs) => [...cs, blankCase()]);

  const addQuestion = () => setQuestions((qs) => {
    const next = qs.reduce((m, q) => Math.max(m, Number(q.number) || 0), 0) + 1;
    return [...qs, blankQuestion(next, policy ? 0 : 1)];
  });
  /*
   * "c0401 c0402 q22": a program name becomes a question with that title (its file is found by the name),
   * "q22" or "22" becomes question 22. A single untouched starter question is replaced.
   */
  const addSeveral = () => {
    const tokens = quick.split(/[\s,;]+/).map((t) => t.trim()).filter(Boolean);
    if (!tokens.length) return;
    const untouched = (q) => q.id == null && !q.title.trim() && !q.patterns.trim() && !q.description && !q.key_text && q.testCases.every(isBlank);
    const have = questions.length === 1 && untouched(questions[0]) ? [] : questions;
    const used = new Set(have.map((q) => Number(q.number)));
    const titles = new Set(have.map((q) => q.title.trim().toLowerCase()).filter(Boolean));
    const nextFree = () => { let n = 1; while (used.has(n)) n++; return n; };
    const added = [];
    for (const t of tokens) {
      const m = /^(?:q|#)?0*(\d{1,3})$/i.exec(t);
      const number = m && !used.has(Number(m[1])) ? Number(m[1]) : m ? null : nextFree();
      const title = m ? '' : t;
      if (number == null || (title && titles.has(title.toLowerCase()))) continue;       // already there
      used.add(number); if (title) titles.add(title.toLowerCase());
      added.push({ ...blankQuestion(number, policy ? 0 : 1), title });
    }
    setQuick('');
    if (!added.length) return;
    setQuestions([...have, ...added]);
    findAnswers(added, form).then(setQuestions).catch((e) => setErr(e.message));
  };
  const removeQuestion = (qi) => setQuestions((qs) => {
    if (qs.length === 1) return qs;
    const q = qs[qi];
    const n = q.testCases.filter((c) => c.stdin || c.expected_stdout).length;
    if (n && !window.confirm(`Remove question ${q.number} and its ${n} test case${n === 1 ? '' : 's'}?`)) return qs;
    return qs.filter((_, j) => j !== qi);
  });
  const moveQuestion = (qi, d) => setQuestions((qs) => {
    const j = qi + d; if (j < 0 || j >= qs.length) return qs;
    const n = [...qs]; [n[qi], n[j]] = [n[j], n[qi]]; return n;
  });

  /* Run the answer key once per test case (with that case's input) and use what it prints as the expected output. */
  const fillFromKey = async (qi) => {
    const q = questions[qi];
    setKeyErr((e) => ({ ...e, [qi]: '' })); setKeyBusy(qi);
    try {
      const cases = q.testCases.length ? q.testCases : [{ ...blankCase(), name: 'output' }];
      const filled = [];
      for (const c of cases) {
        const r = await api('/grader/run-key', { method: 'POST', body: { source: q.key_text, stdin: c.stdin } });
        if (r.error) throw new Error(`The key did not run${r.line ? ` (line ${r.line})` : ''}: ${r.error}`);
        filled.push({ ...c, expected_stdout: r.stdout });
      }
      setCases(qi, () => filled);
    } catch (e) { setKeyErr((x) => ({ ...x, [qi]: e.message })); } finally { setKeyBusy(null); }
  };

  const submit = async (e) => {
    e.preventDefault();
    setErr('');
    if (!form.title.trim()) { setErr('Title is required.'); return; }
    const nums = questions.map((q) => Number(q.number));
    if (nums.some((n) => !Number.isInteger(n) || n < 0)) { setErr('Every question needs a whole-number question number.'); return; }
    if (new Set(nums).size !== nums.length) { setErr('Question numbers must be unique.'); return; }
    if (policy && !(Number(form.points) >= 1)) { setErr('Points must be at least 1.'); return; }
    const body = {
      title: form.title.trim(),
      chapter: form.chapter === '' ? null : Number(form.chapter),
      description: form.description || null,
      /* With a course zone the server reads the time on that clock; an older server gets the browser's reading. */
      ...(tz ? { due_local: form.due } : { due_at: form.due ? new Date(form.due).toISOString() : null }),
      is_open: !!form.is_open,
      grading_mode: form.grading_mode,
      points: Number(form.points), question_penalty: Number(form.question_penalty), late_penalty: Number(form.late_penalty),
      term: form.term.trim(),
      questions: questions.map((q, qi) => ({
        ...(q.id != null ? { id: q.id } : {}),
        number: Number(q.number), title: q.title.trim() || null, description: q.description || null, ordinal: qi,
        kind: q.kind, patterns: q.patterns.trim(), is_optional: !!q.is_optional, key_text: q.key_text,
        /* A written answer has nothing to run; under the lab policy an untouched case is no case. */
        testCases: (q.kind === 'written' ? [] : q.testCases.filter((c) => !(policy && isBlank(c)))).map((c, i) => ({
          ...(c.id != null ? { id: c.id } : {}),
          name: c.name.trim() || (policy ? 'output' : `Test ${i + 1}`), stdin: c.stdin, expected_stdout: c.expected_stdout,
          weight: Number(c.weight) || 1, ordinal: i,
        })),
      })),
    };
    setSaving(true);
    try {
      const r = editing
        ? await api(`/grader/assignments/${id}`, { method: 'PUT', body })
        : await api('/grader/assignments', { method: 'POST', body });
      nav(`/autograder/${editing ? id : r.id}`);
    } catch (ex) { setErr(ex.message); } finally { setSaving(false); }
  };

  const totalCases = questions.reduce((a, q) => a + q.testCases.length, 0);
  const totalWeight = questions.reduce((a, q) => a + q.testCases.reduce((b, c) => b + (Number(c.weight) || 0), 0), 0);
  const required = questions.filter((q) => !q.is_optional).length;
  const unanswered = questions.filter((q) => !q.key_text.trim()).map((q) => q.title.trim() || `Q${q.number}`);

  return (
    <Page title={editing ? 'Edit assignment' : 'New assignment'} wide>
      {loading ? <div className={ps.empty}><span className={ps.spinner} /></div> : (
        <form onSubmit={submit}>
          {err && <div className={s.error}>{err}</div>}
          {!editing && course && (
            <div className={`${ps.card} ${s.start}`}>
              <label className={ps.label} style={{ marginTop: 0 }} htmlFor="start-from">Start from</label>
              <div className={s.panelRow}>
                <select id="start-from" className={ps.select} value={lab} disabled={filling} onChange={(e) => pickLab(e.target.value)}>
                  {course.labs.map((l) => <option key={l.title} value={l.title}>{l.title}: {l.questions.map((q) => q.title).join(', ')}</option>)}
                  <option value="">A blank form</option>
                </select>
                {filling && <span className={ps.spinner} />}
              </div>
              {lab && (
                <p className={`${ps.p} ${ps.small}`} style={{ margin: '8px 0 0' }}>
                  These are the questions of the {course.from} lab sheet{course.key.files ? ', with their answers and the expected output' : ''}.
                  {' '}<b>Set the due date</b>, change what is different this term, and create the assignment.
                </p>
              )}
              {lab && course.key.files > 0 && unanswered.length > 0 && !filling && (
                <p className={`${ps.p} ${ps.small}`} style={{ margin: '6px 0 0' }}>Not in the answer key: {unanswered.join(', ')}.</p>
              )}
              <AnswerKey files={course.key.files} updatedAt={course.key.updated_at} busy={filling} onFile={uploadKey} />
            </div>
          )}
          <div className={ps.card}>
            <label className={ps.label} style={{ marginTop: 0 }}>Title</label>
            <input className={ps.input} value={form.title} onChange={(e) => set('title', e.target.value)} placeholder="Lab 5" required />
            <div className={s.formRow}>
              <div>
                <label className={ps.label}>Chapter</label>
                <input className={ps.input} type="number" min="0" value={form.chapter} onChange={(e) => set('chapter', e.target.value)} placeholder="4" />
              </div>
              <div>
                <label className={ps.label} htmlFor="due">Due <span className={ps.muted}>(the lab sheet's deadline, usually 11:59 PM{tz ? `, ${zoneName(tz)}` : ''})</span></label>
                <input id="due" className={ps.input} type="datetime-local" value={form.due} onChange={(e) => set('due', e.target.value)} />
              </div>
            </div>
            <label className={ps.label}>Description</label>
            <textarea className={ps.textarea} style={{ fontFamily: 'inherit', fontSize: 13.5 }} value={form.description} onChange={(e) => set('description', e.target.value)} placeholder="Shown to students on their My submissions page while the lab is open." />
            <label className={s.check}>
              <input type="checkbox" checked={form.is_open} onChange={(e) => set('is_open', e.target.checked)} />
              Open for submissions
            </label>
          </div>

          <h2 className={ps.h2}>How it is graded</h2>
          <div className={ps.card}>
            <div className={s.modeRow}>
              <label className={`${s.mode} ${policy ? s.modeOn : ''}`}>
                <input type="radio" name="mode" checked={policy} onChange={() => setMode('completion')} />
                <span><b>Lab policy</b> — attempt is credit. Points come off only for a question that was not attempted, for full days late, or when nothing was submitted.</span>
              </label>
              <label className={`${s.mode} ${!policy ? s.modeOn : ''}`}>
                <input type="radio" name="mode" checked={!policy} onChange={() => setMode('tests')} />
                <span><b>Test cases</b> — the score is the weight of the test cases a program passes.</span>
              </label>
            </div>
            {policy && (
              <>
                <div className={s.policyRow}>
                  <div>
                    <label className={ps.label}>Points</label>
                    <input className={ps.input} type="number" min="1" step="1" value={form.points} onChange={(e) => set('points', e.target.value)} aria-label="Points" />
                  </div>
                  <div>
                    <label className={ps.label}>Off per question not attempted</label>
                    <input className={ps.input} type="number" min="0" step="1" value={form.question_penalty} onChange={(e) => set('question_penalty', e.target.value)} aria-label="Off per question not attempted" />
                  </div>
                  <div>
                    <label className={ps.label}>Off per full day late</label>
                    <input className={ps.input} type="number" min="0" step="1" value={form.late_penalty} onChange={(e) => set('late_penalty', e.target.value)} aria-label="Off per full day late" />
                  </div>
                  <div>
                    <label className={ps.label}>Term <span className={ps.muted}>(class list)</span></label>
                    <input className={ps.input} value={form.term} onChange={(e) => set('term', e.target.value)} placeholder="from the due date, e.g. Fall 2026" aria-label="Term" />
                  </div>
                </div>
                <p className={`${ps.p} ${ps.small} ${ps.muted}`} style={{ margin: '10px 0 0' }}>
                  A student who attempts all {required} required question{required === 1 ? '' : 's'} on time gets {form.points}/{form.points}, right or wrong.
                  Each one not attempted is −{form.question_penalty}, each full day after the deadline is −{form.late_penalty} (less than a day late is not late),
                  never below 0, and 0 when nothing was submitted. A wrong answer is explained in the comment instead.
                </p>
              </>
            )}
          </div>

          <h2 className={ps.h2}>Questions <span className={`${ps.muted} ${ps.small}`}>({questions.length} question{questions.length === 1 ? '' : 's'}, {totalCases} test case{totalCases === 1 ? '' : 's'}{policy ? '' : `, total weight ${totalWeight}`})</span></h2>
          <div className={ps.callout}>
            <Info size={16} className={ps.calloutIcon} />
            {policy ? (
              <div>
                One question per thing the lab asks for. A file is matched to its question by name: put the program's name in <b>File name contains</b>
                {' '}(<code className={ps.code}>c0401</code> finds <code className={ps.code}>c0401.a</code> and <code className={ps.code}>lab5_c0401.a</code>),
                or leave it empty to go by the question number (<code className={ps.code}>lab4q5.a</code> is question 5).
                Every <code className={ps.code}>.a</code>, <code className={ps.code}>.bin</code> and <code className={ps.code}>.hex</code> file is run. Expected output is optional and only decides what the comment says.
              </div>
            ) : (
              <div>
                One question per graded program. The <b>number</b> is what students put in the filename — question 5 ⇒ <code className={ps.code}>lab4q5.a</code>.
                stdin lines are fed one per <code className={ps.code}>din</code>/<code className={ps.code}>sin</code>/<code className={ps.code}>ain</code>;
                expected output is compared with trailing whitespace ignored; the input is <b>not</b> echoed into the output for grading.
              </div>
            )}
          </div>

          <div className={s.quick}>
            <label className={ps.small} htmlFor="quick-add"><b>Add several at once</b></label>
            <input id="quick-add" type="text" className={ps.input} value={quick} onChange={(e) => setQuick(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addSeveral(); } }}
              placeholder="c0401 c0402 c0403, or q1 q3 q4 for numbered questions" spellCheck={false} />
            <button type="button" className={ps.btn} onClick={addSeveral} disabled={!quick.trim()}><Plus size={14} /> Add</button>
          </div>

          {questions.map((q, qi) => (
            <div key={q.id ?? `new-${qi}`} className={`${ps.card} ${s.question}`}>
              <div className={s.qHead}>
                <span className={s.qNum}>Q</span>
                <input type="number" className={ps.input} min="0" step="1" value={q.number} onChange={(e) => setQ(qi, 'number', e.target.value)} title="Question number (used in filenames)" aria-label="Question number" />
                <input type="text" className={ps.input} value={q.title} onChange={(e) => setQ(qi, 'title', e.target.value)} placeholder={policy ? 'Name used in the comment, e.g. c0401 or Ch3 Q22' : `Question ${q.number} title (optional)`} aria-label="Question title" />
                <button type="button" className={s.iconBtn} onClick={() => moveQuestion(qi, -1)} disabled={qi === 0} title="Move up"><ArrowUp size={14} /></button>
                <button type="button" className={s.iconBtn} onClick={() => moveQuestion(qi, 1)} disabled={qi === questions.length - 1} title="Move down"><ArrowDown size={14} /></button>
                <button type="button" className={s.iconBtn} onClick={() => removeQuestion(qi)} disabled={questions.length === 1} title="Remove question"><Trash2 size={14} /></button>
              </div>
              <div className={s.qMeta}>
                <label>
                  <span className={ps.label}>Answer is</span>
                  <select className={ps.select} value={q.kind} onChange={(e) => setQ(qi, 'kind', e.target.value)} aria-label="Kind of answer">
                    <option value="program">an LCC program (.a, .bin or .hex) — run</option>
                    <option value="written">written, or any other file — a TA reads it</option>
                  </select>
                </label>
                <label style={{ flex: 1 }}>
                  <span className={ps.label}>File name contains <span className={ps.muted}>(optional, comma separated)</span></span>
                  <input type="text" className={ps.input} value={q.patterns} onChange={(e) => setQ(qi, 'patterns', e.target.value)} placeholder="c0401" aria-label="File name contains" spellCheck={false} />
                </label>
                {policy && (
                  <label className={s.check} style={{ marginTop: 22 }} title="Optional work never costs points">
                    <input type="checkbox" checked={q.is_optional} onChange={(e) => setQ(qi, 'is_optional', e.target.checked)} /> Optional
                  </label>
                )}
              </div>
              <textarea className={ps.textarea} rows={2} style={{ fontFamily: 'inherit', fontSize: 13, minHeight: 40 }} value={q.description} onChange={(e) => setQ(qi, 'description', e.target.value)} placeholder="Description (optional)" />

              <details className={s.key} open={!!q.key_text}>
                <summary>Answer key <span className={ps.muted}>(optional — stays on the server, TAs only)</span></summary>
                <textarea className={ps.textarea} rows={6} value={q.key_text} onChange={(e) => setQ(qi, 'key_text', e.target.value)} spellCheck={false} aria-label="Answer key"
                  placeholder={q.kind === 'written' ? 'The right answer. It is shown next to each student\'s work when you grade.' : "Paste the key's .a source. It fills in the expected output below, and a submission that copies it is pointed out to you."} />
                {q.kind !== 'written' && (
                  <div className={s.panelRow} style={{ marginTop: 6 }}>
                    <button type="button" className={ps.btn} disabled={!q.key_text.trim() || keyBusy != null} onClick={() => fillFromKey(qi)}>
                      {keyBusy === qi ? <span className={ps.spinner} /> : <Play size={13} />} Run the key to fill in the expected output
                    </button>
                    {keyErr[qi] && <span className={`${ps.small} ${s.fail}`}>{keyErr[qi]}</span>}
                  </div>
                )}
              </details>
              {q.kind === 'written' ? (
                <p className={`${ps.p} ${ps.small} ${ps.muted}`} style={{ margin: '8px 0 0' }}>
                  Counts as attempted when a file is named for this question, or when an answer labelled with the question number is found in a
                  {' '}<code className={ps.code}>.txt</code> or <code className={ps.code}>.docx</code> the student uploaded. PDFs and photos are left for you to check.
                </p>
              ) : (
                <div className={s.qCases}>
                  {q.testCases.length === 0 && (
                    <span className={`${ps.small} ${ps.muted}`}>No expected output: the program is still run and its output shown to you, but the comment cannot say whether it is right.</span>
                  )}
                  {q.testCases.map((c, i) => (
                    <div key={c.id ?? `new-${i}`} className={s.tc}>
                      <div className={s.tcHead}>
                        <span className={`${ps.muted} ${ps.small}`}>#{i + 1}</span>
                        <input type="text" className={ps.input} value={c.name} onChange={(e) => setCase(qi, i, 'name', e.target.value)} placeholder={policy ? 'output' : `Test ${i + 1}`} />
                        {!policy && (
                          <>
                            <label className={`${ps.small} ${ps.muted}`}>weight</label>
                            <input type="number" className={ps.input} min="0" step="any" value={c.weight} onChange={(e) => setCase(qi, i, 'weight', e.target.value)} />
                          </>
                        )}
                        <button type="button" className={s.iconBtn} onClick={() => moveCase(qi, i, -1)} disabled={i === 0} title="Move up"><ArrowUp size={14} /></button>
                        <button type="button" className={s.iconBtn} onClick={() => moveCase(qi, i, 1)} disabled={i === q.testCases.length - 1} title="Move down"><ArrowDown size={14} /></button>
                        <button type="button" className={s.iconBtn} onClick={() => removeCase(qi, i)} disabled={q.testCases.length === 1 && !policy} title="Remove"><Trash2 size={14} /></button>
                      </div>
                      <div className={s.tcRow}>
                        <div>
                          <label className={ps.label}>stdin</label>
                          <textarea className={ps.textarea} value={c.stdin} onChange={(e) => setCase(qi, i, 'stdin', e.target.value)} placeholder="one input per line" spellCheck={false} />
                        </div>
                        <div>
                          <label className={ps.label}>expected stdout</label>
                          <textarea className={ps.textarea} value={c.expected_stdout} onChange={(e) => setCase(qi, i, 'expected_stdout', e.target.value)} placeholder="exact program output" spellCheck={false} />
                        </div>
                      </div>
                    </div>
                  ))}
                  <button type="button" className={ps.btn} onClick={() => addCase(qi)}><Plus size={14} /> {policy ? 'Add expected output' : 'Add test case'}</button>
                </div>
              )}
            </div>
          ))}
          <button type="button" className={ps.btn} onClick={addQuestion}><Plus size={14} /> Add question</button>

          <div className={ps.cardRow} style={{ marginTop: 20, justifyContent: 'flex-end' }}>
            <Link to={editing ? `/autograder/${id}` : '/autograder'} className={ps.btn}>Cancel</Link>
            <button type="submit" className={ps.btnPrimary} disabled={saving}>
              {saving ? <span className={ps.spinner} /> : <Save size={14} />} {editing ? 'Save changes' : 'Create assignment'}
            </button>
          </div>
        </form>
      )}
    </Page>
  );
}
