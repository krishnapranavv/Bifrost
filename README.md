# Bifrost

A policy-aware execution runtime for AI agents.

## Run locally

Start Docker Desktop on macOS or use Docker Engine with Compose on Linux.
Copy the environment template once and set a private password in the new file.

```sh
cp .env.example .env
# Set POSTGRES_PASSWORD in .env before continuing.
docker compose up --build -d
curl http://127.0.0.1:8080/healthz
curl http://127.0.0.1:8080/readyz
```

The API listens on localhost. PostgreSQL stays inside the Compose network.
The database volume keeps the password set during initial creation.

## Check recovery

Stop PostgreSQL with `docker compose stop postgres`. The health endpoint
should still return 200. Readiness should return 503 until you run
`docker compose start postgres` and the database accepts queries again.

Run `docker compose down` to stop both services and keep the database volume.

## Build and test

Use Node.js 24 and npm. On macOS, install Node with `brew install node@24`
and add `$(brew --prefix node@24)/bin` to your PATH.

```sh
npm ci
npm run build
npm test
```

Vitest uses a simulated database outage. GitHub Actions also tests the Compose stack.

## Database migrations

With PostgreSQL running, build the current API image and apply pending SQL files.

```sh
docker compose build api
docker compose run --rm --no-deps api npm run db:migrate
docker compose exec postgres psql -U bifrost -d bifrost -c '\dt'
```

The runner records each file in `schema_migrations`. Running it again skips applied
files. A failure rolls back the entire pending batch. Keep applied files unchanged
and add the next numbered file under `db/migrations/` for each schema change.
Use three digits and a descriptive name, such as `003_session_index.sql`.
Keep transaction control in the runner.

Run `npm run fixture:build` then `npm run test:db` with Docker running to test setup, constraints, reruns,
rollback and changed files in a disposable PostgreSQL container.

## Local API access

Health and readiness are public. Requests under /v1 require a bearer token.
An empty BIFROST_TOKENS setting denies access to everyone.

Generate a local token with `openssl rand -hex 32`. Add a line to your ignored
.env file using the format `BIFROST_TOKENS=alice:<token>,bob:<another-token>`.
Replace each placeholder with a different generated value. Keep tokens private.
This local setup stores tokens in the API container environment.

After applying migrations, run `docker compose up -d --build api`.
In zsh, paste Alice's token at the prompt to inspect a session.

```sh
read -rs 'TOKEN?Token: '
curl -i -H "Authorization: Bearer $TOKEN" \
  http://localhost:8080/v1/sessions/00000000-0000-4000-8000-000000000001
unset TOKEN
```

A missing or invalid token returns 401. With a valid token, expect 404 for
the example ID unless that session belongs to you. The lookup returns 200
for an owned session.

## Session lifecycle

Use an authenticated owner and an existing policy version. To set up a local
demo after migrations, insert a deny-all policy with no execution permissions.

```sh
docker compose exec postgres psql -U bifrost -d bifrost -c \
  "INSERT INTO policies (name, version, definition) VALUES ('demo', 1, '{\"default\":\"deny\"}') ON CONFLICT DO NOTHING"
read -rs 'TOKEN?Token: '
base=http://localhost:8080/v1/sessions
curl -i -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"policy":"demo","version":1}' "$base"
# Copy the returned id when prompted.
read 'ID?Session ID: '
curl -i -H "Authorization: Bearer $TOKEN" "$base/$ID"
curl -i -X DELETE -H "Authorization: Bearer $TOKEN" "$base/$ID"
curl -i -H "Authorization: Bearer $TOKEN" "$base/$ID"
unset TOKEN
```

POST returns 201 and records a requested session with a one-hour expiry timestamp.
Creation starts no container. Automatic expiry is not enabled yet.
DELETE closes a requested session and returns 204, including on repeat calls.
GET retains the closed record. Both routes hide other owners' records with 404.
A session requiring runtime cleanup returns 409 on deletion.

## Trusted Python fixture

**BF-009 requires [gVisor on Linux](docs/gvisor.md) for every fixture run.**
The runtime tests, database execution test and REST job demo require the
same setup. On a Mac without runsc, use npm test for the unit suite.


On a Linux host or VM,
install Docker Engine and the Compose plugin. Verify the active daemon with
`docker info` and `docker compose version`. The first build needs registry
access to fetch the pinned Python base. No local Python installation is needed.

```sh
npm run fixture:build
npm run fixture:run
```

Building approves the local image ID in .bifrost/python-image-id. Review the
Dockerfile and script before rebuilding. The runner rejects a changed tag
and launches the approved ID directly. Keep the checkout and Docker daemon
under trusted local control.

The fixed script sums two sales rows and prints `{"total": 15}`. It runs as
UID 10001 with networking disabled, a read-only filesystem, no host mounts
and no forwarded credentials. Docker removes the container on exit.
Run `sh scripts/test-fixture.sh` to rebuild and test both acceptance and rejection.

This smoke test is separate from the API. Only use trusted fixtures here.
Untrusted workloads require verified runsc support and isolation checks on
the chosen Linux host or VM.

