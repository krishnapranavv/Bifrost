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
