import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import AssignmentForm from './AssignmentForm';
import { api } from '../../lib/api';

vi.mock('../../lib/api', () => ({ api: vi.fn() }));
vi.mock('../../components/Page', () => ({ default: ({ children, title }) => <main><h1>{title}</h1>{children}</main> }));

const LABS = [
  { title: 'Lab 4', chapter: 3, questions: [{ number: 22, title: 'Ch3 Q22', kind: 'written' }] },
  { title: 'Lab 5', chapter: 4, questions: [{ number: 1, title: 'c0401' }, { number: 2, title: 'c0402', is_optional: true }] },
];
const ANSWERS = {
  'Ch3 Q22': { key_text: 'a written answer', testCases: [] },
  c0401: { key_text: '  halt ; one', testCases: [{ name: 'output', stdin: '', expected_stdout: 'one\n' }] },
  c0402: { key_text: '  halt ; two', testCases: [{ name: 'output', stdin: '', expected_stdout: 'two\n' }] },
};
let hasKey; let saved;
beforeEach(() => {
  hasKey = true; saved = null;
  vi.mocked(api).mockImplementation(async (path, { body } = {}) => {
    if (path === '/grader/settings') return { time_zone: 'America/New_York', labs: LABS, labs_from: 'Fall 2026', next_lab: 'Lab 5', answer_key: hasKey ? { files: 3, updated_at: '2026-12-30 23:00:00' } : { files: 0, updated_at: null } };
    if (path === '/grader/answer-key/find') return { answers: body.questions.map((q) => (hasKey && ANSWERS[q.title]) || null) };
    if (path === '/grader/answer-key') { hasKey = true; return { added: 3, files: 3, updated_at: '2026-12-30 23:00:00' }; }
    if (path === '/grader/assignments') { saved = body; return { id: 7 }; }
    if (path === '/grader/assignments/7') return { id: 7, title: 'Lab 5', grading_mode: 'completion', questions: [{ id: 1, number: 1, title: 'c0401', key_text: '  halt ; one', testCases: [] }] };
    throw new Error(`unexpected ${path}`);
  });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const open = (at = '/autograder/new') => render(
  <MemoryRouter initialEntries={[at]}>
    <Routes>
      <Route path="/autograder/new" element={<AssignmentForm />} />
      <Route path="/autograder/:id/edit" element={<AssignmentForm />} />
      <Route path="/autograder/:id" element={<p>saved</p>} />
    </Routes>
  </MemoryRouter>,
);
const titles = () => screen.getAllByLabelText('Question title').map((x) => x.value);
const keys = () => screen.getAllByLabelText('Answer key').map((x) => x.value);

it('opens on the next lab with its questions, answers and expected output, ready to save', async () => {
  const user = userEvent.setup();
  open();
  expect(await screen.findByLabelText('Start from')).toHaveValue('Lab 5');
  expect(titles()).toEqual(['c0401', 'c0402']);
  expect(keys()).toEqual(['  halt ; one', '  halt ; two']);
  await user.click(screen.getByRole('button', { name: 'Create assignment' }));
  await screen.findByText('saved');
  expect(saved).toMatchObject({
    title: 'Lab 5', chapter: 4, points: 15, grading_mode: 'completion',
    questions: [
      { number: 1, title: 'c0401', kind: 'program', is_optional: false, key_text: '  halt ; one', testCases: [{ name: 'output', expected_stdout: 'one\n' }] },
      { number: 2, title: 'c0402', is_optional: true, key_text: '  halt ; two' },
    ],
  });
});

it('switches to another lab, and asks first when the questions were edited', async () => {
  const user = userEvent.setup();
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
  open();
  await user.selectOptions(await screen.findByLabelText('Start from'), 'Lab 4');
  await waitFor(() => expect(titles()).toEqual(['Ch3 Q22']));
  expect(keys()).toEqual(['a written answer']);
  expect(confirm).not.toHaveBeenCalled();
  await user.type(screen.getByLabelText('Question title'), ' (fixed)');
  await user.selectOptions(screen.getByLabelText('Start from'), '');
  expect(confirm).toHaveBeenCalledOnce();
  expect(titles()).toEqual(['Ch3 Q22 (fixed)']);
  confirm.mockReturnValue(true);
  await user.selectOptions(screen.getByLabelText('Start from'), '');
  await waitFor(() => expect(titles()).toEqual(['']));
});

it('says when the answers are not on the site, and fills them in once the zip is uploaded', async () => {
  hasKey = false;
  const user = userEvent.setup();
  open();
  expect(await screen.findByText('The answers are not on this site yet')).toBeInTheDocument();
  expect(titles()).toEqual(['c0401', 'c0402']);
  expect(keys()).toEqual(['', '']);
  await user.upload(screen.getByLabelText('Answer key zip'), new File(['zip'], 'ilcc-answers-main.zip', { type: 'application/zip' }));
  await waitFor(() => expect(keys()).toEqual(['  halt ; one', '  halt ; two']));
  expect(screen.queryByText('The answers are not on this site yet')).not.toBeInTheDocument();
});

it('questions added by name get their answer too, also in a lab that exists', async () => {
  const user = userEvent.setup();
  open('/autograder/7/edit');
  await user.type(await screen.findByLabelText('Add several at once'), 'c0402 c0499{Enter}');
  await waitFor(() => expect(keys()).toEqual(['  halt ; one', '  halt ; two', '']));
  expect(titles()).toEqual(['c0401', 'c0402', 'c0499']);
  expect(screen.queryByLabelText('Start from')).not.toBeInTheDocument();
});