### Dockerode runtime adapter

The build uses the Docker CLI. The runner uses Dockerode from Node.js on
the host via ~/.docker/run/docker.sock or /var/run/docker.sock. Build and
run against the same local daemon. Neither the API nor the fixture receives
a Docker socket mount.

The adapter checks the approved ID, labels each container, starts the fixed
Python entrypoint and separates stdout from stderr. It retains up to 64 KiB
per stream, reports truncation and returns the process exit code. Cleanup
runs even if startup fails and checks that Docker can no longer find the ID.

Run `npm run test:runtime` after building the fixture. Tests use real temporary
containers and simulate startup failure and nonzero output. Arbitrary code
is still disabled.

## Run the trusted CSV job through REST

Use a local .env with POSTGRES_PASSWORD and BIFROST_TOKENS configured as above.
The worker runs on the host so only it needs Docker access. The worker override
publishes PostgreSQL on 127.0.0.1:55432. Set BIFROST_DB_PORT to change that port for a second test stack. Start one worker from the repository root.

```sh
npm ci
npm run build
npm run fixture:build
docker compose -f compose.yaml -f compose.worker.yaml up -d --build
docker compose -f compose.yaml -f compose.worker.yaml run --rm --no-deps api npm run db:migrate
npm run worker
```

In another zsh terminal, paste just one configured token. Set PORT if your API
uses a port other than 8080.

```sh
read -rs 'TOKEN?Token: '
BIFROST_TOKEN="$TOKEN" node scripts/demo-execution.mjs
unset TOKEN
```

On startup the worker checks isolation with a sample CSV before reading the queue.
If it exits, check Docker, runsc and image approval, then restart the worker.
See the [isolation checks and risks](docs/isolation.md).

The demo verifies that trusted-csv v1 denies an upload (403), then uploads the
same data under v2 and downloads a report with a total of 42.
Stop the worker with Ctrl+C and run `docker compose down` to stop services.

| Request | Behavior |
|---|---|
| POST /v1/sessions/{id}/executions | Only accepts `{"fixture":"csv"}`. Returns 202, an execution ID and a Location header. |
| GET /v1/executions/{id} | Returns the owner's queued, running, succeeded or failed record with bounded output and exit status. |

Other policies are denied. Unknown fields, including code and commands, are rejected.
Concurrent submissions and deletion while a job is active return 409. Results remain
readable after session closure. The worker checks a one-minute queue deadline
before starting. With no worker, jobs stay queued. Forced interruption can leave
a running record pending recovery. Runtime deadlines and restart reconciliation
belong to the later lifecycle work.

## Session policies

Apply all migrations through 005 before starting the updated API and worker. Every session
keeps its original policy name and version. Publish a new version to change
permissions. PostgreSQL rejects edits, deletions and session repinning.

A policy must specify `"default":"deny"`. Without a fixture permission the
session can be inspected and closed but cannot submit work. Only the fixed
CSV action is supported. For example, a trusted administrator can insert this
policy into PostgreSQL:

```sql
INSERT INTO policies (name, version, definition)
VALUES ('small-csv', 1, '{"default":"deny","fixture":"csv","limits":{"outputBytes":10}}');
```

The API checks the pinned rules before queueing. The worker checks them again
before dispatch. Unknown fields and unsupported actions are rejected.
Omitted limits use the host ceilings below. Overrides must be positive integers
at or below those ceilings.

| Field | Maximum |
|---|---:|
| cpuMillis | 500 |
| memoryMiB | 128 |
| processes | 32 |
| outputBytes | 65536 per stream |

The example truncates the captured output to ten bytes. The image, gVisor
requirement, disabled network and read-only filesystem stay fixed.
Publishing a stricter version does not revoke existing sessions. Close them
when the old permission should no longer be used.

## Session files

Use the worker Compose override and run the fixture build first. It creates
the private .bifrost/artifacts directory shared by the API and host worker.
Both must have access as the same Linux UID (1000 on the Ubuntu setup).
PostgreSQL stores metadata and checksums. The sandbox sees a read-only
snapshot of one input at /sales.csv. The worker writes reports separately.

1. Create a session with `{"policy":"trusted-csv","version":2}`. Version 1 still runs only the built-in example.
2. POST raw UTF-8 CSV to `/v1/sessions/{id}/artifacts` with `Content-Type: text/csv`.
   The header row must be `item,amount` and amounts must be integers.
   Only one input of up to 64 KiB is accepted. Its name is always sales.csv.
3. Submit the CSV job and poll its execution ID. A successful execution returns an `artifact_id`.
4. GET `/v1/sessions/{id}/artifacts/{artifact_id}` with the same owner's token
   to download summary.json. Up to four reports of 1 KiB each are allowed per session.
5. Download before closing. Session closure removes the files and metadata.
   Execution history, including bounded stdout, remains available.

File bytes use generated IDs. Clients cannot choose paths or replace an input.
The host storage directory must be trusted. Crash recovery for interrupted
file operations and automatic expiry are outside this step.
