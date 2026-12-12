"""Find reachable road fragments offline with the bundled synthetic roads."""

from pathlib import Path

from app.tools.space_time_prism import compute_pna

if __name__ == "__main__":
    pna = compute_pna(
        start={"lng": -79.380, "lat": 43.65, "timestamp": "2025-01-01T10:00Z"},
        end={"lng": -79.379, "lat": 43.65, "timestamp": "2025-01-01T10:08Z"},
        roads=Path(__file__).with_name("roads.geojson"),
        speed_mode="walking",
        min_activity_minutes=2,
    )
    print(f"Reachable road length: {pna.attrs['summary']['network_length_m']:.2f} m")
    print(pna[["edge_id", "dwell_start_sec", "dwell_end_sec", "geometry"]])
    # To export the road fragments, uncomment the next line.
    # pna.to_file("pna.geojson", driver="GeoJSON", index=False)
