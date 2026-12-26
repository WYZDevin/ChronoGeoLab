"""Build on the target OS with: uv run --project desktop python desktop/build.py"""

import argparse
import os
import platform
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

from release import BASE_VERSION, VERSION

DESKTOP = Path(__file__).resolve().parent
DIST = DESKTOP / "dist"
RELEASE = DIST / "release"


def smoke(executable, *, window=False):
    with tempfile.TemporaryDirectory(prefix="cgl-test-") as directory:
        env = dict(
            os.environ, CGL_DESKTOP_DATA_HOME=directory,
            CGL_AI_ENABLED="personal", CGL_AI_ACCESS_TOKEN="",
        )
        flag = "--window-test" if window else "--smoke-test"
        print(f"Testing {executable} {flag}", flush=True)
        try:
            subprocess.run([executable, flag], env=env, check=True, timeout=120)
        except (subprocess.CalledProcessError, subprocess.TimeoutExpired):
            log = Path(directory) / "ChronoGeoLab/desktop.log"
            if log.is_file():
                print(log.read_text(errors="replace"), file=sys.stderr)
            raise
        print(f"Passed {flag}", flush=True)


def portable_zip(name, executable):
    archive = shutil.make_archive(str(RELEASE / name), "zip", root_dir=DIST, base_dir="ChronoGeoLab")
    with tempfile.TemporaryDirectory(prefix="cgl-zip-") as directory:
        shutil.unpack_archive(archive, directory)
        smoke(Path(directory) / "ChronoGeoLab" / executable)


def windows(window_test):
    if platform.machine().lower() not in ("amd64", "x86_64"):
        raise SystemExit("Build the Windows distribution on x64.")
    name = f"ChronoGeoLab-{VERSION}-Windows-x64"
    portable = RELEASE / f"{name}-portable.exe"
    shutil.copyfile(DIST / "ChronoGeoLab-Portable.exe", portable)
    with tempfile.TemporaryDirectory(prefix="cgl-download-") as directory:
        # Test a fresh copy with no adjacent _internal folder, as downloaded.
        downloaded = Path(directory) / "Downloads" / portable.name
        downloaded.parent.mkdir()
        shutil.copyfile(portable, downloaded)
        marker = Path(f"{downloaded}:Zone.Identifier")
        marker.write_bytes(b"[ZoneTransfer]\r\nZoneId=3\r\n")
        smoke(downloaded)
        if window_test:
            smoke(downloaded, window=True)
        if b"ZoneId=3" not in marker.read_bytes():
            raise RuntimeError("The portable test must preserve the Windows download mark.")
        print("Verified standalone Windows download with ZoneId=3.", flush=True)

    compiler = shutil.which("ISCC.exe") or (
        Path(os.environ["ProgramFiles(x86)"]) / "Inno Setup 6/ISCC.exe"
    )
    subprocess.run([
        compiler, f"/DAppVersion={VERSION}", f"/DBaseVersion={BASE_VERSION}",
        f"/F{name}-Setup", "/Qp", "windows.iss",
    ], cwd=DESKTOP, check=True)
    installer = RELEASE / f"{name}-Setup.exe"
    silent = ["/VERYSILENT", "/SUPPRESSMSGBOXES", "/NORESTART"]
    with tempfile.TemporaryDirectory(prefix="cgl-install-") as directory:
        target = Path(directory) / "ChronoGeoLab Beta"
        subprocess.run([installer, *silent, f"/DIR={target}"], check=True, timeout=180)
        try:
            smoke(target / "ChronoGeoLab.exe")
            if window_test:
                smoke(target / "ChronoGeoLab.exe", window=True)
        finally:
            subprocess.run([target / "unins000.exe", *silent], check=True, timeout=90)


def macos(window_test):
    arch = "arm64"
    dmg = RELEASE / f"ChronoGeoLab-{VERSION}-macOS-{arch}.dmg"
    with tempfile.TemporaryDirectory(prefix="cgl-dmg-") as directory:
        staging = Path(directory) / "staging"
        staging.mkdir()
        app = "ChronoGeoLab.app"
        subprocess.run(["ditto", DIST / app, staging / app], check=True)
        (staging / "Applications").symlink_to("/Applications")
        subprocess.run([
            "hdiutil", "create", "-ov", "-volname", "ChronoGeoLab", "-format", "UDZO",
            "-srcfolder", staging, dmg,
        ], check=True)
        subprocess.run(["hdiutil", "verify", dmg], check=True)
        mount = Path(directory) / "mounted"
        subprocess.run([
            "hdiutil", "attach", "-readonly", "-nobrowse", "-mountpoint", mount, dmg,
        ], check=True)
        try:
            subprocess.run([
                "codesign", "--verify", "--deep", "--strict", mount / app,
            ], check=True)
            binary = mount / app / "Contents/MacOS/ChronoGeoLab"
            subprocess.run(["lipo", binary, "-verify_arch", arch], check=True)
            smoke(binary)
            if window_test:
                smoke(binary, window=True)
        finally:
            subprocess.run(["hdiutil", "detach", mount], check=True)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--skip-install", action="store_true", help="Reuse frontend node_modules")
    parser.add_argument("--window-test", action="store_true", help="Also open the packaged UI")
    args = parser.parse_args()
    if sys.platform == "darwin" and platform.machine() != "arm64":
        raise SystemExit("Build the macOS distribution on Apple silicon with arm64 Python.")
    npm = shutil.which("npm.cmd" if sys.platform == "win32" else "npm")
    if npm is None:
        raise SystemExit("Install Node.js 24 (including npm) before building.")
    frontend = DESKTOP.parent / "app/front-end"
    if not args.skip_install:
        subprocess.run([npm, "ci"], cwd=frontend, check=True)
    env = dict(os.environ, VITE_BACKEND_URL="", VITE_DESKTOP_VERSION=VERSION)
    subprocess.run([npm, "run", "build"], cwd=frontend, env=env, check=True)
    subprocess.run(
        [sys.executable, "-m", "PyInstaller", "--noconfirm", "--clean",
         "--distpath", DIST, "--workpath", DESKTOP / "build", DESKTOP / "ChronoGeoLab.spec"],
        cwd=DESKTOP, check=True,
    )
    RELEASE.mkdir(parents=True, exist_ok=True)
    if sys.platform == "darwin":
        macos(args.window_test)
    elif sys.platform == "win32":
        windows(args.window_test)
    else:
        portable_zip(f"ChronoGeoLab-{VERSION}-{sys.platform}-{platform.machine()}", "ChronoGeoLab")
    print(f"Desktop packages ready in {RELEASE}")


if __name__ == "__main__":
    main()
