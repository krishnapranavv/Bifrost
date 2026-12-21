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
