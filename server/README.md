# ILCC server

One Node process: Express 5 for the API, `ws` for the two WebSockets, and SQLite
(`better-sqlite3`) for everything that is stored. In production the same process also serves
the built client from `client/dist`.

```bash
npm ci
npm run dev      # node --watch index.js, on :3000
npm test         # vitest
npm run lint     # eslint
```

For a local `.env` and how to sign in without the campus proxy, see the
[root README](../README.md#run-it-locally).

## Layout

```
index.js                 Wires the routes, the static client and the WebSocket upgrade.
src/config.js            The only place environment variables are read.
src/db/index.js          Opens the SQLite file and applies db/migrations/*.sql in order.
src/middleware/auth.js   Identity from the proxy's headers, and the role gates.
src/routes/              One file per API area (below).
src/services/            The work behind the routes (below).
src/web_ilcc/            The assembler and the interpreter.
src/demos/               The demo programs the editor offers.
src/textbookSources.json The file names Lab Configuration may publish.
src/courseLabs.json      What each lab of the course asks for, without answers. A new lab is filled in from it.
src/reference/           A vendored copy of upstream interactive_lccjs. Nothing requires it.
db/migrations/           The schema, as numbered SQL files.
scripts/                 gen-cuh63-golden.py: records the real lcc's output for the corpus test.
test/                    vitest suites and their fixtures.
```

## Who may call what

There is no login in this app. The campus proxy (Traefik with forward-auth) signs people in
and adds `X-Hydra-User`, `X-Hydra-Email` and `X-Hydra-Roles` to the request. The server
believes those headers only when the request comes from an address in `TRUSTED_PROXY_CIDR`
and, in production, also carries `X-Hydra-Proxy-Secret` equal to `HYDRA_PROXY_SECRET`.
Otherwise it deletes them before any route runs (`stripForgedHeaders`).

A signed-in person's role comes from the `staff` table: `admin`, `ta`, or none (a student).
Faculty are made admin on their first request, `SEED_ADMINS` are made admin at start, and
admins add TAs. `requireSSO` lets any signed-in person through, `requireRole('ta')` lets TAs
and admins through, `requireRole('admin')` admins only.

## HTTP API

All paths are under `/api`. In production the public URL has the prefix (`/ilcc/api/...`),
which the proxy strips before the request reaches the pod.

| Path | Who | What |
|---|---|---|
| `GET /health`, `GET /ready` | anyone | Liveness (version, uptime) and readiness (database and downloads folder reachable). |
| `GET /me` | anyone | `{ email, netid, role }`, or `{ anonymous: true }`. `?login=1` redirects to the campus login. |
| `GET /demos`, `GET /demos/:name` | anyone | The demo programs. |
| `GET /downloads/manifest` | anyone | The list of course files with sizes and checksums. |
| `GET /downloads/:file` | signed in | One course file. `POST /downloads/_rescan` (admin) rebuilds the list. |
| `GET /materials`, `/materials/:id`, `/materials/textbook`, `/materials/textbook/toc` | signed in | Slides, read straight out of the course zip, and the textbook. |
| `GET /grader/labs`, `GET /grader/labs/:id` | signed in | Published labs (starter files for the editor's Import). |
| `GET/POST /grader/labs/admin`, `PUT /grader/labs/admin/:id` | TA | Lab Configuration. The same router is also mounted at `/labs`. |
| `GET/POST /staff`, `DELETE /staff/:email` | admin | The staff list. |
| `/grader/*` | TA | The autograder (next table). |
| `GET /assignments/open`, `POST /submissions`, `GET /submissions/mine` | signed in | A student's own view. See the note below. |

The autograder, all under `/api/grader` and all TA-only:

| Path | What |
|---|---|
| `GET /settings` | What a new lab starts from: the course time zone, the policy's numbers, the course's labs with their questions, the lab to open with, and whether the answer key is on the site. |
| `POST /answer-key` | Adds a zip of answers to the site's answer key, replacing an answer to the same question. |
| `POST /answer-key/find` | The answer to each question of a lab, with the output a book program should print. |
| `GET/POST /assignments`, `GET/PUT/DELETE /assignments/:id` | Labs with their questions, cases and policy numbers. |
| `POST /assignments/:id/test-cases`, `PUT/DELETE /test-cases/:id` | Single test cases (older clients). |
| `POST /parse-submissions` | Reads a Brightspace zip and returns the student-by-question table. Stores nothing. |
| `POST /submissions/import` | Stores the zip's students and files with the mapping the TA confirmed. Work that is exactly what was imported before is left alone, grade and all. |
| `POST /submissions/bulk` | Stores one program per student from JSON, without a zip (older clients). |
| `POST /submissions/:id/grade`, `POST /assignments/:id/grade-all` | Grade one student, or the lab. With `?only=new` the lab call grades only what came in since the last run, which is what the page does after an import. |
| `GET /assignments/:id/results` | Every student's row for the lab page. |
| `GET /submissions/:id`, `/source`, `/files/:fileId` | One student: files, runs, marks, review cases. |
| `PUT /submissions/:id/files/:fileId` | Map a file to another question, or to none. |
| `PUT /submissions/:id/grade` | Set the score and the comment by hand. |
| `PUT /submissions/:id/marks/:questionId` | The TA's call: attempted or not, or back to the autograder's. |
| `PUT /submissions/:id/late` | Excuse lateness, or set the days. |
| `PUT /submissions/:id/confirm`, `POST /assignments/:id/confirm-all` | Confirm one grade, or every grade without an open case. |
| `GET /assignments/:id/gradebook.csv` | The gradebook with deductions and comments. |
| `GET /assignments/:id/export.csv` | Scores in the format of Brightspace's grade import. |
| `GET/POST /roster`, `DELETE /roster/:id` | The class list of a term. |
| `POST /run-key` | Runs an answer key and returns its output, for the expected-output field. |

**Student submissions.** `POST /submissions` stores and grades a program under the signed-in
student's own address, and `GET /submissions/mine` lists them. The client has no button that
calls it: labs are handed in on Brightspace. A Brightspace import is stored under
`<id>@import`, not under the student's address, so it never shows up in a student's list.
`GET /submissions/mine` never returns expected outputs or answer keys.

## WebSockets

Both are public, limited to `MAX_SESSIONS_PER_IP` per address, and closed when idle.

`/api/run` runs a program to the end:

```
→ { type: 'start', code, loadPoint? }      ← { type: 'output', text }
→ { type: 'input', text }                  ← { type: 'input_request' }
                                           ← { type: 'error', message }
                                           ← { type: 'done' }
```

`/api/debug` loads a program and steps it. It adds `step`, `continue` and `breakpoints` from
the client, and `memory_init`, `line_map`, `step_result` (a diff of registers, flags and
memory) and `breakpoints_ack` from the server. The message lists are at the top of
`src/routes/run.js` and `src/routes/debug.js`.

## The engine

`src/web_ilcc/assembler.js` and `interpreter.js` are a JavaScript implementation of the
course's `lcc`. Programs run inside the server process, not in a worker or a container: the
interpreter stops a program after 500,000 instructions ("Possible infinite loop"), and the
autograder gives up on a run after `GRADER_TIMEOUT_MS`. The engine was written as a command
line tool that exits on an error; `index.js` sets a global that makes it throw instead, so a
bad program cannot end the server.

Students run the real `lcc` as well, so the engine has to agree with it. Three suites guard
that: `cuh63-corpus.test.js` runs every program of the textbook package and compares the
output with what the real `lcc` 6.3 printed (`test/fixtures/cuh63`), and `cmp-flags`,
`memory-slack` and `ldr-str-offset` pin single behaviours. CI repeats the corpus against the
built image. When you change the engine, add a test and say how the real `lcc` behaves.

Some differences from the real `lcc` are known and still open: `.orig`, `.org`, `brb`, `trap`
and `#` constants are rejected, and a `.word` with a binary constant or a value that does not
fit in 16 bits assembles as 0 without an error. If a student's program behaves differently
here, check it with `lcc` before you call it wrong.

## The autograder

| File | Job |
|---|---|
| `services/submissions-zip.js` | Reads a Brightspace download: one student per ID, merged hand-ins, times in `COURSE_TZ`, comments from `index.html`. |
| `services/submissions.js` | Stores a student's files, and keeps a TA's earlier file mappings when the same file comes in again. |
| `services/criteria.js` | The rules, as functions without any I/O: which file answers which question, whether a question was attempted, late days, the score, the comment, the review cases. |
| `services/grader.js` | Runs the programs (`runTestCase`), records the marks, and calls `criteria.settle`. |
| `services/answer-key.js` | The answers staff uploaded (table `answer_key`) and which question each belongs to. |
| `routes/grader.js`, `routes/policy.js` | The API above. |

An assignment is graded in one of two modes (`assignments.grading_mode`):

- `completion`, the lab policy: start from `points`, take off `question_penalty` for every
  required question that was not attempted and `late_penalty` for every full day late.
  Running a program only shapes the comment.
- `tests`: the score is the weight of the test cases a program passes.

A TA's calls are stored apart from the autograder's own result (`question_marks.attempted_by_ta`,
`submissions.late_excused`, `late_days_override`, `grades.draft_score` and `draft_feedback`),
so grading again never overwrites a decision and a hand edit never hides the draft.
[docs/AUTOGRADER.md](../docs/AUTOGRADER.md) describes the rules as a TA sees them.

## Database

One SQLite file at `DB_PATH`, in WAL mode. `src/db/index.js` applies every file in
`db/migrations/` that is not yet listed in `schema_migrations`, in name order, each in a
transaction. To change the schema, add the next numbered file. Never edit one that has
shipped: the live database has already run it.

```
staff
assignments ─┬─ questions ─── test_cases
             └─ submissions ─┬─ submission_files   every uploaded file, text or binary
                             ├─ results            one row per test case run
                             ├─ question_marks     attempted or not, the note, the TA's call
                             └─ grades             score and comment, plus the autograder's draft
roster                        the class list of a term
labs                          Lab Configuration
answer_key                    the answers staff uploaded, from which a new lab is filled in
```

Student work and the answers are in this file. Treat a copy of it like the Brightspace download itself.

## Tests

```bash
npm test                          # everything
npx vitest run test/policy.test.js
npm test -- --coverage
```

`test/setup.js` gives each run its own temporary database and downloads folder, so tests never
touch `server/data`. `test/helpers.js` builds requests that carry the identity headers the way
the proxy would. The fixtures use made-up students only. Do not add a real Brightspace
download to this repository, even to reproduce a bug: rebuild the case with invented names.

| Suite | Covers |
|---|---|
| `auth` | Trusted and forged identity headers, the role gates. |
| `ws` | The run and debug sockets. |
| `cuh63-corpus`, `cmp-flags`, `memory-slack`, `ldr-str-offset` | The engine against the real `lcc`. |
| `criteria` | The grading rules, without a database. |
| `policy` | The lab policy through the API: import, calls, late days, confirm, exports, class list. |
| `grader`, `grader-v2` | Test-case grading, the Brightspace zip, file mapping. |
| `labs`, `downloads` | Lab Configuration and the course files. |
