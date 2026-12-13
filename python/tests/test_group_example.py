"""Exercise the same standalone CSV example offered by the workspace."""

import csv
import io
import subprocess
import sys
from pathlib import Path

import pytest

SCRIPT = Path(__file__).parents[2] / "app/front-end/public/examples/group_analysis.py"


def run_example(tmp_path, report, groups=None, valid=True):
    source = tmp_path / "export.csv"
    source.write_text(report, encoding="utf-8-sig")
    args = [sys.executable, str(SCRIPT), str(source)]
    if groups is not None:
        mapping = tmp_path / "groups.csv"
        mapping.write_text("person,group\n" + groups, encoding="utf-8")
        args.extend(["--groups", str(mapping)])
    proc = subprocess.run(args, capture_output=True, text=True, check=False)
    if valid:
        assert proc.returncode == 0, proc.stderr
        return list(csv.DictReader(io.StringIO(proc.stdout)))
    assert proc.returncode != 0 and not proc.stdout
    return proc.stderr


QUALITY = "person,strictSeconds,plannedSeconds,spanSeconds\n01,60,,60\n1,0,180,90\nNA,0,,0\n"


def test_quality_preserves_ids_and_distinguishes_equal_person_and_time_weights(tmp_path):
    (overall,) = run_example(tmp_path, QUALITY)
    assert overall["people"] == "3"
    assert overall["people_scored"] == "2"
    assert float(overall["mean_individual_quality_pct"]) == 50
    assert float(overall["pooled_strict_coverage_pct"]) == 25
    a, b = run_example(tmp_path, QUALITY, "01,North\n1,South\nNA,South\n")
    assert a["people"] == "1" and float(a["strict_person_minutes"]) == 1
    assert b["people"] == "2" and float(b["strict_person_minutes"]) == 0


def test_exposure_skips_pooled_row_and_preserves_unmatched_people(tmp_path):
    report = (
        "scope,person,durationSeconds,matchedSeconds,mean,indicator,unit,averaging\n"
        "pooled,,300,240,25,pm,ug/m3,time\n"
        "person,A,60,60,10,pm,ug/m3,time\n"
        "person,B,180,180,30,pm,ug/m3,time\n"
        "person,C,60,0,,pm,ug/m3,time\n"
    )
    a, b = run_example(tmp_path, report, "A,North\nB,North\nC,South\n")
    assert a["people"] == "2" and float(a["pooled_exposure"]) == 25
    assert b["pooled_exposure"] == "" and b["people_matched"] == "0"
    (sound,) = run_example(tmp_path, report.replace("pm,ug/m3,time", "noise,dBA,energy"))
    assert float(sound["pooled_match_pct"]) == 80
    assert float(sound["pooled_exposure"]) == pytest.approx(28.765065, abs=1e-5)


def test_rejects_ambiguous_group_membership(tmp_path):
    assert "every report ID" in run_example(tmp_path, QUALITY, "1,North\n", valid=False)
    assert "one row per person" in run_example(tmp_path, QUALITY, "1,A\n1,B\n", valid=False)
