# Run 2000NL locally

This walkthrough creates a disposable development installation using the public
repository and synthetic fixture dictionaries. It does not need the hosted
service, its private dictionaries, production credentials or paid providers.
It is for a trusted, single-user machine, not a public deployment.

## Prerequisites

- Git, Bash, Node.js 22 and npm. The UI requires Node 20 or newer; CI uses 22.
- A running Docker-compatible daemon, the [Supabase CLI](https://supabase.com/docs/guides/local-development/cli/getting-started) **2.101.0**, and the PostgreSQL `psql` client. CI pins that CLI version; other versions are not qualified here.
- Internet access to download packages and container images. The first start can take several minutes and substantial disk space.
- Free local ports 3000 and 55320–55329, and no existing Supabase project named `2000nl-public`. Other checkouts with this project ID share Docker resources: do not use this recipe alongside them.

Use a fresh shell with no inherited application or PostgreSQL connection variables,
and a fresh clone without other `.env*` files in `apps/ui`. Use only a local
Docker context. The supplied local stack uses development credentials and
disabled email confirmation; never expose it or reuse these credentials elsewhere.

## 1. Get the code and install the UI

```sh
git clone https://github.com/vbalashi/2000nl.git
cd 2000nl
node --version
supabase --version
docker info
psql --version
cd apps/ui
npm ci
cd ../..
```

The repository includes its Supabase configuration; do not run `supabase init`.
Check port ownership with a tool appropriate to your OS, for example
`lsof -nP -iTCP:3000 -iTCP:55320-55329 -sTCP:LISTEN` on macOS. If a port
is occupied, identify its owner and stop here; do not point bootstrap at it.
Check `docker ps -a` and `docker volume ls` for existing `2000nl-public`
resources as well. This recipe does not migrate or overwrite an existing stack.

## 2. Start an isolated local stack

On a Docker bridge network, this setting requests loopback-only published ports.
Create a new network; if the name exists, stop and investigate rather than
reusing it. The CLI may print local keys: treat its output as a secret.

```sh
docker network create --driver bridge --opt com.docker.network.bridge.host_binding_ipv4=127.0.0.1 2000nl-local-net
supabase --network-id 2000nl-local-net start
```

Before proceeding, inspect `docker ps` and `docker port supabase_db_2000nl-public`.
The database's `5432/tcp` must be published as `127.0.0.1:55322`, and the
other published ports must also bind only to `127.0.0.1`. Verify the named
container belongs to the stack you just started and no tunnel or other process
owns port 55322. If any check fails, stop: **the next script writes to that
fixed address and does not verify its owner**. Docker networking differs by
platform; loopback binding must be checked, not assumed.

```sh
bash scripts/setup-local.sh
```

The script checks the baseline checksum, installs the fresh database schema,
loads [`search_multisource.sql`](../db/test-fixtures/search_multisource.sql)
and [`training_smoke.sql`](../db/test-fixtures/training_smoke.sql), refreshes
search documents and runs the database contract probe. It refuses to run when
`public.word_entries` already exists. It does not reset a database. A partial
failure can leave a partial schema; inspect it before starting over.

## 3. Configure and run the UI

Run `supabase status` from the repository root and copy its local **anon key**
and **service_role key** into a new `apps/ui/.env.local`, using
[`apps/ui/.env.example`](../apps/ui/.env.example) as a reference. Use the
following minimal contents, replacing the two placeholders with those local
values. Do not copy production or hosted-project credentials.

```dotenv
NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:55321
NEXT_PUBLIC_SUPABASE_ANON_KEY=local-anon-key
NEXT_PUBLIC_SITE_URL=http://localhost:3000
SUPABASE_SERVICE_ROLE_KEY=local-service-role-key
APP_ROLLOUT_PROFILE=pilot
ADMISSION_REQUIRED=false
```

Keep `.env.local` private and untracked. The anon key is intended for the
browser; the service-role key is privileged and must remain server-only. Leave
translation, audio, billing and analytics credentials unset. Start the server
bound to loopback:

```sh
cd apps/ui
npm run dev -- --hostname 127.0.0.1 --port 3000
```

Open [http://localhost:3000](http://localhost:3000). Sign in with an email
address reserved for local testing, then open the local mail inbox at
[http://127.0.0.1:55324](http://127.0.0.1:55324) and enter the code from the
sign-in message.
The inbox captures local mail; it is not a real mail delivery service. Complete
the language setup, then follow or pause the introduction. Library should show
the Dutch `NL Testlexicon` fixture; Training should offer ten new words and
open a card when you select **Start training**.
The fixtures are small test examples, not the hosted dictionary; content and
available exercises will differ. Translation and generated audio need separately
configured services and resources.

In another terminal, `curl -sS 'http://localhost:3000/api/health?deep=1'`
should report `status: ok` and database target `local`. A warning or missing
database contract means the setup is not healthy; check the UI and Supabase
logs before interpreting application behavior. This walkthrough was exercised
on a fresh Ubuntu 24.04 ARM64 virtual machine with Node 22, Docker and Supabase
CLI 2.101.0; other operating systems and architectures were not verified.

## 4. Stop and clean up

Stop the UI with Ctrl-C. From the repository root, `supabase stop` stops the
local project while retaining its data. To delete its containers and local data,
only after confirming this is your disposable `2000nl-public` project, use
`supabase stop --no-backup`; this is irreversible. Remove the network you
created with `docker network rm 2000nl-local-net` once it has no containers.
Remove `apps/ui/.env.local` when it is no longer needed. Never run cleanup
against another checkout's project.

For application changes, see [contribution checks](../CONTRIBUTING.md). The
[self-hosting overview](development.md) describes additional operator
responsibilities. The public database baseline is for fresh installations,
not an upgrade procedure for an existing managed database.

## Fast browser feedback

From a clean checkout with UI dependencies installed and no application secrets
or local environment files, run the focused checks from `apps/ui`:

```sh
npx playwright install chromium webkit
npm run test:pilot:quick -- --list
PLAYWRIGHT_LOCAL_PORT=3194 npm run test:pilot:quick
```

Choose a free port (default 3100). These checks start their own development
server with test credentials. Stop any Next process in the same checkout first,
since both would write to `.next`. The WebKit Settings regression runs first,
followed by the Chromium pilot integration tests even if WebKit fails.
Diagnostics go to separate directories under `test-results`. Optimized tests
still require port 3100.

The full CI profile uses separate machines for three default Playwright shards,
WebKit and training, pilot and runtime catalogs, and assistant and latency.
The priority tests run before the rest of their respective suites. Each phase
keeps its original browser, flags and retries. UI unit tests use two shards.
The other Vitest projects stay together, and the database job runs separately
with PostgreSQL. For a required check to pass, all selected jobs must finish
successfully on the same commit and workflow attempt. **Re-run all jobs** when
retrying a workflow. A partial retry cannot supply a complete set of results.
