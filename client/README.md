# ILCC client

The site's front end: React 19, React Router, CodeMirror 6, built with Vite 8. Styles are CSS
Modules next to each component, and the icons are `lucide-react`. There is no state library
and no UI kit.

```bash
npm ci
npm run dev        # http://localhost:5173, forwards /api (and the WebSockets) to :3000
npm test           # vitest with jsdom
npm run build      # writes dist/
npm run lint       # eslint
```

Start the server first (`cd ../server && npm run dev`): the editor needs it to assemble and
run anything. Signing in locally is described in the
[root README](../README.md#run-it-locally).

## Pages

| Route | Folder under `src/pages` | Who |
|---|---|---|
| `/` | `ilcc` | Everyone. The editor, the terminal, and the debugger with its CPU, memory and stack panels. |
| `/setup` | `setup` | Everyone. Installing the real `lcc`. |
| `/docs` | `docs` | Everyone. The LCC reference, rendered from `src/data/isa.json`. |
| `/faq` | `faq` | Everyone. Entries are in `faq.jsx`. |
| `/examples` | `examples` | Everyone. |
| `/downloads` | `downloads` | Signed in. Course software and the textbook. |
| `/materials` | `materials` | Signed in. Slides and the textbook viewer. |
| `/my-submissions` | `my-submissions` | Signed in. |
| `/autograder/*` | `autograder` | TAs and admins. |
| `/labs` | `labs` | TAs and admins. Lab Configuration. |

`App.jsx` holds this table as routes. `RequireRole` wraps the pages that need a sign-in or a
staff role and shows everyone else a sign-in link or a "Staff only" notice. That is a
convenience, not the protection: the server checks the role again on every request.

Every page except the editor is loaded on demand, so the editor's bundle stays small.
`src/pages/home` is an empty placeholder that no route uses.

## Where things are

```
src/App.jsx          Routes.
src/pages/           One folder per page.
src/components/      What several pages share: the page frame, menus, the staff dialog.
src/hooks/           useMe (who is signed in), useRunProgram and useDebugSession (the two
                     WebSockets), shortcuts, theme, tour.
src/editor/          The CodeMirror language for LCC assembly and the breakpoint gutter.
src/lib/api.js       fetch wrapper: JSON in and out, throws on an error status.
src/lib/repo.js      The repository links (bug reports, the answer key).
src/data/isa.json    The instruction reference shown on /docs.
src/data/textbook/   The textbook's C programs, which the editor's Import pastes in as comments.
src/tour/            Steps of the guided tours.
```

The autograder page, `src/pages/autograder`:

| File | Shows |
|---|---|
| `Assignments.jsx` | The list of labs. |
| `AssignmentForm.jsx` | A lab: due date, how it is graded, the questions, answer keys. A new one comes filled in, and the answer key is uploaded here. |
| `Grade.jsx` | A lab's page: Upload zip, Export, Class list, and the test-case view. |
| `PolicyGrade.jsx` | The lab-policy view: the class table, **Needs your call**, and a student's panel. |
| `ZipModal.jsx` | The student-by-question table shown before an import. |
| `RosterModal.jsx` | The class list. |
| `HowItWorks.jsx` | The collapsible explainer at the top of the page. |
| `parts.jsx`, `util.js` | Shared pieces: the file viewer, the export menu, date and label helpers. |

The rules themselves are on the server (`server/src/services/criteria.js`). The client only
shows what the server settled and sends the TA's calls back.

## The base path

In production the site lives under `/ilcc`. Build with `VITE_BASE=/ilcc/` and Vite puts the
prefix into `import.meta.env.BASE_URL`. Everything reads it from there: the router's
`basename`, every `fetch` (through `API` in `hooks/useMe.jsx`), the WebSocket URLs, and the
links in `index.html`. Never write `/api/...` or `/ilcc/...` as a literal path in a
component, or the page breaks either locally or in production.

`VITE_API_PROXY` changes where the dev server forwards `/api` (default
`http://localhost:3000`).

## Tests and lint

`npm test` runs the suites next to the code (`*.test.js`, `*.test.jsx`) in jsdom:
`data/isa.test.js` checks that the reference lists exactly the mnemonics and directives the
server's assembler accepts, so update `isa.json` when the assembler changes. There are no
browser (end-to-end) tests in the repository: the `test:e2e` script has nothing to run yet.

`npm run lint` currently reports findings in the editor code that predate the lint rules
(`pages/ilcc`, `hooks/useMe.jsx`, `pages/downloads`, `pages/materials`). CI therefore runs
`npm run lint:ci`, which prints them without failing. Keep new code clean, and check only
your own files with `npx eslint src/pages/autograder`.

## Help text is documentation too

The FAQ (`pages/faq/faq.jsx`), the setup page, the tours and the autograder's explainer
(`HowItWorks.jsx`) describe how the site behaves. When you change behaviour, change them in
the same pull request.
