/*
 * student.js — what a signed-in student can do. Mounted at /api behind requireSSO.
 *   GET  /assignments/open       — assignments currently accepting submissions
 *   POST /submissions            — submit the editor's code; auto-graded
 *                                  body {assignmentId, source} (one program → lowest question)
 *                                  or   {assignmentId, files:[{questionNumber, name, content}]}
 *   GET  /submissions/mine       — my submissions with score/feedback (never expected outputs)
 *
 * A lab graded by the lab policy ('completion' mode) shows its score and
 * comment only once a TA has confirmed them: until then they are a draft.
 * Such a lab also stays open after its due date (late work costs points per
 * full day, it is not refused); a TA closes it with "Open for submissions".
 */
const express = require('express');
const db      = require('../db');
const config  = require('../config');
const { gradeSubmission } = require('../services/grader');
const { storeSubmission, questionIdFor, questionsFor } = require('../services/submissions');

const router = express.Router();
const bad = (msg, status = 400) => Object.assign(new Error(msg), { status });

const q = {
  open: db.prepare(`SELECT id, title, chapter, description, due_at FROM assignments
    WHERE is_open = 1 AND (grading_mode = 'completion' OR due_at IS NULL OR due_at > datetime('now')) ORDER BY due_at IS NULL, due_at, id`),
  get:  db.prepare('SELECT id, is_open, due_at, grading_mode, points FROM assignments WHERE id = ?'),
  mine: db.prepare(`SELECT s.id, s.assignment_id, a.title, s.submitted_at, s.status,
      g.score, g.max_score, g.feedback, g.graded_at, a.grading_mode, s.confirmed_at
    FROM submissions s JOIN assignments a ON a.id = s.assignment_id
    LEFT JOIN grades g ON g.submission_id = s.id
    WHERE s.student_email = ? ORDER BY s.submitted_at DESC`),
  mineResults: db.prepare(`SELECT t.name, r.passed, r.error, r.runtime_ms FROM results r
    JOIN test_cases t ON t.id = r.test_case_id WHERE r.submission_id = ? ORDER BY t.ordinal, t.id`),
};

router.get('/assignments/open', (req, res) => res.json(q.open.all()));

router.post('/submissions', async (req, res, next) => {
  try {
    const { assignmentId, source, files } = req.body || {};
    const a = q.get.get(assignmentId);
    if (!a) throw bad('assignment not found', 404);
    const late = a.due_at && new Date(a.due_at) < new Date();
    if (!a.is_open || (late && a.grading_mode !== 'completion')) throw bad('assignment is closed', 403);

    const questions = questionsFor(assignmentId);
    let rows;
    if (Array.isArray(files)) {
      if (!files.length) throw bad('files[] must not be empty');
      rows = files.map((f, i) => {
        if (typeof f?.content !== 'string' || !f.content.trim()) throw bad(`files[${i}]: content required`);
        const questionId = questionIdFor(questions, f.questionNumber);
        if (f.questionNumber != null && questionId == null) throw bad(`files[${i}]: no question ${f.questionNumber} in this assignment`);
        return { name: String(f.name || `q${f.questionNumber ?? i + 1}.a`), content: f.content, questionId, mappedBy: 'student' };
      });
    } else {
      if (typeof source !== 'string' || !source.trim()) throw bad('source required');
      rows = [{ name: 'submission.a', content: source, questionId: questions[0]?.id ?? null, mappedBy: 'student' }];
    }
    const bytes = rows.reduce((n, f) => n + Buffer.byteLength(f.content), 0);
    if (bytes > config.maxCodeBytes) throw bad('source too large', 413);

    const { id } = storeSubmission({ assignmentId, email: req.user.email, name: req.user.netid, turnedInAt: new Date().toISOString() }, rows);
    const g = await gradeSubmission(id);
    const draft = a.grading_mode === 'completion';
    res.status(201).json({ id, score: draft ? null : g.score, maxScore: g.maxScore, provisional: draft || undefined,
      results: g.results.map(r => ({ name: r.name, questionNumber: r.questionNumber, passed: r.passed, error: r.error })) });
  } catch (e) { next(e); }
});

router.get('/submissions/mine', (req, res) => {
  const rows = q.mine.all(req.user.email).map(({ grading_mode, confirmed_at, ...r }) => {
    const draft = grading_mode === 'completion' && !confirmed_at;
    return { ...r, ...(draft ? { score: null, feedback: '', graded_at: null, provisional: true } : {}), results: q.mineResults.all(r.id) };
  });
  res.json(rows);
});

module.exports = router;
