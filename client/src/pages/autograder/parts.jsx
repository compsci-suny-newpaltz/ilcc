/* Pieces both ways of grading share: a drop-down menu, the file tabs + viewer, and one test case's result. */
import { useEffect, useRef, useState } from 'react';
import { Download, Check, X, ChevronDown, ChevronRight, FileText, Paperclip } from 'lucide-react';
import ps from '../../components/Page.module.css';
import s from './autograder.module.css';
import { api } from '../../lib/api';
import { fileUrl, fmtIn } from './util';

/* A button that drops a list of choices; it closes on a choice, a click elsewhere, or Esc. */
export function Menu({ label, children }) {
  const ref = useRef(null);
  useEffect(() => {
    const close = (e) => {
      const el = ref.current;
      if (el?.open && (e.type === 'keydown' ? e.key === 'Escape' : !el.contains(e.target))) el.open = false;
    };
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', close);
    return () => { document.removeEventListener('pointerdown', close); document.removeEventListener('keydown', close); };
  }, []);
  return (
    <details className={s.menu} ref={ref}>
      <summary className={ps.btn}>{label}</summary>
      <div className={s.menuList} onClick={() => { ref.current.open = false; }}>{children}</div>
    </details>
  );
}

/*
 * File tabs, the "Map to" select and the viewer. `fid`/`setFid` live in the parent so a question can jump to its file.
 * With a timeZone, each file also says when it was handed in (it matters when a student handed in twice).
 */
export function FilesPane({ row, files, questions, fid, setFid, refresh, timeZone, empty = 'No files in this submission.' }) {
  const [mapErr, setMapErr] = useState('');
  const [mapping, setMapping] = useState(false);
  const file = files.find((f) => f.id === fid) || files[0] || null;

  const remap = async (questionId) => {
    if (!file) return;
    setMapping(true); setMapErr('');
    try {
      await api(`/grader/submissions/${row.submission_id}/files/${file.id}`, { method: 'PUT', body: { questionId } });
      await refresh();
    } catch (e) { setMapErr(e.message); } finally { setMapping(false); }
  };

  if (files.length === 0) return <div className={`${ps.card} ${ps.empty}`}>{empty}</div>;
  return (
    <>
      <div className={s.fileTabs} role="tablist">
        {files.map((f) => (
          <button key={f.id} role="tab" aria-selected={f.id === file?.id} type="button"
            className={`${s.fileTab} ${f.id === file?.id ? s.fileTabActive : ''}`} onClick={() => setFid(f.id)} title={f.name}>
            <span>{f.name}</span>
            <span className={s.extBadge}>{f.ext || '?'}</span>
            {f.question_number != null && <span className={s.qBadge}>Q{f.question_number}</span>}
          </button>
        ))}
      </div>
      {file && (
        <>
          <div className={s.viewerBar}>
            {file.ext === 'a' ? <FileText size={14} className={ps.muted} /> : <Paperclip size={14} className={ps.muted} />}
            <span className={ps.muted}>
              {file.mime || ''}{file.size != null ? ` · ${file.size.toLocaleString()} B` : ''}
              {timeZone && file.submitted_at ? ` · handed in ${fmtIn(file.submitted_at, timeZone)}` : ''}
            </span>
            <label className={ps.small} style={{ marginLeft: 'auto', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              Map to
              <select className={ps.select} value={file.question_id ?? ''} disabled={mapping} onChange={(e) => remap(e.target.value === '' ? null : Number(e.target.value))}>
                {questions.map((q) => <option key={q.id} value={q.id}>Q{q.number}{q.title ? ` — ${q.title}` : ''}</option>)}
                <option value="">attachment (not graded)</option>
              </select>
              {mapping && <span className={ps.spinner} />}
            </label>
            <a className={ps.btn} href={fileUrl(row.submission_id, file.id)} download={file.name} style={{ padding: '3px 8px', marginLeft: 0 }}><Download size={12} /> Download</a>
          </div>
          {mapErr && <div className={s.error}>{mapErr}</div>}
          <FileViewer key={file.id} submissionId={row.submission_id} file={file} />
        </>
      )}
    </>
  );
}

export function FileViewer({ submissionId, file }) {
  const url = fileUrl(submissionId, file.id);
  const [text, setText] = useState(null);
  const [err, setErr] = useState('');
  const isText = !!file.is_text;
  useEffect(() => {
    if (!isText) return undefined;
    let live = true;
    api(`/grader/submissions/${submissionId}/files/${file.id}`, { raw: true })
      .then(async (r) => { if (!r.ok) throw new Error(`HTTP ${r.status}`); const t = await r.text(); if (live) setText(t); })
      .catch((e) => live && setErr(e.message));
    return () => { live = false; };
  }, [submissionId, file.id, isText]);

  if (isText) {
    if (err) return <div className={s.error}>Could not load file: {err}</div>;
    if (text === null) return <div className={ps.empty}><span className={ps.spinner} /></div>;
    return (
      <pre className={`${ps.pre} ${s.source} ${s.viewer}`}>
        <div className={s.lineWrap}>
          {text.replace(/\n$/, '').split('\n').map((l, i) => <div key={i} className={s.line}><span>{l || ' '}</span></div>)}
        </div>
      </pre>
    );
  }
  if (file.ext === 'pdf') return <iframe title={file.name} src={url} className={s.frame} style={{ height: '70vh' }} />;
  return (
    <div className={s.dl}>
      <Paperclip size={22} />
      <span>{file.name} is a binary file ({file.ext || 'unknown'}) — no preview.</span>
      <a className={ps.btnPrimary} href={url} download={file.name}><Download size={14} /> Download</a>
    </div>
  );
}

/* One test case of one question. `plain` hides the weight (the lab policy does not score by weight). */
export function Case({ t, plain = false }) {
  const [open, setOpen] = useState(t.passed === false);
  const notRun = t.passed == null;
  const hasBody = t.passed === false || !!t.error;
  return (
    <div className={s.case}>
      <div className={s.caseHead} onClick={() => hasBody && setOpen((o) => !o)}>
        {hasBody ? (open ? <ChevronDown size={14} /> : <ChevronRight size={14} />) : <span style={{ width: 14 }} />}
        {notRun ? <span style={{ width: 15 }} /> : t.passed ? <Check size={15} className={s.pass} /> : <X size={15} className={s.fail} />}
        <strong>{t.name || t.test_name}</strong>
        {notRun && <span className={`${ps.small} ${ps.muted}`}>not run</span>}
        {!plain && <span className={`${ps.small} ${ps.muted}`}>w {t.weight}</span>}
        {t.runtime_ms != null && <span className={`${ps.small} ${ps.muted}`}>{t.runtime_ms} ms</span>}
      </div>
      {hasBody && open && (
        <div className={s.caseBody}>
          {t.error && <pre className={s.errBox}>{t.error}</pre>}
          {t.diff?.length > 0 && (
            <table className={s.diff}>
              <thead><tr><th>line</th><th>expected</th><th>actual</th></tr></thead>
              <tbody>
                {t.diff.map((d, i) => (
                  <tr key={i}>
                    <td>{d.line}</td>
                    <td className={s.diffExp}>{d.expected ?? <i className={ps.muted}>(none)</i>}</td>
                    <td className={s.diffAct}>{d.actual ?? <i className={ps.muted}>(none)</i>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {t.passed === false && !t.diff?.length && t.actual_stdout != null && (
            <><div className={ps.label}>actual stdout</div><pre className={ps.pre} style={{ margin: 0 }}>{t.actual_stdout || '(empty)'}</pre></>
          )}
        </div>
      )}
    </div>
  );
}
