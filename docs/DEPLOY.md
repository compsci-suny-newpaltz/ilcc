# Deploying ILCC to Hydra

Production is **https://hydra.newpaltz.edu/ilcc**: one pod in the `hydra-infra` namespace of
the Hydra cluster, built from this repository's `main`.

## A push to `main` deploys

Merging a pull request is the whole procedure. GitHub calls a webhook, and Hydra builds and
rolls out the new image. A deploy takes about a minute.

```
push to main
  → GitHub webhook → https://hydra.newpaltz.edu/hooks/ilcc-deploy   (HMAC-verified,
                      served by ilcc-webhook.service on the Hydra host)
  → deploy-ilcc.sh: pull, build, import, roll, smoke
```

Pushes that arrive during a deploy are combined into one follow-up deploy.

**The deploy does not wait for CI.** CI runs on the same push, in parallel. So merge only
when the pull request's checks are green, and if something slips through, revert or push a
fix.

### Checking a deploy

```bash
curl -s https://hydra.newpaltz.edu/hooks/ilcc-deploy/status
# {"running":false,"queued":false,"last":{"startedAt":"…","finishedAt":"…","ok":true,"sha":"…","trigger":"push by …"}}

curl -s https://hydra.newpaltz.edu/ilcc/api/health
# {"status":"ok","version":"…","uptimeSec":42}     a small uptime means the pod was just replaced

curl -s https://hydra.newpaltz.edu/ilcc/api/ready
# {"ready":true}
```

`last.sha` is the commit the deploy was started for, and `last.ok` says whether the script
finished. Neither proves that the site changed, and the status only knows about deploys the
webhook started: a run by hand does not show up in it. The reliable sign is the page itself.
The client's files are named after their content, so a new build has a new name:

```bash
curl -s https://hydra.newpaltz.edu/ilcc/ | grep -o 'assets/index-[A-Za-z0-9_-]*\.js'
# the same name before and after a deploy that changed the client means the old code was built
```

To run the textbook corpus against the live site:

```bash
node .github/scripts/smoke-run.mjs https://hydra.newpaltz.edu/ilcc
```

- Logs: `journalctl -u ilcc-webhook` and `/var/log/ilcc-webhook/deploy.log` on Hydra.
- Webhook secret: `/etc/ilcc-webhook.env` on Hydra, and the webhook's settings in this
  repository on GitHub.

## Deploying by hand

```bash
# on the Hydra control node, as infra
/home/infra/hydra-saml-auth/scripts/deploy-ilcc.sh                    # main → build → import → roll → smoke
/home/infra/hydra-saml-auth/scripts/deploy-ilcc.sh --ref my-branch
/home/infra/hydra-saml-auth/scripts/deploy-ilcc.sh --rollback
/home/infra/hydra-saml-auth/scripts/deploy-ilcc.sh --sync-downloads   # after changing a course file in /home/infra
```

The script pulls this repository into `/home/infra/web_ilcc`, runs
`buildah bud --build-arg VITE_BASE=/ilcc/`, imports the image into RKE2's containerd (there is
no registry), tags it `docker.io/ndg8743/ilcc:<date>` (a name only: containerd needs a
registry-style name, and nothing is pushed), applies `k8s/components/ilcc/` from
hydra-saml-auth, runs `kubectl set image`, waits for readiness through Traefik, and runs smoke
checks.

### If the site does not change after a deploy

The clone at `/home/infra/web_ilcc` is updated with a fast-forward pull. If the history of
`main` is ever rewritten (a force-push), that pull cannot succeed, and the script goes on to
build the old checkout and still reports success. Reset the clone once, then deploy:

```bash
cd /home/infra/web_ilcc && git fetch origin && git reset --hard origin/main
/home/infra/hydra-saml-auth/scripts/deploy-ilcc.sh
```

The `answers/` submodule is not needed for a build. It is a private repository, a plain pull
leaves it as an empty folder, `.dockerignore` keeps it out of the image, and the app does not
read it. The answers on the site are in its database: staff upload the private repository's zip
on **Autograder → New assignment**. That is needed once, and again only for a new database.

## Where things live

