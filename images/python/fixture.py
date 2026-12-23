"""Fixed smoke test. No user code or input files."""
import csv
import errno
import json
import os
import socket
import sys

if len(sys.argv) != 1 or os.getuid() != 10001:
    sys.exit("Unexpected arguments or user")
# Check the sandbox interfaces through the socket API, without relying
# on host-specific files under /sys/class/net.
if any(name != "lo" for _, name in socket.if_nameindex()):
    sys.exit("Unexpected sandbox network interface")
if os.path.exists("/var/run/docker.sock") or any(
    key in os.environ for key in ("POSTGRES_PASSWORD", "BIFROST_TOKENS", "BIFROST_TEST_SECRET")
):
    sys.exit("Unexpected host access")

# gVisor can mount a separate writable tmpfs even with a read-only root.
try:
    with open("/tmp/bifrost-write-check", "x"):
        pass
except OSError as error:
    if error.errno != errno.EROFS:
        raise
else:
    sys.exit("Unexpected writable temporary directory")

sales = csv.DictReader(["item,amount", "book,12", "pen,3"])
print(json.dumps({"total": sum(int(row["amount"]) for row in sales)}))
