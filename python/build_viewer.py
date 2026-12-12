"""Include the standalone Studio renderer in wheels, including editable installs."""

import subprocess
from pathlib import Path

from hatchling.builders.hooks.plugin.interface import BuildHookInterface


class ViewerHook(BuildHookInterface):
    def initialize(self, version, build_data):
        frontend = Path(self.root).parent / "app" / "front-end"
        asset = "chronogeolab/viewer.js"
        if frontend.is_dir():
            subprocess.run(["node", "build-python-viewer.mjs"], cwd=frontend, check=True)
        if not (Path(self.root) / asset).is_file():
            raise RuntimeError(
                "Build from the source checkout with frontend dependencies installed."
            )
        build_data["artifacts"] = [asset]
