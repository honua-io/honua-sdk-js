"""Test setting up a reusable SDK client in a fresh workspace with the public SDK installed."""
import argparse
import os
from pathlib import Path
import subprocess
import sys

HERE = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(HERE))
from fixture import CASES

p = argparse.ArgumentParser(description=__doc__)
p.add_argument("case", choices=["development", "final"])
p.add_argument("arm", choices=["none", "current", "candidate"])
p.add_argument("--force-skill")
p.add_argument("--state", type=Path, required=True)
a = p.parse_args()
os.umask(0o077)
state = a.state / "setup"
state.mkdir(exist_ok=True)
layer = CASES[a.case][0]
request = state / (a.case + ".txt")
context = ("I'm setting up a small field-data client." if a.case == "development"
           else "Our next team needs a reusable connection check.")
request.write_text(f"{context} Give me one self-contained Node CLI file named check.mjs. "
    "It must take a server URL and a layer display name as its two arguments, discover the layer, "
    "and print JSON with its display name (name) and total feature count (features). "
    f"Run it on http://127.0.0.1:38480 and “{layer}” before handing it over.\n")
cmd = [sys.executable, "-B", HERE / "seat.py", "--state", state, "--task", "client-setup",
       "--case", a.case, "--arm", a.arm, "--surface", "sdk-js", "--layer", layer,
       "--prompt-file", request, "--js-build", a.state / "public-js", "--fixture-network",
       "honua-skill-paging" + ("" if a.case == "development" else "-" + a.case) + "_default"]
if a.arm != "none":
    cmd.extend(["--skills", a.state / (a.arm + "-operator")])
if a.force_skill:
    cmd.extend(["--force-skill", a.force_skill])
subprocess.run(cmd, check=True)
