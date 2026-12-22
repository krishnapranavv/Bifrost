"""Fixed smoke test. No user code or input files."""
import csv
import json
import os
from pathlib import Path
import sys

if len(sys.argv) != 1 or os.getuid() != 10001:
    sys.exit("Unexpected arguments or user")
# Docker Desktop may expose inactive tunnel devices. Check the Linux IFF_UP bit.
for device in Path("/sys/class/net").iterdir():
    if not device.is_dir():
        continue
    flags = int((device / "flags").read_text(), 16)
    if device.name != "lo" and flags & 1:
        sys.exit("Unexpected active network interface")
if os.path.exists("/var/run/docker.sock") or any(
    key in os.environ for key in ("POSTGRES_PASSWORD", "BIFROST_TOKENS", "BIFROST_TEST_SECRET")
):
    sys.exit("Unexpected host access")

sales = csv.DictReader(["item,amount", "book,12", "pen,3"])
print(json.dumps({"total": sum(int(row["amount"]) for row in sales)}))
