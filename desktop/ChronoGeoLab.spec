import runpy
import sys
from pathlib import Path

from PyInstaller.utils.hooks import collect_all

desktop = Path(SPECPATH)
release = runpy.run_path(str(desktop / "release.py"))
root = desktop.parent
datas = [(str(root / "app/front-end/dist"), "frontend"), (str(root / "LICENSE"), ".")]
binaries = []
hiddenimports = []
# These packages load native libraries/data or select implementations dynamically.
# NumPy, SciPy, Shapely and webview are handled by the standard/contrib hooks.
for package in ("pyproj", "pyogrio"):
    package_datas, package_binaries, package_imports = collect_all(package)
    datas += package_datas
    binaries += package_binaries
    hiddenimports += package_imports

a = Analysis(
    [str(desktop / "main.py")],
    pathex=[str(root / "app/back-end")],
    binaries=binaries,
    datas=datas,
    hiddenimports=hiddenimports,
    excludes=["pytest", "tkinter", "IPython"],
)
pyz = PYZ(a.pure)
exe = EXE(
    pyz, a.scripts, [], exclude_binaries=True,
    name="ChronoGeoLab", console=False,
    icon=str(desktop / "ChronoGeoLab.ico") if sys.platform == "win32" else None,
)
coll = COLLECT(exe, a.binaries, a.datas, name="ChronoGeoLab")

if sys.platform == "win32":
    # Keep the installed build in a folder. In the portable build the managed
    # assemblies travel inside the EXE, not as separate downloads in a ZIP.
    portable = EXE(
        pyz, a.scripts, a.binaries, a.datas, [],
        name="ChronoGeoLab-Portable", console=False,
        icon=str(desktop / "ChronoGeoLab.ico"),
    )

if sys.platform == "darwin":
    app = BUNDLE(
        coll,
        name="ChronoGeoLab.app",
        icon=str(desktop / "ChronoGeoLab.icns"),
        bundle_identifier="io.github.wyzdevin.ChronoGeoLab",
        version=release["BASE_VERSION"],
        info_plist={
            "CFBundleVersion": release["VERSION"].replace("-beta.", "b"),
            "LSMinimumSystemVersion": "15.0",
            "NSHighResolutionCapable": True,
            "NSAppTransportSecurity": {"NSAllowsLocalNetworking": True},
        },
    )
