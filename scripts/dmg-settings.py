"""Settings for dmgbuild 2.0.0. Run from the repository root, see docs/release.md."""

import json
from pathlib import Path

tauri = Path("src-tauri")
config = json.loads((tauri / "tauri.conf.json").read_text())
layout = config["bundle"]["macOS"]["dmg"]
app = Path(defines["app"]).resolve()
if app.name != config["productName"] + ".app" or not (app / "Contents/Info.plist").is_file():
    raise ValueError("Pass the built Markdown Workspace.app using -D app=…")


def position(key):
    return (layout[key]["x"], layout[key]["y"])


files = [str(app)]
symlinks = {"Applications": "/Applications"}
icon_locations = {
    app.name: position("appPosition"),
    "Applications": position("applicationFolderPosition"),
}
window_rect = (
    position("windowPosition"),
    (layout["windowSize"]["width"], layout["windowSize"]["height"]),
)
icon_size = 112
text_size = 13
# Finder resets the entire icon view (including the background) for out-of-range spacing.
grid_spacing = 100
# Finder hides .app by default. SetFile -a E would add FinderInfo to the signed bundle.
background = str((tauri / layout["background"]).resolve())
icon = str((tauri / "icons/icon.icns").resolve())
format = "UDZO"