| What | Where |
|---|---|
| Manifests | `hydra-saml-auth/k8s/components/ilcc/` (Deployment, Service, PVCs, Middleware, IngressRoute, CronJob) |
| Secret | `ilcc-secret` in the cluster: `HYDRA_PROXY_SECRET`, `SEED_ADMINS`. Never in git. |
| SQLite database and nightly backups | PVC `ilcc-data` → `/data/ilcc.db`, `/data/backups/` |
| Course zips and the textbook | PVC `ilcc-downloads` → `/data/downloads/` (synced from `/home/infra/*.zip`, `*.pdf`) |
| Logs | `kubectl -n hydra-infra logs deploy/ilcc -f` (pino JSON) |

## Sign-in

- Traefik's `hydra-forward-auth` (hydra-system) checks the SAML session cookie with hydra-auth
  and returns `X-Hydra-User`, `X-Hydra-Email` and `X-Hydra-Roles`.
- A second middleware, `ilcc-proxy-secret`, adds `X-Hydra-Proxy-Secret`. The app trusts the
  identity headers only from the pod network **and** with that secret
  (`server/src/middleware/auth.js`). It never trusts headers a browser sent.
- Public: the editor, `/setup`, `/faq`, `/docs`, `/examples`, the demos, the run and debug
  WebSockets, the download list.
  Sign-in: `/downloads`, `/materials`, `/my-submissions`, the files themselves.
  Staff: `/autograder`, `/labs`, `/api/grader/*` (TA and admin), `/api/staff` (admin).
- Faculty (by SAML affiliation) become admins the first time they sign in. `SEED_ADMINS` adds
  named ones. Admins add TAs in the app: account menu → **Staff**. An affiliation header alone
  never makes someone a TA.
- The IngressRoute rule **must be one line**. Traefik v3 rejects YAML folded blocks and
  silently disables the router.

### Lab Configuration and the grader prefix

The staff page `/labs` calls `/api/grader/labs` for published labs and `/api/grader/labs/admin`
for management. Both reuse the SSO-protected `/ilcc/api/grader` IngressRoute (forward-auth,
then the proxy secret), so no extra API prefix is needed. The older `/api/labs` endpoints still
exist, but would need their own SSO routing to be used.

Express mounts the lab router before the general staff gate of the grader. The lab router
requires a sign-in for every request, returns only published labs to students, and requires a
TA or admin for management. Every other grader endpoint stays staff-only.

If `/api/me` shows a signed-in user but a lab request returns 401, check that the request goes
to `/ilcc/api/grader/labs/...` and that its IngressRoute passes `X-Hydra-Email` and the proxy
secret. A 403 means the person is not staff. A 401 means the identity headers were missing or
the session expired.

The web manifest and the icons are linked through Vite's base URL, so `/ilcc`, `/ilcc/` and
nested pages all request `/ilcc/site.webmanifest`. A manifest syntax error at the first
character usually means the response was an HTML page: check the requested URL and its content
type.

## Database changes

The schema is the numbered files in `server/db/migrations/` (`001_init` to `005_answer_key`).
The server applies any new file when it starts, so a deploy that adds one needs no manual
step. Migrations so far only add tables and columns, so the previous version of the code
still runs on the migrated database and a rollback needs no database change. Keep it that
way, or say in the pull request that a rollback needs a database restore.

## The autograder's clock

Late days are counted in `COURSE_TZ` (default `America/New_York`). Brightspace's download
gives hand-in times without a zone, and the due date typed in the lab form is read on the same
clock. Set it in the Deployment's environment only if the course is not on Eastern time.

## Data safety

Both PVCs are `hydra-local` with `reclaimPolicy: Delete`. **Never run `kubectl delete pvc`.**
Pin the PVs to Retain after the first bind (see `k8s/components/ilcc/README.md` in
hydra-saml-auth). The CronJob keeps 14 nightly `.db.gz` backups on `ilcc-data`. Copy them off
the node from time to time:

```bash
kubectl -n hydra-infra cp $(kubectl -n hydra-infra get pod -l app=ilcc -o name | cut -d/ -f2):/data/backups /home/infra/backups/ilcc/
```

The database holds student work, grades and the answer key. A backup is as sensitive as a
Brightspace download.

## Course files

Rebuild the all-platform zip when upstream ships a new package, then sync:

```bash
scripts/build-unified-cuh63.sh /home/infra /home/infra/cuh63.zip
/home/infra/hydra-saml-auth/scripts/sync-ilcc-downloads.sh
```

## Student sandbox

Aidan's development copy at `/students/odonnela6/ilcc/` has nothing to do with production and
is not touched by a deploy.
