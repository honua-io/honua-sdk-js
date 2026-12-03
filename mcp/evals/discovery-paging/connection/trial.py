"""Run a matched setup or induced-authorization trial. Keys and outputs stay private."""
import argparse
from pathlib import Path
import subprocess
import sys
from prompts import prompt

D = Path(__file__).resolve().parent
p = argparse.ArgumentParser(description=__doc__)
p.add_argument("workflow", choices=["connection", "diagnostics"])
p.add_argument("case", choices=["development", "selection", "final", "reproduction"])
p.add_argument("arm", choices=["none", "current", "candidate"])
p.add_argument("--state", type=Path, required=True)
p.add_argument("--force-skill")
p.add_argument("--bundle", type=Path, help="Override the installed arm's complete skill directory")
a = p.parse_args()
role = "agent-reader" if a.workflow == "connection" else "data-reader"
layers = {"development": "Harbor gauges", "selection": "Estuary stations",
          "final": "Headwater monitors", "reproduction": "Inlet observation sites"}
layer = layers[a.case]
root = a.state / "ops" / ("dev" if a.case == "development" else a.case)
pr = root / (a.workflow + ".txt")
pr.write_text(prompt(a.workflow, layer, a.case == "final") + "\n")
cmd = [sys.executable, "-B", D.parent / "seat.py", "--state", a.state / "ops", "--task", a.workflow,
       "--surface", "native", "--case", a.case, "--arm", a.arm, "--layer", layer, "--prompt-file", pr,
       "--role-label", role, "--mcp-key-file", root / (role + ".key"), "--js-build", a.state / "public-js",
       "--fixture-network", "honua-skill-paging" + ("" if a.case == "development" else "-" + a.case) + "_default"]
if a.arm != "none":
    cmd += ["--skills", a.bundle or a.state / (a.arm + "-operator")]
if a.force_skill:
    cmd += ["--force-skill", a.force_skill]
subprocess.run(cmd, check=True)
