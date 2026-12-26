"""Compare two launches of the original Beta 1 portable build on a Windows test runner."""

import hashlib
import os
import shutil
import subprocess
import tempfile
import zipfile
from pathlib import Path
from urllib.request import urlopen

URL = (
    "https://github.com/WYZDevin/ChronoGeoLab/releases/download/v1.1.0-beta.1/"
    "ChronoGeoLab-1.1.0-beta.1-Windows-x64-portable.zip"
)
SHA256 = "b9a0f54e8af4ba203b888d761d1728f165fedc4c86d2b309494d3e3f00e44d59"


def main():
    if os.name != "nt":
        raise SystemExit("Run this diagnostic on Windows.")
    with tempfile.TemporaryDirectory(prefix="cgl-beta1-") as temp:
        root = Path(temp)
        archive = root / "original.zip"
        with urlopen(URL, timeout=90) as response, archive.open("wb") as output:
            shutil.copyfileobj(response, output)
        with archive.open("rb") as file:
            if hashlib.file_digest(file, "sha256").hexdigest() != SHA256:
                raise RuntimeError("Unexpected Beta 1 archive digest.")
        with zipfile.ZipFile(archive) as bundle:
            bundle.extractall(root)
        app = root / "ChronoGeoLab"
        command = [app / "ChronoGeoLab.exe", "--window-test"]
        env = dict(os.environ, CGL_DESKTOP_DATA_HOME=str(root / "profile"))
        subprocess.run(command, env=env, check=True, timeout=120)
        print("Beta 1: the unmarked portable build rendered the workspace.", flush=True)

        # Change only the download metadata on this temporary test copy.
        dll = app / "_internal/pythonnet/runtime/Python.Runtime.dll"
        Path(f"{dll}:Zone.Identifier").write_bytes(b"[ZoneTransfer]\r\nZoneId=3\r\n")
        result = subprocess.run(command, env=env, check=False, timeout=120)
        if result.returncode == 0:
            print("Beta 1: this Windows environment also accepted the marked assembly.")
            return
        log = (root / "profile/ChronoGeoLab/desktop.log").read_text(errors="replace")
        if "Failed to resolve Python.Runtime.Loader.Initialize" not in log:
            raise RuntimeError(f"Unexpected failure in Beta 1: {log[-1200:]}")
        print("Beta 1: reproduced Failed to resolve Python.Runtime.Loader.Initialize with ZoneId=3.")


if __name__ == "__main__":
    main()
