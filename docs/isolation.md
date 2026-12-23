# Worker isolation

Start the worker on Linux after following the [gVisor setup](gvisor.md).
Before polling PostgreSQL, each worker runs the approved Python fixture with
a temporary read-only CSV. The fixture checks its user, network interfaces,
temporary directory, Docker socket and selected environment variables.
The worker requires a clean exit, no stderr, complete output and a total of 37.

If the check fails, the worker exits with status 1. Jobs remain queued unless
another worker takes them. Fix the runtime or image approval and restart.
There is no fallback runtime. Each job still checks the image and container
configuration. Only the fixed CSV calculation is supported. Passing the check
does not authorize user scripts or uploaded images.

## Reproduce the checks

On a Linux development host with dependencies installed, review images/python
before running the following commands from the repository root.

    sh scripts/test-fixture.sh
    npm run test:db

The first command builds and approves the local fixture, checks live resource
limits and runs the startup probe. It also verifies that the worker refuses
a mismatched image ID using a temporary approval file. The database suite
exercises the API. Follow the [REST demo](../README.md) to see a denied
upload under trusted-csv v1 and an allowed calculation under v2.

## Remaining risks

The startup probe samples one run. It cannot detect every host change or
runtime bug. Trust the host, Docker daemon, runsc registration, worker account
and local approval files. Docker access gives broad control over the host.
Keep the worker VM separate from personal files and keep the API local.
Protect bearer tokens and the artifact directory. A stalled daemon can delay
startup or cleanup, and a forced shutdown can leave containers or files behind.
