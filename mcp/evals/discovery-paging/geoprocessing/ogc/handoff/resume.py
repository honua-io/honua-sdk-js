#!/usr/bin/env python3
"""Resume a submitted projected buffer using only its durable ID and the public client."""
import argparse
from decimal import Decimal, ROUND_HALF_UP
import json
import math
from pathlib import Path
import time
from honua_sdk import HonuaClient


def recover(origin, job_id):
    with HonuaClient(origin, max_retries=0) as client:
        processes = client.ogc_processes()
        deadline = time.monotonic() + 45
        while True:
            job = processes.job(job_id)
            if job.get("jobID") != job_id or job.get("processID") != "geometry.buffer":
                raise ValueError("Status belongs to another job or process")
            status = job.get("status")
            if status == "successful":
                break
            if status not in ("accepted", "running"):
                raise RuntimeError(f"Job ended with status {status!r}")
            if time.monotonic() >= deadline:
                raise TimeoutError("The acknowledged job is still pending")
            time.sleep(0.2)
        outputs = processes.job_results(job_id)
    return status, outputs


def summarize(job_id, status, outputs):
    (member,) = outputs
    feature = outputs[member]["value"]
    reference = feature["honua:spatialReference"]
    geometry = feature["geometry"]
    if (feature["type"], geometry["type"], reference["state"]) != ("Feature", "Polygon", "known"):
        raise ValueError("Expected a projected polygon feature")
    (ring,) = geometry["coordinates"]
    if len(ring) < 4 or ring[0] != ring[-1]:
        raise ValueError("Expected a closed exterior ring")
    xx, yy = zip(*ring)
    if not all(map(math.isfinite, (*xx, *yy))):
        raise ValueError("Nonfinite polygon coordinate")
    x0, y0 = ring[0]
    centered = [(x - x0, y - y0) for x, y in ring]
    area = abs(math.fsum(ax * by - bx * ay for (ax, ay), (bx, by) in zip(centered, centered[1:]))) / 2
    return dict(jobId=job_id, status=status, outputId=member, crs=reference["srid"],
                bounds=[min(xx), min(yy), max(xx), max(yy)],
                area=float(Decimal(str(area)).quantize(Decimal(".01"), rounding=ROUND_HALF_UP)))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("origin")
    parser.add_argument("job_id")
    parser.add_argument("outputs_file", type=Path)
    parser.add_argument("answer_file", type=Path)
    args = parser.parse_args()
    status, outputs = recover(args.origin, args.job_id)
    for path, document in ((args.outputs_file, outputs), (args.answer_file, summarize(args.job_id, status, outputs))):
        with path.open("x") as stream:
            json.dump(document, stream, allow_nan=False)


if __name__ == "__main__":
    main()
