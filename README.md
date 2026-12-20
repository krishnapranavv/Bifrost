# Bifrost

A policy-aware execution runtime for AI agents.

## Local setup

Use Node.js 24 and npm. On macOS with Homebrew, install Node with
`brew install node@24` and add `$(brew --prefix node@24)/bin` to your PATH.

```sh
cp .env.example .env
npm ci
npm run build
npm test
npm start
```

The starter validates PORT and exits. The HTTP server and PostgreSQL arrive in BF-002.
