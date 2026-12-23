# Verify gVisor for Bifrost

Use a dedicated Linux host or VM with Linux 5.9 or newer, x86_64 or ARM64,
Docker Engine, Compose, Node.js 24 and npm. Verify the guest kernel and
architecture with `uname -srmo`. The worker uses a local Unix socket.
Use the same Docker daemon for the CLI, worker and tests.

On macOS, Docker Desktop alone does not provide the required runtime in
our tested setup. Leave the API on your Mac for development or run the
whole demo inside a configured Linux guest. Installing Ubuntu alone is
insufficient. Keep the database and worker on the same host for the demo.

## On a dedicated Linux machine

Install the matching runsc package from the
[official installation guide](https://gvisor.dev/docs/user_guide/install/).
Follow the [Docker configuration guide](https://gvisor.dev/docs/user_guide/quick_start/docker/).
Registration changes the daemon configuration. Review existing settings
first and schedule the restart when other containers can be interrupted.

```sh
uname -srmo
runsc --version
sudo runsc install
sudo systemctl restart docker
docker info --format '{{json .Runtimes.runsc}}'
npm ci
npm run build
npm test
sh scripts/test-fixture.sh
npm run test:db
```

The CI workflow installs a checksum-pinned amd64 build on an ephemeral
Ubuntu runner. Do not use that amd64 package on an ARM64 VM.

## What the checks establish

The adapter requires a Linux daemon advertising runsc, requests it explicitly
and inspects the container configuration before start. A mismatch triggers
cleanup. A missing runtime blocks the job with isolation_unavailable. A
runtime startup error fails the job without retrying under another runtime.

The fixed CSV fixture must return a total of 15 and leave no container behind.
Tests also cover missing registration, mismatched configuration, failed start
and repeated cleanup. The database test submits the job through REST.
The checks rely on a trusted Docker daemon and its runtime registration.
They do not certify isolation. Keep arbitrary workloads disabled.

## Runtime limits and verification

On a local Linux host using cgroup v2, run `sh scripts/test-fixture.sh` after
changing the image or switching branches. The CSV fixture checks its user,
network interfaces and read-only /tmp. The adapter inspects the container before
starting it. The root filesystem and /tmp are read-only, shared memory is
limited to 1 MiB and the memory-plus-swap budget equals the RAM limit.

The runtime suite launches a short sleep and reads the live container's
cpu.max, memory.max, memory.swap.max and pids.max from the host. These are
kernel configuration checks. The task limit counts host tasks in the cgroup,
not individual Python objects or a guaranteed number of guest processes.
The suite requires access to the local daemon's Linux /proc and /sys.

A 30-second execution timer starts after Docker confirms startup. On timeout
the worker stops the container, verifies removal and records timed_out.
The queue deadline is separate. Provisioning, cleanup and an unresponsive
Docker daemon can extend total request time. These checks cover the trusted
fixture only.
