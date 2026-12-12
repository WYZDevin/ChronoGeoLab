"""Compute a prism offline with the backend package and the bundled synthetic roads."""

from pathlib import Path

from app.tools.space_time_prism import compute_stp

if __name__ == "__main__":
    prism = compute_stp(
        start={"lng": -79.380, "lat": 43.65, "timestamp": "2025-01-01T10:00Z"},
        end={"lng": -79.379, "lat": 43.65, "timestamp": "2025-01-01T10:08Z"},
        roads=Path(__file__).with_name("roads.geojson"),
        speed_mode="walking",
        min_activity_minutes=2,
        time_slices=7,
    )
    print(prism.summary)
    print(prism.network[["edge_id", "dwell_start_sec", "dwell_end_sec"]])
    print(prism.slices[["_slice", "elapsed_sec", "geometry"]])
