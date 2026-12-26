/*
 * Upload a Brightspace submissions zip → parse (no contents) → mapping matrix
 * (student × question) → import (re-sends the zip + mapping overrides).
 *
 * The server proposes which file answers which question (by the program name
 * or the question number in the file name) and says when each student handed
 * the work in; the TA only fixes what it got wrong.
 */
import { useMemo, useState } from 'react';
import { X, Upload, AlertTriangle } from 'lucide-react';
import ps from '../../components/Page.module.css';
import s from './autograder.module.css';
import { api } from '../../lib/api';
import { fmtIn, plural, qLabel } from './util';

const NONE = '';
const isA = () => true;                                   // any file type may be graded/mapped
const isAsm = (f) => (f.ext || '').toLowerCase() === 'a';

export default function ZipModal({ assignmentId, onClose, onImported }) {
  const [file, setFile] = useState(null);
  const [students, setStudents] = useState(null);
  const [questions, setQuestions] = useState([]);
  const [index, setIndex] = useState(null);
  const [meta, setMeta] = useState(null);        // { due_at, grading_mode, time_zone }
  const [pick, setPick] = useState({});          // `${orgId}\0${qnum}` -> fileName | ''
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const [unmapped, setUnmapped] = useState(null);
  const [absent, setAbsent] = useState(0);       // class-list students with nothing in this zip

  const key = (st, qn) => `${st.orgDefinedId}\0${qn}`;

  const parse = async (f) => {
    if (!f) return;
    setErr(''); setBusy('parse'); setUnmapped(null); setFile(f);
    try {
      const fd = new FormData(); fd.append('zip', f);
      const r = await api(`/grader/parse-submissions?assignmentId=${encodeURIComponent(assignmentId)}`, { method: 'POST', body: fd });
      const qs = [...(r.questions || [])].sort((x, y) => (x.number ?? 0) - (y.number ?? 0));
      setQuestions(qs);
      setIndex(r.index || null);
      setMeta(r.assignment || null);
      setStudents(r.students || []);
      // Pre-select what the server proposes; an older server only gives each file a number.
      const p = {};
      for (const st of r.students || []) {
        for (const q of qs) {
          const hit = st.suggested
            ? st.files.find((x) => x.name === st.suggested[q.number])
            : st.files.find((x) => isAsm(x) && x.questionNumber === q.number) || st.files.find((x) => x.questionNumber === q.number);
          p[key(st, q.number)] = hit ? hit.name : NONE;
        }
      }
      setPick(p);
    } catch (e) { setErr(e.message); setStudents(null); } finally { setBusy(''); }
  };

  const setPickFor = (st, qn, name) => setPick((p) => {
    const n = { ...p, [key(st, qn)]: name };
    // one file ↔ one question: unassign that file from any other question of the same student
    if (name) for (const q of questions) if (q.number !== qn && n[key(st, q.number)] === name) n[key(st, q.number)] = NONE;
    return n;
  });

  /* { orgDefinedId: { fileName: questionNumber|null } } for every .a file. */
  const mapping = useMemo(() => {
    if (!students) return {};
    const m = {};
    for (const st of students) {
      const byFile = {};
      for (const f of st.files) if (isA(f)) byFile[f.name] = null;
      for (const q of questions) { const nm = pick[key(st, q.number)]; if (nm) byFile[nm] = q.number; }
      m[st.orgDefinedId || st.displayName] = byFile;
    }
    return m;
  }, [students, questions, pick]);

  const stats = useMemo(() => {
    if (!students) return null;
    let mappedCells = 0; let missing = 0; let guessed = 0;
    for (const st of students) for (const q of questions) {
      const nm = pick[key(st, q.number)];
      /* A written answer usually sits in a shared document, so an empty cell there is not a missing file. */
      if (!nm) { if (q.kind !== 'written') missing++; } else { mappedCells++; const f = st.files.find((x) => x.name === nm); if (f?.questionGuessed) guessed++; }
    }
    return { mappedCells, missing, guessed, withFiles: students.filter((st) => st.files.length).length, late: students.filter((st) => st.daysLate > 0).length };
  }, [students, questions, pick]);

  const importAll = async () => {
    setErr(''); setBusy('import');
    try {
      const fd = new FormData();
      fd.append('zip', file);
      fd.append('assignmentId', String(assignmentId));
      fd.append('mapping', JSON.stringify(mapping));
      const r = await api('/grader/submissions/import', { method: 'POST', body: fd });
      const un = r.unmapped || [];
      setAbsent(r.missing || 0);
      const info = { unchanged: r.unchanged || 0, absent: r.missing || 0 };
      if (un.length) { setUnmapped(un); setBusy(''); onImported(r.count ?? r.ids?.length ?? 0, { ...info, keepOpen: true }); }
      else onImported(r.count ?? r.ids?.length ?? students.length, info);
    } catch (e) { setErr(e.message); setBusy(''); }
  };

  return (
    <div className={s.overlay} onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className={`${s.modal} ${s.modalWide}`} role="dialog" aria-modal="true">
        <div className={s.modalHead}>
          <h3>Upload Brightspace zip</h3>
          <button className={s.iconBtn} onClick={onClose} aria-label="Close"><X size={16} /></button>
        </div>
        <p className={`${ps.p} ${ps.small} ${ps.muted}`}>
          In Brightspace: Assignments → the lab's menu → View Submissions, show every student on one page, select them all and press Download.
          Upload the zip as it is: the folder names carry each student's name and number and when the work was handed in.
          Files are matched to questions by the program name or question number in the file name
          (<code className={ps.code}>c0401.a</code>, <code className={ps.code}>lab4q5.a</code> → Q5). You can upload a newer download of the same lab at any time:
          only students whose files changed are graded again, and your decisions are kept.
        </p>
        <input type="file" accept=".zip,application/zip" className={ps.input} disabled={!!busy} onChange={(e) => parse(e.target.files?.[0])} />
        {err && <div className={s.error}>{err}</div>}
        {busy === 'parse' && <div className={ps.empty}><span className={ps.spinner} /> parsing…</div>}

        {unmapped && (
          <div className={`${ps.callout} ${ps.calloutWarn}`}>
            <AlertTriangle size={16} className={ps.calloutIcon} />
            <div>
              <b>Imported.</b> {unmapped.length} program file{unmapped.length === 1 ? ' was' : 's were'} kept as attachments because no question could be found for {unmapped.length === 1 ? 'it' : 'them'}:
              <ul className={s.fileList} style={{ marginTop: 6 }}>
                {unmapped.map((u, i) => <li key={i}>{u.name || u.student} — {u.file}{u.reason ? <span className={ps.muted}> ({u.reason})</span> : null}</li>)}
              </ul>
              <span className={ps.small}>
                You can give each one a question from the student panel on the grade page.
                {absent > 0 && <> {plural(absent, 'student')} on the class list handed nothing in and {absent === 1 ? 'was' : 'were'} added at the bottom.</>}
              </span>
            </div>
          </div>
        )}

        {students && busy !== 'parse' && !unmapped && (
          <>
            <p className={`${ps.p} ${ps.small}`} style={{ marginTop: 12 }}>
              <b>{students.length}</b> student{students.length === 1 ? '' : 's'} · {stats.withFiles} with files ·{' '}
              {questions.length} question{questions.length === 1 ? '' : 's'} · {stats.mappedCells} mapped
              {stats.guessed > 0 && <> · <span className={`${ps.badge} ${ps.badgeWarn}`}>{stats.guessed} guessed</span></>}
              {stats.missing > 0 && <> · <span className={`${ps.badge} ${ps.badgeErr}`}>{stats.missing} missing</span></>}
              {stats.late > 0 && <> · <span className={`${ps.badge} ${ps.badgeWarn}`}>{stats.late} a full day or more late</span></>}
              {index?.hasIndex && <span className={ps.muted}> · times and student comments read from index.html</span>}
            </p>
            {questions.length === 0 && (
              <div className={`${ps.callout} ${ps.calloutWarn}`}>
                <AlertTriangle size={16} className={ps.calloutIcon} />
                <div>This assignment has no questions yet — every file will be imported as an attachment. Add questions first to grade.</div>
              </div>
            )}
            <div className={s.tableWrap}>
              <table className={`${ps.table} ${s.matrix}`}>
                <thead>
                  <tr>
                    <th>Student</th>
                    {questions.map((q) => <th key={q.number} title={q.title ? `Question ${q.number}: ${q.title}` : ''}>{qLabel(q)}{q.kind === 'written' ? <span className={ps.muted}> (written)</span> : null}</th>)}
                    <th>Attachments</th>
                  </tr>
                </thead>
                <tbody>
                  {students.map((st) => {
                    const aFiles = st.files.filter(isA);
                    const others = st.files.filter((f) => !isA(f));
                    const merged = (st.folders?.length || 0) > 1;
                    return (
                      <tr key={st.orgDefinedId}>
                        <td>
                          <div className={s.matrixName}>{st.displayName}</div>
                          <div className={`${ps.small} ${ps.muted}`}>
                            {st.orgDefinedId || '—'}
                            {merged && <> <span className={`${ps.badge} ${ps.badgeWarn}`} title={st.folders.join('\n')}>resubmit merged</span></>}
                          </div>
                          {st.submittedAt && (
                            <div className={`${ps.small} ${ps.muted}`}>
                              {fmtIn(st.submittedAt, meta?.time_zone)}
                              {st.daysLate > 0 && <> <span className={`${ps.badge} ${ps.badgeWarn}`}>{plural(st.daysLate, 'day')} late</span></>}
                              {st.comment && <> <span className={ps.badge} title={st.comment}>left a comment</span></>}
                            </div>
                          )}
                        </td>
                        {questions.map((q) => {
                          const nm = pick[key(st, q.number)] ?? NONE;
                          const f = nm ? aFiles.find((x) => x.name === nm) : null;
                          return (
                            <td key={q.number} className={s.matrixCell}>
                              {aFiles.length === 0 ? <span className={`${ps.badge} ${ps.badgeErr}`}>missing</span> : (
                                <>
                                  <select className={`${ps.select} ${!nm ? s.selectMissing : ''}`} value={nm} onChange={(e) => setPickFor(st, q.number, e.target.value)} aria-label={`${st.displayName} Q${q.number}`}>
                                    <option value={NONE}>— none —</option>
                                    {aFiles.map((x) => <option key={x.name} value={x.name}>{x.name}</option>)}
                                  </select>
                                  {!nm && (q.kind === 'written'
                                    ? <span className={`${ps.small} ${ps.muted}`} title="Written answers are looked for inside the student's text and Word files when the lab is graded">read from their documents</span>
                                    : <span className={`${ps.badge} ${ps.badgeErr}`}>missing</span>)}
                                  {f?.questionGuessed && <span className={`${ps.badge} ${ps.badgeWarn}`} title="Question number was guessed from the filename — check it">guessed</span>}
                                  {f?.mappedBy === 'ta' && f.questionNumber === q.number && <span className={ps.badge} title="You chose this file for this question earlier">your choice</span>}
                                </>
                              )}
                            </td>
                          );
                        })}
                        <td className={s.matrixAtt}>
                          {others.length === 0 ? <span className={ps.muted}>—</span> : (
                            <>
                              <span className={`${ps.small} ${ps.muted}`}>{others.length}</span>
                              <ul className={s.fileList}>
                                {others.map((x) => <li key={x.name}><span className={s.extBadge}>{x.ext || '?'}</span> {x.name}</li>)}
                              </ul>
                            </>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}

        <div className={s.modalFoot}>
          <button className={ps.btn} onClick={onClose}>{unmapped ? 'Close' : 'Cancel'}</button>
          {!unmapped && (
            <button className={ps.btnPrimary} disabled={!students || !stats?.withFiles || !!busy} onClick={importAll}>
              {busy === 'import' ? <span className={ps.spinner} /> : <Upload size={14} />} Import {stats?.withFiles ? `${stats.withFiles} student${stats.withFiles === 1 ? '' : 's'}` : ''}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
