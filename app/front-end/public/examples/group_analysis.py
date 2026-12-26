"""Compare groups using a ChronoGeoLab Quality CSV or Exposure CSV.

Run with Python 3.10+ (standard library only) in the folder with your report.
    python group_analysis.py trajectory-quality.csv
    python group_analysis.py dynamic-exposure.csv --groups groups.csv -o summary.csv
    python group_analysis.py polygon-exposure.csv --groups groups.csv

The optional groups.csv has two columns named person and group. Copy the IDs
from the report exactly, keeping leading zeros. Use one row per person.
"""

import argparse
import csv
import math
import sys
from collections import defaultdict
from pathlib import Path


def read_rows(path):
    with path.open(encoding="utf-8-sig", newline="") as stream:
        return list(csv.DictReader(stream))


def by_person(rows):
    people = {}
    for row in rows:
        person = row["person"]
        if not person or not person.strip() or person in people:
            raise ValueError("Expected one row per person with a non-empty ID.")
        people[person] = row
    return people


def percent(value, total):
    return round(100 * value / total, 3) if total else None


def quality(rows):
    # An unplanned report uses the first-to-last span. Strict coverage always
    # excludes the long gaps, even if the map uses linear interpolation.
    observed = sum(float(r["strictSeconds"]) for r in rows)
    budgets = [float(r["plannedSeconds"] or r["spanSeconds"]) for r in rows]
    # Recompute from seconds so rounding a participant's displayed score does
    # not affect the group mean. A zero-length window has no score.
    scores = [
        100 * float(r["strictSeconds"]) / budget
        for r, budget in zip(rows, budgets, strict=True)
        if budget > 0
    ]
    return {
        "people_scored": len(scores),
        "strict_person_minutes": round(observed / 60, 3),
        "mean_individual_quality_pct": round(sum(scores) / len(scores), 3) if scores else None,
        "pooled_strict_coverage_pct": percent(observed, sum(budgets)),
    }


def exposure(rows):
    # Pool only matched seconds. Sound levels must be combined in energy units.
    indicator, unit, averaging = rows[0]["indicator"], rows[0]["unit"], rows[0]["averaging"]
    matched = [r for r in rows if float(r["matchedSeconds"]) > 0]
    seconds = sum(float(r["matchedSeconds"]) for r in matched)
    duration = sum(float(r["durationSeconds"]) for r in rows)
    mean = None
    if seconds:
        peak = max(float(row["mean"]) for row in matched) if averaging == "energy" else 0

        def weighted(row):
            reading = float(row["mean"])
            value = 10 ** ((reading - peak) / 10) if averaging == "energy" else reading
            return value * (float(row["matchedSeconds"]) / seconds)

        mean = sum(weighted(row) for row in matched)
        if averaging == "energy":
            mean = peak + 10 * math.log10(mean)
    return {
        "indicator": indicator,
        "unit": unit,
        "people_matched": len(matched),
        "matched_person_minutes": round(seconds / 60, 3),
        "pooled_match_pct": percent(seconds, duration),
        "pooled_exposure": round(mean, 6) if mean is not None else None,
    }


def summarize(report, groups=None):
    if not report:
        raise ValueError("Export a non-empty report from Space-Time Cube.")
    if "scope" in report[0]:
        if "weightUnit" in report[0]:
            if any(r["weight"] != "duration" or r["weightUnit"] != "s" for r in report):
                raise ValueError("Use a Cube path report. Prism weights describe possible visits.")
            report = [
                dict(
                    r,
                    mean=r["exposure"],
                    matchedSeconds=r["coveredWeight"],
                    durationSeconds=r["totalWeight"],
                    unit="dB" if r["averaging"] == "energy" else "",
                )
                for r in report
            ]
        # The first row in an exposure export already pools everyone.
        report = [r for r in report if r["scope"] == "person"]
        if len({(r["indicator"], r["unit"], r["averaging"]) for r in report}) != 1:
            raise ValueError("Expected one indicator and unit with individual exposure rows.")
        measure = exposure
    else:
        measure = quality
    assignment = by_person(groups) if groups is not None else None
    buckets = defaultdict(list)
    for person, row in by_person(report).items():
        group = "All" if assignment is None else assignment.get(person, {}).get("group", "")
        if not group or not group.strip():
            raise ValueError("Assign every report ID to a group in the person,group CSV.")
        buckets[group].append(row)
    return [{"group": name, "people": len(rows), **measure(rows)} for name, rows in buckets.items()]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("report", type=Path)
    parser.add_argument("--groups", type=Path)
    parser.add_argument("-o", "--output", type=Path, help="New CSV path (defaults to stdout)")
    args = parser.parse_args()
    try:
        rows = summarize(read_rows(args.report), read_rows(args.groups) if args.groups else None)
        out = args.output.open("x", encoding="utf-8-sig", newline="") if args.output else sys.stdout
        try:
            writer = csv.DictWriter(out, fieldnames=list(rows[0]), lineterminator="\n")
            writer.writeheader()
            writer.writerows(rows)
        finally:
            if args.output:
                out.close()
    except KeyError as exc:
        parser.error(
            f"Missing CSV column {exc}. Use a ChronoGeoLab export and check group headers."
        )
    except (ValueError, OSError) as exc:
        parser.error(str(exc))


if __name__ == "__main__":
    main()
