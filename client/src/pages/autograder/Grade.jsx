/*
 * /autograder/:id — results table + a full-width student drawer under it:
 * file tabs / viewer / mapping on the left, per-question results and the
 * grade on the right.
 *
 * An assignment is graded one of two ways (a.grading_mode):
 *   'completion'  the lab policy — attempt is credit, points off for a question
 *                 not attempted and for full days late; the autograder drafts
 *                 the score and comment, a TA confirms (PolicyGrade.jsx)
 *   'tests'       the score is the weight of the test cases a program passes
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  Pencil, Upload, Play, Download, X, ChevronRight, ChevronLeft, RefreshCw, Save, Bot, User, Users,
} from 'lucide-react';
import Page from '../../components/Page';
import ps from '../../components/Page.module.css';
import s from './autograder.module.css';
import { api } from '../../lib/api';
import { fmtDate, fmtScore, exportUrl, confirmedExportUrl, gradebookUrl, needsCall, plural, policyLine, sortFiles } from './util';
import { Case, FilesPane, Menu } from './parts';
import { PolicySummary, PolicyTable, PolicyStudent } from './PolicyGrade';
import ZipModal from './ZipModal';
import RosterModal from './RosterModal';

const statusBadge = (st) => ({ graded: ps.badgeOk, error: ps.badgeErr, grading: ps.badgeWarn }[st] || '');
const inField = (t) => { const tag = t?.tagName; return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || t?.isContentEditable; };

/* Per-question chip state by test cases: 'pass' (all cases passed), 'fail' (some failed / no file), 'none' (not graded). */
const qState = (q) => {
  const rs = q.results || [];
  if (!rs.length || rs.every((r) => r.passed == null)) return 'none';
  return rs.every((r) => r.passed) ? 'pass' : 'fail';
};

const SHOW = {
  all: () => true,
  review: needsCall,
  open: (r) => !r.confirmed_at && !r.pending,
  absent: (r) => r.is_missing,
};

