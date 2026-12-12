from pathlib import Path

import pytest

from chronogeolab import Client

EXAMPLES = Path(__file__).parents[1] / "examples"


@pytest.fixture
def client(tmp_path):
    return Client(tmp_path)


@pytest.fixture
def gps(client):
    return client.trajectory(
        EXAMPLES / "tracks.csv",
        time="dataTime",
        person="user_id",
        longitude="longitude",
        latitude="latitude",
        crs=4326,
    )


@pytest.fixture
def env(client):
    return client.environment(EXAMPLES / "hourly.geojson", hour="hour")
