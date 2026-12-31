/* Collapsible "How the autograder works & setup" explainer (top of /autograder). */
import { useState } from 'react';
import { ChevronDown, ChevronRight, CircleHelp } from 'lucide-react';
import ps from '../../components/Page.module.css';
import s from './autograder.module.css';
import { ANSWERS_URL, REPO_URL } from '../../lib/repo';

const GUIDE_URL = `${REPO_URL}/blob/main/docs/AUTOGRADER.md`;

const KEY = 'ilcc.autograder.howto.v1';
const readOpen = () => { try { return localStorage.getItem(KEY) !== 'collapsed'; } catch { return true; } };

const C = ({ children }) => <code className={ps.code}>{children}</code>;

const STEPS = [
  ['Create the lab once', <><b>New assignment</b> opens on the next lab, already filled in with its questions, answers and expected output. Set the due date (the lab sheet's deadline). Leave <b>Lab policy</b> selected: 15 points, −2 for each question not attempted, −2 for each full day late, 0 when nothing was handed in. An attempt earns full credit, right or wrong.</>],
  ['Check what the lab asks for', <>One question per program or written answer. If this term's sheet is different, remove questions or type program names into <b>Add several at once</b> (<C>c0401 c0402 c0403</C>). The answers come from the private <a href={ANSWERS_URL} target="_blank" rel="noreferrer">answer key</a>: its zip is uploaded on the same page, once.</>],
  ['Upload the Brightspace zip', <>In Brightspace: Assignments → the lab's menu → <b>View Submissions</b>, show every student on one page, select them all and press <b>Download</b>. Leave the zip as it is and choose it under <b>Upload zip</b> on the lab's grade page. Hand-in times, resubmissions and the comments students typed are read from it.</>],
  ['Check the matrix, then Import', <>Rows are students, columns are questions. Each cell is the file that answers that question, matched by its name. Fix a cell that is wrong; a question the student skipped stays empty.</>],
  ['Every program is run and a grade is drafted', <>Each <C>.a</C>, <C>.bin</C> and <C>.hex</C> file is assembled and run. What is wrong goes into the comment (<C>c0403 does not assemble (line 7: …)</C>) and costs nothing. Students on the class list with nothing in the zip get 0.</>],
  ['Make your calls', <><b>Needs your call</b> lists what the autograder will not decide for you: a PDF it cannot read, a file for the wrong problem, the same program handed in twice, a resubmission after the deadline, a file that matches the key, a comment a student left in Brightspace. Open the student to say attempted or not, excuse lateness, or edit the comment.</>],
  ['Confirm', <><b>Confirm the N that need no decision</b> does the routine ones in one click; the rest you confirm one by one. Nothing is sent to students from here.</>],
  ['Export', <><b>Gradebook</b> is the spreadsheet: each deduction, the total and the comment. <b>Brightspace grades</b> is the file Grades → Enter Grades → Import takes; it carries scores only, because that import has no column for comments. Before the first import, check that the number at the start of a student's folder in the download is their Org Defined ID in the Classlist: Brightspace matches students by it.</>],
];

export default function HowItWorks() {
  const [open, setOpen] = useState(readOpen);
  const toggle = () => setOpen((o) => { try { localStorage.setItem(KEY, o ? 'collapsed' : 'open'); } catch { /* ignore */ } return !o; });

  return (
    <div className={`${ps.card} ${s.howto}`}>
      <button type="button" className={s.howtoHead} onClick={toggle} aria-expanded={open}>
        {open ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
        <CircleHelp size={16} className={ps.calloutIcon} style={{ marginTop: 0 }} />
        <span>How the autograder works &amp; setup</span>
        {!open && <span className={`${ps.small} ${ps.muted}`}>— lab → questions → Brightspace zip → drafted grades → your calls → confirm → export</span>}
      </button>
      {open && (
        <div className={s.howtoBody}>
          <ol className={s.steps}>
            {STEPS.map(([t, body], i) => (
              <li key={i}><b>{t}.</b> <span className={ps.muted}>{body}</span></li>
            ))}
          </ol>
          <div className={s.naming}>
            <div className={s.namingTitle}>File naming for students</div>
            <p className={`${ps.p} ${ps.small}`} style={{ marginBottom: 8 }}>
              The program's own name is best: <C>c0401.a</C>. A question number also works: <C>&lt;anything&gt;q&lt;N&gt;.&lt;ext&gt;</C>, with any lab, chapter or homework prefix.
            </p>
            <div className={s.namingCols}>
              <div>
                <div className={`${ps.small} ${ps.muted}`}>Matched automatically</div>
                <div className={s.exList}>
                  {['c0401.a', 'lab5_c0401.a', 'lab7q3.a', 'ch5p12.a', 'Q1.bin', 'labtwo_q1.txt'].map((n) => <C key={n}>{n}</C>)}
                </div>
              </div>
              <div>
                <div className={`${ps.small} ${ps.muted}`}>Run: <C>.a</C> <C>.bin</C> <C>.hex</C>. Kept for you to read:</div>
                <div className={s.exList}>{['.txt', '.pdf', '.docx', '.c', '.lst', '.e'].map((n) => <C key={n}>{n}</C>)}</div>
              </div>
            </div>
            <p className={`${ps.p} ${ps.small} ${ps.muted}`} style={{ margin: '8px 0 0' }}>
              Nothing is lost if a student names a file oddly: you can fix any match in the import matrix or on the student panel. Files are matched by position in the
              list only when every program is there and none says which question it answers, so a skipped question cannot shift the ones after it.
            </p>
          </div>
          <p className={`${ps.p} ${ps.small} ${ps.muted}`} style={{ margin: '10px 0 0' }}>
            An assignment can instead be graded by <b>test cases</b> (the score is the weight of the cases a program passes): pick it under <i>How it is graded</i> when you create the assignment.
            {' '}The <a href={GUIDE_URL} target="_blank" rel="noreferrer">full guide</a> has every rule the autograder applies.
          </p>
        </div>
      )}
    </div>
  );
}
