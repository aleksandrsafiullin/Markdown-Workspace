"""Check a mounted Markdown Workspace disk image using the dmgbuild environment."""

import json
import os
from pathlib import Path
import re
import subprocess
import sys

from ds_store import DSStore


def require(condition, message):
    if not condition:
        raise SystemExit(message)


def verify(root):
    conf = Path(__file__).resolve().parents[1] / "src-tauri" / "tauri.conf.json"
    config = json.loads(conf.read_text())
    layout = config["bundle"]["macOS"]["dmg"]
    name = config["productName"] + ".app"
    app = root / name
    require(app.is_dir() and not app.is_symlink(), "Missing app bundle")
    items = {entry.name for entry in root.iterdir() if not entry.name.startswith(".")}
    require(items == {name, "Applications"}, "Unexpected visible items")
    require(os.readlink(root / "Applications") == "/Applications", "Wrong install target")
    require((root / ".background.tiff").is_file(), "Missing Finder background")

    with DSStore.open(str(root / ".DS_Store"), "r") as db:
        view = db["."]["icvp"]
        bounds = db["."]["bwsp"]["WindowBounds"]
        left = db[name]["Iloc"]
        right = db["Applications"]["Iloc"]
    size = layout["windowSize"]
    require(list(map(int, re.findall(r"-?\d+", bounds)))[-2:] ==
            [size["width"], size["height"]], "Incorrect window size")
    for key, actual in (("appPosition", left), ("applicationFolderPosition", right)):
        require(actual == (layout[key]["x"], layout[key]["y"]), f"Wrong {key}")
    require(left[0] < right[0] and left[1] == right[1], "Misaligned icons")
    require(view["gridSpacing"] == 100 and view["iconSize"] == 112, "Invalid icon grid")
    require(view["backgroundType"] == 2 and view["backgroundImageAlias"],
            "Missing Finder background reference")
    # Finder extension flags on the copied bundle can invalidate strict verification.
    subprocess.run(["codesign", "--verify", "--deep", "--strict", str(app)], check=True)
    print(json.dumps(dict(app=left, applications=right, window=bounds,
                          iconSize=view["iconSize"], gridSpacing=view["gridSpacing"],
                          background=True, signatureVerified=True), indent=2))


if __name__ == "__main__":
    if len(sys.argv) != 2:
        raise SystemExit('Usage: python scripts/check-macos-dmg.py "/Volumes/Markdown Workspace"')
    verify(Path(sys.argv[1]).resolve(strict=True))
