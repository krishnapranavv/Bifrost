#!/bin/sh
set -eu
npm run fixture:build
BIFROST_TEST_SECRET=sentinel npm run fixture:run

# Exercise rejection without changing the developer's approved ID or Docker tags.
runner="$PWD/scripts/fixture.mjs"
scratch=$(mktemp -d)
trap 'rm -f "$scratch/.bifrost/python-image-id"; rmdir "$scratch/.bifrost" "$scratch"' EXIT
mkdir "$scratch/.bifrost"
printf 'sha256:%064d\n' 0 > "$scratch/.bifrost/python-image-id"
if result=$(cd "$scratch" && node "$runner" run 2>&1); then
  echo 'Unexpectedly accepted an unapproved image' >&2
  exit 1
fi
test "$result" = "Unapproved fixture image"

npm run test:runtime

# Exercise the same startup probe as the worker, with no database needed.
node --input-type=module -e "import { verifyIsolation } from './dist/src/runtime/isolation.js'; await verifyIsolation()"
worker="$PWD/dist/src/worker.js"
if result=$(cd "$scratch" && POSTGRES_PASSWORD=test timeout 45s node "$worker" 2>&1); then
  echo 'Worker accepted an unapproved image' >&2
  exit 1
else
  test "$?" = 1
fi
printf '%s\n' "$result" | grep -F 'Isolation check failed'
