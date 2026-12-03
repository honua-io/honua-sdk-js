"""Grade an ID answer against the original observations, independently of Honua."""
import argparse
from collections import Counter
import json
from pathlib import Path


def expected_ids(rows):
    wanted = [identifier for identifier, note in rows if note is None]
    if not wanted or len(wanted) != len(set(wanted)):
        raise ValueError("invalid observation source")
    return set(wanted)


def grade(expected, answer):
    ids = answer.get("ids") if isinstance(answer, dict) else None
    valid = isinstance(ids, list) and all(type(value) is int for value in ids)
    counts = Counter(ids if valid else [])
    actual = set(counts)
    duplicates = sum(count - 1 for count in counts.values())
    count_ok = isinstance(answer, dict) and ("count" not in answer or (
        type(answer["count"]) is int and answer["count"] == len(expected)))
    return {"pass": valid and count_ok and not duplicates and expected == actual,
            "expected": len(expected), "received": len(ids) if isinstance(ids, list) else None,
            "duplicates": duplicates, "missing": len(expected - actual), "extra": len(actual - expected),
            "valid_ids": valid, "reported_count_consistent": count_ok}


def challenge(expected, page_size):
    if page_size <= 0:
        raise ValueError("page size must be positive")
    ids = sorted(expected)
    end = ((len(ids) - 1) // page_size) * page_size
    if not 0 < end < len(ids):
        raise ValueError("challenge requires multiple pages")
    cases = {"full": ids, "drop_last_page": ids[:end],
             "same_length_duplicate": [*ids[:-1], ids[0]], "count_only": None}
    results = {label: grade(expected, {"ids": values, "count": len(ids)}) for label, values in cases.items()}
    assert all(result["pass"] == (label == "full") for label, result in results.items())
    return results


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument("--answer", type=Path)
    group.add_argument("--challenge", type=int, metavar="PAGE_SIZE")
    args = parser.parse_args()
    expected = expected_ids(json.loads(args.source.read_text()))
    if args.challenge is not None:
        print(json.dumps(challenge(expected, args.challenge)))
    else:
        verdict = grade(expected, json.loads(args.answer.read_text()))
        print(json.dumps(verdict))
        raise SystemExit(0 if verdict["pass"] else 1)
