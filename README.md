# ILCC

A web assembler, interpreter and step debugger for the **LCC** (Low Cost Computer), the 16-bit
teaching machine from *C and C++ Under the Hood*, used in the computer architecture course at
SUNY New Paltz. It also hosts the course downloads and slides, and gives TAs an autograder for
the labs.

Live at **https://hydra.newpaltz.edu/ilcc**.

## What is in it

| For | What | Sign-in |
|---|---|---|
| Everyone | The editor: write LCC assembly, run it, debug it step by step with breakpoints, share a program as a link. Bundled demos, the LCC reference (`/docs`), the FAQ (`/faq`) and install steps for the real `lcc` (`/setup`). | none |
| Students | Course software and textbook (`/downloads`), slides (`/materials`), and published lab starter files through the editor's **Import → Lab**. | campus SSO |
| TAs and professors | The **autograder** (`/autograder`), **Lab Configuration** (`/labs`), and the staff list. | SSO plus a staff role |

Faculty become admins the first time they sign in. An admin adds TAs under the account menu →
**Staff**.

## The autograder in one paragraph

A TA creates a lab, uploads the class's Brightspace download, and gets a drafted score and
comment for every student: each program is assembled and run, attempts and late days are
counted by the course's lab policy, and anything a person has to decide is listed under
**Needs your call**. The TA confirms the grades and exports them. The full guide, with the
rules the site applies, is in [docs/AUTOGRADER.md](docs/AUTOGRADER.md).

## Repository layout

```
client/                React 19 + Vite 8 + CodeMirror 6. See client/README.md.
server/                Express 5 + ws + SQLite. See server/README.md.
server/src/web_ilcc/   The assembler and interpreter the site runs.
server/src/reference/  A vendored copy of upstream interactive_lccjs. Not used at runtime.
docs/                  AUTOGRADER.md (TA guide) and DEPLOY.md (how the site is hosted).
scripts/               One-off tools for the course package and the textbook PDF.
answers/               The answer key: a private submodule, empty unless you have access.
Dockerfile             The production image: built client + server in one container.
```

## Run it locally

You need Node 22 (`nvm use` reads `.nvmrc`).

```bash
# terminal 1: the API, on http://localhost:3000
cd server
npm ci
cat > .env <<'EOF'
NODE_ENV=development
SEED_ADMINS=you@newpaltz.edu
TRUSTED_PROXY_CIDR=127.0.0.1/32,::1/128
EOF
npm run dev

# terminal 2: the site, on http://localhost:5173 (it forwards /api to :3000)
cd client
npm ci
npm run dev
```

The editor works straight away. The database is created at `server/data/ilcc.db`, which git
ignores.

**Signing in locally.** There is no login page: in production the campus proxy adds the
identity headers. In development the server accepts them from your own machine, so add one
request header with a browser extension such as ModHeader:

```
X-Hydra-Email: you@newpaltz.edu
```

Use the address you put in `SEED_ADMINS` and you are an admin. Any other `@newpaltz.edu`
address is a student, and without the header you are signed out. Do not copy
`server/.env.example` for local work as it stands: it holds the production values (`/data`
paths and a proxy secret).

## Checks

```bash
cd server && npm run lint && npm test              # eslint, then vitest: API, grading rules, engine
cd client && npm test                              # vitest: hooks, editor, reference data
cd client && VITE_BASE=/ilcc/ npm run build
cd client && npm run lint                          # see the note below
```

CI (`.github/workflows/ci.yml`) runs the same on every pull request, then builds the Docker
image, boots it, and runs every program of the textbook package through the image's own
`/api/run`, comparing each with output captured from the real `lcc`
(`server/test/fixtures/cuh63`). The client lint still reports findings in the older editor
code, so CI prints them without failing; `client/README.md` says how to lint only your own
files.

## Deploying

Every push to `main` redeploys the live site, and the deploy does not wait for CI. So work on
a branch, open a pull request, and merge when its checks are green.
[docs/DEPLOY.md](docs/DEPLOY.md) has the details: how the image is built on Hydra, where the
data lives, how sign-in reaches the app, and how to roll back.

```bash
docker build --build-arg VITE_BASE=/ilcc/ -t ilcc .    # the same image CI builds
```

## Configuration

The server reads everything from environment variables, in one place
(`server/src/config.js`). `server/.env.example` lists them all with the production values.
The ones that matter most:

| Variable | Default | What it is |
|---|---|---|
| `PUBLIC_BASE` / `VITE_BASE` | `/` | The URL prefix the site is served under (`/ilcc` in production). The client is built with `VITE_BASE`; the two must agree. |
| `DATA_DIR`, `DB_PATH`, `DOWNLOADS_DIR` | `./data…` | Where the SQLite database and the course files live. |
| `TRUSTED_PROXY_CIDR`, `HYDRA_PROXY_SECRET` | pod network + localhost, none | Identity headers are believed only from these addresses and, in production, only with this secret. |
| `SEED_ADMINS` | none | Addresses made admin at start. |
| `COURSE_TZ` | `America/New_York` | The clock for lab deadlines and for the hand-in times in a Brightspace download, which carry no time zone. |
| `GRADER_TIMEOUT_MS`, `MAX_ZIP_MB` | `5000`, `50` | How long one program may run when graded, and the largest upload. |

## Data

One SQLite file. The schema is the numbered files in `server/db/migrations/`, applied in
order when the server starts; a new file is picked up on the next start and never needs a
manual step.

Two things never go in this repository:

- **Student work.** Brightspace downloads, names and IDs stay out of the code, the tests and
  the fixtures. The fixtures use made-up students.
- **Worked answers.** They live in the private repository `compsci-suny-newpaltz/ilcc-answers`,
  linked here as the `answers/` submodule. The code, the tests and the deploy do not read it,
  so a normal clone works without it. TAs with access run
  `git submodule update --init answers`, or open it from the **Answer key** button on the
  autograder page. For the site, staff upload that repository's zip once on **New
  assignment**: the answers are then stored in the site's database only and are never sent to
  students.

## Adding textbook sources

The original textbook programs are in `client/src/data/textbook/`. When you add or remove
one, update `server/src/textbookSources.json` as well: it is the list of file names the Lab
Configuration API accepts, and a server test checks that the two agree.

## Contributing

Branch from `main` on `compsci-suny-newpaltz/ilcc` and open a pull request. Keep a change to
the assembler or interpreter in its own commit with a test, and say in the pull request how it
compares with the real `lcc`: students run both.

Found a bug in the site? Help → **Report a bug** opens an issue here.