export default function Grade() {
  const { id } = useParams();
  const [a, setA] = useState(null);
  const [rows, setRows] = useState([]);
  const [sel, setSel] = useState(null);       // submission_id
  const [filter, setFilter] = useState('');
  const [show, setShow] = useState('all');
  const [sort, setSort] = useState('name');
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const [zip, setZip] = useState(false);
  const [roster, setRoster] = useState(false);
  const [offerGrade, setOfferGrade] = useState(false);
  const drawerRef = useRef(null);

  const loadA = useCallback(() => api(`/grader/assignments/${id}`).then(setA), [id]);
  const loadRows = useCallback(() => api(`/grader/assignments/${id}/results`).then((r) => setRows(r || [])), [id]);
  useEffect(() => {
    setErr('');
    Promise.all([loadA(), loadRows()]).catch((e) => setErr(e.message));
  }, [loadA, loadRows]);

  const policy = a?.grading_mode === 'completion';
  const questions = useMemo(() => [...(a?.questions || [])].sort((x, y) => (x.number ?? 0) - (y.number ?? 0)), [a]);
  const caseCount = questions.reduce((n, q) => n + (q.testCases?.length || 0), 0);

  const visible = useMemo(() => {
    const q = filter.trim().toLowerCase();
    let v = rows;
    if (q) v = v.filter((r) => [r.student_name, r.student_email, r.org_defined_id].some((x) => (x || '').toLowerCase().includes(q)));
    if (policy) v = v.filter(SHOW[show] || SHOW.all);
    const nameOf = (r) => r.student_name || r.student_email || '';
    /* A lab graded by the policy lists students the way Brightspace's gradebook does: by last name. */
    const last = (r) => (policy ? nameOf(r).trim().split(/\s+/).slice(-1)[0] : '');
    const byName = (x, y) => last(x).localeCompare(last(y)) || nameOf(x).localeCompare(nameOf(y));
    /* Students who handed in nothing go to the bottom, the way the gradebook lists them. */
    const absentLast = (x, y) => (x.is_missing ? 1 : 0) - (y.is_missing ? 1 : 0);
    v = [...v].sort((x, y) => {
      if (sort === 'score') return (y.score ?? -1) - (x.score ?? -1) || byName(x, y);
      if (sort === 'scoreAsc') return (x.score ?? -1) - (y.score ?? -1) || byName(x, y);
      if (sort === 'review') return (needsCall(y) ? 1 : 0) - (needsCall(x) ? 1 : 0) || absentLast(x, y) || byName(x, y);
      return absentLast(x, y) || byName(x, y);
    });
    return v;
  }, [rows, filter, sort, show, policy]);

  const current = rows.find((r) => r.submission_id === sel) || null;
  const idx = visible.findIndex((r) => r.submission_id === sel);
  const go = useCallback((d) => {
    const i = visible.findIndex((r) => r.submission_id === sel);
    const n = visible[(i < 0 ? (d > 0 ? -1 : visible.length) : i) + d];
    if (n) setSel(n.submission_id);
  }, [visible, sel]);

  // ←/→ (and j/k) navigation; ignored while typing or when a modal is open
  useEffect(() => {
    const h = (e) => {
      if (zip || roster || inField(e.target)) return;
      if (e.key === 'ArrowRight' || e.key === 'j') { go(1); e.preventDefault(); }
      else if (e.key === 'ArrowLeft' || e.key === 'k') { go(-1); e.preventDefault(); }
      else if (e.key === 'Escape' && sel != null) setSel(null);
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [go, zip, roster, sel]);

  useEffect(() => {
    if (sel != null && drawerRef.current) drawerRef.current.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [sel]);

  const run = async (label, fn) => {
    setBusy(label); setErr(''); setMsg('');
    try { await fn(); } catch (e) { setErr(e.message); } finally { setBusy(''); }
  };
  /* onlyNew: after an upload, grade what came in and leave what is already graded (and confirmed) alone. */
  const gradeAll = (before = '', onlyNew = false) => run('gradeAll', async () => {
    const r = await api(`/grader/assignments/${id}/grade-all${onlyNew ? '?only=new' : ''}`, { method: 'POST' });
    setMsg(`${before}Graded ${r.graded}/${r.total}${r.errors ? `, ${r.errors} error(s)` : ''}.`);
    setOfferGrade(false);
    await Promise.all([loadRows(), loadA()]);
  });
  const gradeOne = () => current && run('gradeOne', async () => {
    await api(`/grader/submissions/${current.submission_id}/grade`, { method: 'POST' });
    await loadRows();
  });
  const confirmAll = () => run('confirmAll', async () => {
    const r = await api(`/grader/assignments/${id}/confirm-all`, { method: 'POST' });
    setMsg(`Confirmed ${r.confirmed}.${r.needReview ? ` ${r.needReview} still need${r.needReview === 1 ? 's' : ''} your call.` : ''}${r.notGraded ? ` ${r.notGraded} not graded yet.` : ''}`);
    await loadRows();
  });

  const onImported = (n, opts) => {
    if (!opts?.keepOpen) setZip(false);
    const said = `Imported ${plural(n, 'submission')}${opts?.unchanged ? ` (${opts.unchanged} unchanged)` : ''}. `;
    /* A lab graded by the policy goes straight from the zip to drafted grades. */
    if (policy) { gradeAll(said, true); return; }
    setMsg(said.trim()); setOfferGrade(true);
    Promise.all([loadRows(), loadA()]).catch((e) => setErr(e.message));
  };

  const actions = a && (
    <div className={s.actions}>
      <Link to={`/autograder/${id}/edit`} className={ps.btn}><Pencil size={13} /> Edit</Link>
      <button className={ps.btn} onClick={() => setZip(true)}><Upload size={13} /> Upload zip</button>
      <button className={ps.btn} onClick={() => gradeAll()} disabled={!!busy || rows.length === 0} title={policy ? 'Runs every program again. Your calls and confirmed grades are kept unless a result changes.' : undefined}>
        {busy === 'gradeAll' ? <span className={ps.spinner} /> : <Play size={13} />} {policy ? 'Re-grade all' : 'Grade all'}
      </button>
      {policy ? (
        <>
          <button className={ps.btn} onClick={() => setRoster(true)}><Users size={13} /> Class list</button>
          <Menu label={<><Download size={13} /> Export</>}>
            <a href={gradebookUrl(id)} download><b>Gradebook</b><span>every student with the deductions, the total and the comment (CSV)</span></a>
            <a href={confirmedExportUrl(id)} download><b>Brightspace grades, confirmed only</b><span>the file Brightspace imports; scores only, it has no column for comments</span></a>
            <a href={exportUrl(id)} download><b>Brightspace grades, drafts included</b><span>the same file with the grades you have not confirmed yet</span></a>
          </Menu>
        </>
      ) : (
        <a className={ps.btn} href={exportUrl(id)} download><Download size={13} /> Export CSV</a>
      )}
    </div>
  );

  return (
    <Page title={a ? a.title : 'Grade'} wide actions={actions}>
      {err && <div className={s.error}>{err}</div>}
      {!a && !err && <div className={ps.empty}><span className={ps.spinner} /></div>}
      {a && (
        <>
          <div className={s.header}>
            <div className={s.headerLeft}>
              <h2>{a.title}</h2>
              {a.chapter != null && <span className={ps.badge}>ch. {a.chapter}</span>}
              <span className={`${ps.badge} ${a.is_open ? ps.badgeOk : ''}`}>{a.is_open ? 'open' : 'closed'}</span>
              {policy ? (
                <span className={`${ps.small} ${ps.muted}`}>{policyLine(a)} · {plural(questions.length, 'question')}</span>
              ) : (
                <span className={`${ps.small} ${ps.muted}`}>due {fmtDate(a.due_at)} · {plural(questions.length, 'question')} · {caseCount} test cases · {rows.length} submissions</span>
              )}
            </div>
            {busy === 'gradeAll' && policy ? <span className={`${ps.small} ${ps.muted}`}><span className={ps.spinner} /> running every program…</span>
              : msg && <span className={`${ps.small} ${ps.muted}`} role="status">{msg}</span>}
          </div>
          {offerGrade && (
            <div className={ps.callout}>
              <Play size={16} className={ps.calloutIcon} />
              <div className={ps.cardRow} style={{ flex: 1 }}>
                <span>Submissions imported. Run the autograder on everything now?</span>
                <span style={{ display: 'flex', gap: 6 }}>
                  <button className={ps.btnPrimary} onClick={() => gradeAll()} disabled={!!busy}>Grade all now</button>
                  <button className={ps.btn} onClick={() => setOfferGrade(false)}>Later</button>
                </span>
              </div>
            </div>
          )}
          {policy && questions.length === 0 && (
            <div className={`${ps.callout} ${ps.calloutWarn}`}>
              <Pencil size={16} className={ps.calloutIcon} />
              <span>This lab has no questions yet, so there is nothing to check. <Link to={`/autograder/${id}/edit`}>Add what the lab asks for</Link>, then upload the zip.</span>
            </div>
          )}

          {policy && <PolicySummary rows={rows} busy={busy} onConfirmAll={confirmAll} onOpen={setSel} />}

          <div className={s.listTools}>
            <input className={ps.input} placeholder="Filter students…" value={filter} onChange={(e) => setFilter(e.target.value)} style={{ maxWidth: 280 }} aria-label="Filter students" />
            {policy && (
              <select className={ps.select} value={show} onChange={(e) => setShow(e.target.value)} title="Show" aria-label="Show">
                <option value="all">Everyone</option>
                <option value="review">Needs your call</option>
                <option value="open">Not confirmed yet</option>
                <option value="absent">Nothing handed in</option>
              </select>
            )}
            <select className={ps.select} value={sort} onChange={(e) => setSort(e.target.value)} title="Sort" aria-label="Sort">
              <option value="name">Name</option>
              {policy && <option value="review">Needs your call first</option>}
              <option value="score">Score ↓</option>
              <option value="scoreAsc">Score ↑</option>
            </select>
            <span className={`${ps.small} ${ps.muted}`} style={{ marginLeft: 'auto' }}>
              click a row · <span className={s.kbd}>←</span> <span className={s.kbd}>→</span> prev / next student · <span className={s.kbd}>Esc</span> close
            </span>
          </div>

          {visible.length === 0 ? (
            <div className={`${ps.card} ${ps.empty}`}>
              {rows.length ? 'No matches.' : policy
                ? 'No submissions yet. Upload the Brightspace zip for this lab: every program in it is run and a score and comment are drafted for each student.'
                : 'No submissions yet. Students can submit from the editor, or upload a Brightspace zip.'}
            </div>
          ) : policy ? (
            <PolicyTable a={a} rows={visible} sel={sel} onSelect={setSel} />
          ) : (
            <div className={s.tableWrap}>
              <table className={`${ps.table} ${s.results}`}>
                <thead>
                  <tr>
                    <th>Student</th><th>OrgDefinedId</th><th>Submitted</th><th>Files</th><th>Questions</th><th>Score</th><th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {visible.map((r) => (
                    <tr key={r.submission_id} className={r.submission_id === sel ? s.rowActive : ''} onClick={() => setSel(r.submission_id === sel ? null : r.submission_id)}>
                      <td><strong>{r.student_name || r.student_email || `#${r.submission_id}`}</strong></td>
                      <td className={`${ps.small} ${ps.muted}`}>{r.org_defined_id || r.student_email || ''}</td>
                      <td className={`${ps.small} ${ps.muted} ${s.num}`}>{fmtDate(r.submitted_at)}</td>
                      <td className={s.num}>{r.files?.length ?? 0}</td>
                      <td>
                        <span className={s.chips}>
                          {(r.questions || []).map((q) => {
                            const st = qState(q);
                            const rs = q.results || [];
                            const passed = rs.filter((x) => x.passed).length;
                            const title = st === 'none' ? `Q${q.number}: not graded` : `Q${q.number}: ${passed}/${rs.length} passed${q.file_id ? '' : ' (no file)'}`;
                            return (
                              <span key={q.question_id ?? q.number} title={title}
                                className={`${s.chip} ${st === 'pass' ? s.chipPass : st === 'fail' ? s.chipFail : s.chipNone}`}>
                                Q{q.number}
                              </span>
                            );
                          })}
                        </span>
                      </td>
                      <td className={`${s.score} ${s.num}`}>{fmtScore(r.score, r.max_score)}</td>
                      <td><span className={`${ps.badge} ${statusBadge(r.status)}`}>{r.status || 'pending'}</span></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {current && (
            <div className={s.drawer} ref={drawerRef}>
              {policy ? (
                <PolicyStudent
                  key={current.submission_id}
                  a={a} row={current} questions={questions}
                  pos={{ i: idx, n: visible.length }}
                  onPrev={() => go(-1)} onNext={() => go(1)} onClose={() => setSel(null)}
                  onRegrade={gradeOne} busy={busy === 'gradeOne'}
                  refresh={loadRows}
                />
              ) : (
                <StudentPanel
                  key={current.submission_id}
                  row={current}
                  questions={questions}
                  pos={{ i: idx, n: visible.length }}
                  onPrev={() => go(-1)} onNext={() => go(1)} onClose={() => setSel(null)}
                  onRegrade={gradeOne} busy={busy === 'gradeOne'}
                  refresh={loadRows}
                />
              )}
            </div>
          )}
        </>
      )}
      {zip && <ZipModal assignmentId={id} onClose={() => setZip(false)} onImported={onImported} />}
      {roster && a && <RosterModal assignmentId={id} term={a.term} onClose={() => setRoster(false)} onChanged={loadRows} />}
    </Page>
  );
}

/* ---------- student drawer (graded by test cases) ---------- */

function StudentPanel({ row, questions, pos, onPrev, onNext, onClose, onRegrade, busy, refresh }) {
  const files = useMemo(() => sortFiles(row.files), [row.files]);
  const [fid, setFid] = useState(files[0]?.id ?? null);

  return (
    <>
      <div className={s.drawerHead}>
        <h3>{row.student_name || row.student_email || `#${row.submission_id}`}</h3>
        <span className={`${ps.small} ${ps.muted}`}>{row.org_defined_id || row.student_email || ''}</span>
        <span className={`${ps.small} ${ps.muted}`}>submitted {fmtDate(row.submitted_at)}</span>
        <span className={s.score}>{fmtScore(row.score, row.max_score)}</span>
        <span className={`${ps.badge} ${statusBadge(row.status)}`}>{row.status || 'pending'}</span>
        <div className={s.drawerNav}>
          <button className={ps.btn} onClick={onRegrade} disabled={busy}>{busy ? <span className={ps.spinner} /> : <RefreshCw size={13} />} Re-grade this student</button>
          <button className={ps.btn} onClick={onPrev} disabled={pos.i <= 0} title="Previous student (←)"><ChevronLeft size={14} /> Prev</button>
          <span className={`${ps.small} ${ps.muted} ${s.num}`}>{pos.i + 1} / {pos.n}</span>
          <button className={ps.btn} onClick={onNext} disabled={pos.i < 0 || pos.i >= pos.n - 1} title="Next student (→)">Next <ChevronRight size={14} /></button>
          <button className={s.iconBtn} onClick={onClose} aria-label="Close" title="Close (Esc)"><X size={14} /></button>
        </div>
      </div>

      <div className={s.drawerBody}>
        <div style={{ minWidth: 0 }}>
          <FilesPane row={row} files={files} questions={questions} fid={fid} setFid={setFid} refresh={refresh} />
          <h3 className={ps.h3}>Test results</h3>
          {(row.questions || []).length === 0 ? <div className={`${ps.card} ${ps.empty}`}>This assignment has no questions.</div>
            : (row.questions || []).map((q) => <QuestionResults key={q.question_id ?? q.number} q={q} files={files} onPick={setFid} />)}
        </div>

        <GradePanel row={row} onSaved={refresh} />
      </div>
    </>
  );
}

function QuestionResults({ q, files, onPick }) {
  const rs = q.results || [];
  const passed = rs.filter((r) => r.passed).length;
  const file = q.file_id != null ? files.find((f) => f.id === q.file_id) : null;
  const st = qState(q);
  return (
    <div className={s.qResult}>
      <div className={s.qResultHead}>
        <span className={`${s.chip} ${st === 'pass' ? s.chipPass : st === 'fail' ? s.chipFail : s.chipNone}`}>Q{q.number}</span>
        <strong>{q.title || `Question ${q.number}`}</strong>
        {file ? (
          <button type="button" className={`${ps.code} ${s.fileLink}`} onClick={() => onPick(file.id)} title="Show this file" style={{ cursor: 'pointer' }}>{file.name}</button>
        ) : <span className={`${ps.badge} ${ps.badgeErr}`}>no file mapped</span>}
        <span className={`${ps.small} ${ps.muted}`} style={{ marginLeft: 'auto' }}>
          {st !== 'none' ? `${passed}/${rs.length} passed · ${fmtScore(q.score, q.max)}` : 'not graded'}
        </span>
      </div>
      {st !== 'none' && <div className={s.cases}>{rs.map((t) => <Case key={t.test_case_id ?? t.name} t={t} />)}</div>}
    </div>
  );
}

function GradePanel({ row, onSaved }) {
  const [score, setScore] = useState(row.score ?? '');
  const [feedback, setFeedback] = useState(row.feedback || '');
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState('');
  const [saved, setSaved] = useState(false);
  const timer = useRef();

  // Re-grade / remap changes the row → reflect the new autograded score unless the TA is mid-edit.
  const dirty = useRef(false);
  useEffect(() => { if (!dirty.current) { setScore(row.score ?? ''); setFeedback(row.feedback || ''); } }, [row.score, row.feedback]);

  const save = async (e) => {
    e?.preventDefault();
    setSaving(true); setErr(''); setSaved(false);
    try {
      await api(`/grader/submissions/${row.submission_id}/grade`, { method: 'PUT', body: { score: score === '' ? null : Number(score), feedback } });
      dirty.current = false;
      setSaved(true); clearTimeout(timer.current); timer.current = setTimeout(() => setSaved(false), 2000);
      await onSaved();
    } catch (ex) { setErr(ex.message); } finally { setSaving(false); }
  };

  const byBot = !row.graded_by_email || row.graded_by_email === 'autograder';
  return (
    <form className={`${ps.card} ${s.panel}`} onSubmit={save}>
      <h3 className={ps.h3} style={{ marginTop: 0 }}>Grade</h3>
      <label className={ps.label} style={{ marginTop: 0 }}>Score <span className={ps.muted}>/ {row.max_score ?? '?'}</span></label>
      <input className={ps.input} type="number" step="any" min="0" max={row.max_score ?? undefined} value={score} onChange={(e) => { dirty.current = true; setScore(e.target.value); }} />
      <label className={ps.label}>Feedback</label>
      <textarea className={ps.textarea} rows={8} value={feedback} onChange={(e) => { dirty.current = true; setFeedback(e.target.value); }} placeholder="Shown to the student and exported to Brightspace." />
      {err && <div className={s.error}>{err}</div>}
      <div className={s.panelRow} style={{ marginTop: 12 }}>
        <button type="submit" className={ps.btnPrimary} disabled={saving}>{saving ? <span className={ps.spinner} /> : <Save size={14} />} Save</button>
        {saved && <span className={`${ps.small} ${s.pass}`}>Saved</span>}
      </div>
      <p className={`${ps.small} ${ps.muted}`} style={{ marginTop: 12, display: 'flex', alignItems: 'center', gap: 6 }}>
        {row.graded_at ? (
          byBot ? <><Bot size={13} /> graded by autograder</> : <><User size={13} /> graded by {row.graded_by_email}</>
        ) : 'not graded yet'}
      </p>
      {row.graded_at && <p className={`${ps.small} ${ps.muted}`} style={{ marginTop: 2 }}>{fmtDate(row.graded_at)}</p>}
    </form>
  );
}
