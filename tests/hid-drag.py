#!/usr/bin/env python3
"""Drive the real pointer over Kent's sidebar and read what the list did.

A mod only sees real mouse events, so the checks here post HID-level events
(CGEventPost to the HID tap): the pointer really moves, the button really goes
down and up, and a drag really is a drag. That needs Accessibility permission
for the process that owns the window - Herdr Core - in System Settings >
Privacy & Security > Accessibility.

Run it with pyobjc and Pillow through uv:

    uv run --with pyobjc-framework-Quartz --with pillow python tests/hid-drag.py drag --from-y 263 --to-y 294
    uv run --with pyobjc-framework-Quartz --with pillow python tests/hid-drag.py scan-edge --ys 700,730,745,770,800
    uv run --with pyobjc-framework-Quartz --with pillow python tests/hid-drag.py click --at 251,213
    uv run --with pyobjc-framework-Quartz --with pillow python tests/hid-drag.py smoke

`smoke` is the render-layer check: it never changes your groups or spaces. It
reads the sidebar as pixels and fails when the list is blank, when the header
strip has no text, when the sidebar repaints while nothing happens (the stuck
spinner class of bug), or when hovering a drawn row changes nothing. `--filter`
adds opening and closing the filter box, which needs the filter button's place:
pass --filter-at when the update chips push it sideways.

`scan-edge` is the check for the drag-to-scroll band: for each y it puts the
list back at the top, presses a row, drags to that y, holds, and reports
whether rows inside the crop band moved. A band that starts too far below the
rows you can see is exactly the bug the viewport height fixed.

Coordinates are window pixels; the window is found by name, so moving it is
fine. HERDR_APP_HOME (or --home) selects the home used for the sidebar width
and herdr-app shot; it does not choose a window. If more than one Herdr window
is on screen the script stops and lists them: pass --window-id, or close all
but one. A window chosen with --window-id must be brought to the front before
running, because HID events go to the window under the pointer.

The crop band defaults to a strip of rows that stays in view for both the
top and the scrolled state; widen it with --crop-top/--crop-bottom when the
window is much taller.
"""

import argparse
import json
import os
import subprocess
import sys
import tempfile
import time
from collections import Counter

try:
    import Quartz  # pyobjc-framework-Quartz
except ImportError:  # the pixel reads below only need Pillow
    Quartz = None
from PIL import Image, ImageChops

HOME = os.environ.get("HERDR_APP_HOME") or os.path.expanduser("~/.config/herdr-app")
# How far a pixel has to differ from its band's fill before it counts as drawn.
INK = 12
# The header strip is the first child of the sidebar: 31px tall, pl(16) pr(10).
HEADER = 31


def set_home(path):
    global HOME
    if not path:
        return
    HOME = os.path.abspath(os.path.expanduser(path))
    os.environ["HERDR_APP_HOME"] = HOME


def window(window_id=None):
    """The one Herdr window on screen, as (x, y, width, height) in screen points."""
    found = []
    for w in Quartz.CGWindowListCopyWindowInfo(Quartz.kCGWindowListOptionOnScreenOnly, Quartz.kCGNullWindowID):
        if (w.get("kCGWindowOwnerName") or "") != "Herdr":
            continue
        b = w.get("kCGWindowBounds") or {}
        if b.get("Width", 0) > 400 and b.get("Height", 0) > 300:
            found.append({
                "id": w.get("kCGWindowNumber"),
                "pid": w.get("kCGWindowOwnerPID"),
                "bounds": (b["X"], b["Y"], b["Width"], b["Height"]),
            })
    if not found:
        sys.exit("no Herdr window on screen: open it first")

    def listed():
        return "\n".join(
            f"  id={w['id']} pid={w['pid']} {w['bounds'][2]:.0f}x{w['bounds'][3]:.0f} at "
            f"{w['bounds'][0]:.0f},{w['bounds'][1]:.0f}"
            for w in found
        )

    if window_id is not None:
        match = next((w for w in found if w["id"] == window_id), None)
        if match is None:
            sys.exit(f"no Herdr window with id {window_id}; visible:\n{listed()}")
        return match["bounds"]
    if len(found) > 1:
        sys.exit("more than one Herdr window is visible; pass --window-id or close all but one:\n" + listed())
    return found[0]["bounds"]


def sidebar_width():
    try:
        with open(os.path.join(HOME, "shared.json")) as f:
            return float(json.load(f).get("sidebar.width") or 268)
    except (OSError, ValueError):
        return 268.0


class Pointer:
    def __init__(self, win):
        self.win = win

    def at(self, x, y):
        return (self.win[0] + x, self.win[1] + y)

    def _post(self, kind, x, y):
        e = Quartz.CGEventCreateMouseEvent(None, kind, self.at(x, y), Quartz.kCGMouseButtonLeft)
        Quartz.CGEventSetIntegerValueField(e, Quartz.kCGMouseEventClickState, 1)
        Quartz.CGEventPost(Quartz.kCGHIDEventTap, e)

    def move(self, x, y, wait=0.12):
        self._post(Quartz.kCGEventMouseMoved, x, y)
        time.sleep(wait)

    def down(self, x, y):
        self._post(Quartz.kCGEventLeftMouseDown, x, y)
        time.sleep(0.2)

    def drag(self, x, y, wait=0.12):
        self._post(Quartz.kCGEventLeftMouseDragged, x, y)
        time.sleep(wait)

    def up(self, x, y):
        self._post(Quartz.kCGEventLeftMouseUp, x, y)
        time.sleep(0.25)

    def pressed(self):
        return Quartz.CGEventSourceButtonState(Quartz.kCGEventSourceStateCombinedSessionState, Quartz.kCGMouseButtonLeft)

    def wheel(self, lines, x, y):
        e = Quartz.CGEventCreateScrollWheelEvent(None, Quartz.kCGScrollEventUnitLine, 1, lines)
        Quartz.CGEventSetLocation(e, self.at(x, y))
        Quartz.CGEventPost(Quartz.kCGHIDEventTap, e)

    def key(self, code):
        for down in (True, False):
            e = Quartz.CGEventCreateKeyboardEvent(None, code, down)
            Quartz.CGEventPost(Quartz.kCGHIDEventTap, e)
            time.sleep(0.05)


def shot(path):
    subprocess.run(["herdr-app", "shot", path], capture_output=True)
    return path


def band(path, top, bottom, width):
    return Image.open(path).crop((0, int(top), int(width), int(bottom))).convert("L")


def moved(before, after):
    diff = ImageChops.difference(before, after)
    changed = sum(1 for v in diff.getdata() if v > 8)
    return changed, diff.getbbox()


def scrolled(changed, box):
    """Rows moved, not just one row lit up: a scroll shifts the whole band."""
    return changed > 2500 and box is not None and box[3] - box[1] > 120


def drawn(path, top, bottom, width):
    """(inked pixels, [(y0, y1), ...]) for the sidebar band, in window pixels.

    A band with nothing but its fill means the rows never drew; the y ranges are
    the runs of inked lines, which is what a hover has to be aimed at.
    """
    crop = Image.open(path).crop((0, int(top), int(width), int(bottom))).convert("RGB")
    fill = Counter(crop.getdata()).most_common(1)[0][0]
    pixels = crop.load()
    inked = 0
    runs = []
    start = None
    for y in range(crop.size[1]):
        line = 0
        for x in range(crop.size[0]):
            r, g, b = pixels[x, y]
            if abs(r - fill[0]) + abs(g - fill[1]) + abs(b - fill[2]) > INK:
                line += 1
        inked += line
        if line and start is None:
            start = y
        elif not line and start is not None:
            runs.append((start + int(top), y + int(top)))
            start = None
    if start is not None:
        runs.append((start + int(top), crop.size[1] + int(top)))
    return inked, runs


def focus(window_id=None):
    # With one window, activating Herdr is enough. With an explicit id, the caller
    # has to bring that window forward: activating the app may pick another one.
    if window_id is not None:
        return
    subprocess.run(["open", "-a", "Herdr"])
    time.sleep(0.8)


def cmd_click(p, args):
    x, y = (float(v) for v in args.at.split(","))
    focus(args.window_id)
    p.move(1200, 600)
    p.move(x, y)
    p.down(x, y)
    p.up(x, y)
    print(f"clicked at {x},{y}; button down: {p.pressed()}")


def cmd_drag(p, args):
    width = sidebar_width()
    focus(args.window_id)
    p.move(1200, 600)
    p.move(args.press_x, args.press_y)
    p.down(args.press_x, args.press_y)
    pre = shot(tempfile.mktemp(suffix=".png"))
    try:
        for step in range(1, 6):
            y = args.press_y + (args.to_y - args.press_y) * step / 5
            p.drag(args.to_x, y, wait=0.1)
        time.sleep(args.hold)
        during = shot(tempfile.mktemp(suffix=".png"))
    finally:
        p.drag(width + 120, args.to_y)
        p.up(width + 120, args.to_y)
    changed, box = moved(band(pre, args.crop_top, args.crop_bottom, width), band(during, args.crop_top, args.crop_bottom, width))
    print(f"drag {args.press_y} -> {args.to_y}: {changed} pixels changed, band bbox {box}; button down: {p.pressed()}")


def cmd_scan_edge(p, args):
    width = sidebar_width()
    height = Image.open(shot(tempfile.mktemp(suffix=".png"))).size[1]
    bottom = args.crop_bottom or height * 0.6
    focus(args.window_id)
    print(f"window {p.win[0]:.0f},{p.win[1]:.0f} {p.win[2]:.0f}x{p.win[3]:.0f}; sidebar {width:.0f}; band {args.crop_top:.0f}..{bottom:.0f}")
    for y in [float(v) for v in args.ys.split(",")]:
        p.move(1200, 600)
        p.wheel(args.reset, width / 2, 400)
        time.sleep(0.7)
        pre = shot(tempfile.mktemp(suffix=".png"))
        p.move(args.press_x, args.press_y)
        p.down(args.press_x, args.press_y)
        try:
            p.drag(args.press_x, y, wait=0.1)
            time.sleep(args.hold)
            during = shot(tempfile.mktemp(suffix=".png"))
        finally:
            p.drag(width + 120, y)
            p.up(width + 120, y)
        changed, box = moved(band(pre, args.crop_top, bottom, width), band(during, args.crop_top, bottom, width))
        print(f"y={y:.0f}: {'scrolled' if scrolled(changed, box) else 'no'} ({changed} px, bbox {box})")
    print(f"button down: {p.pressed()}")


def cmd_smoke(p, args):
    width = sidebar_width()
    focus(args.window_id)
    p.move(1200, 600)  # park the pointer off the sidebar: nothing should be hovered
    time.sleep(args.settle)
    base = shot(tempfile.mktemp(suffix=".png"))
    height = Image.open(base).size[1]
    failures = []

    def check(name, ok, detail):
        print(f"{'ok  ' if ok else 'FAIL'} {name}: {detail}")
        if not ok:
            failures.append(name)

    inked, rows = drawn(base, HEADER + 4, height - 8, width)
    check("sidebar", inked > args.min_ink, f"{inked} inked pixels in the list band")
    head, _ = drawn(base, 0, HEADER, width)
    check("header", head > 20, f"{head} inked pixels in the header strip")
    if args.rows:
        check("rows", len(rows) >= args.rows, f"{len(rows)} drawn lines (wanted {args.rows})")
    else:
        print(f"info rows: {len(rows)} drawn lines")

    # A sidebar that repaints while nothing happens is the stuck-spinner class of bug.
    time.sleep(0.6)
    again = shot(tempfile.mktemp(suffix=".png"))
    changed, _ = moved(band(base, 0, height, width), band(again, 0, height, width))
    check("stable", changed <= args.flicker, f"{changed} pixels changed in {args.settle + 0.6:.1f}s with the pointer parked")

    if rows:
        y0, y1 = rows[min(args.row, len(rows) - 1)]
        p.move(width / 2, (y0 + y1) / 2)
        time.sleep(0.4)
        hovered = shot(tempfile.mktemp(suffix=".png"))
        lit, _ = moved(band(base, y0, y1, width), band(hovered, y0, y1, width))
        check("hover", lit > 20, f"{lit} pixels changed in the line at {y0}..{y1} under the pointer")
        p.move(1200, 600)
        time.sleep(0.4)
        away = shot(tempfile.mktemp(suffix=".png"))
        left, _ = moved(band(base, 0, height, width), band(away, 0, height, width))
        check("unhover", left <= args.flicker, f"{left} pixels differ from the first shot once the pointer leaves")
    else:
        print("info hover: no drawn line to hover")

    if args.filter:
        at = args.filter_at or f"{width - 79:.0f},16"
        x, y = (float(v) for v in at.split(","))
        p.move(x, y)
        p.down(x, y)
        p.up(x, y)
        time.sleep(0.6)
        opened = shot(tempfile.mktemp(suffix=".png"))
        grew, _ = moved(band(base, 0, HEADER + 40, width), band(opened, 0, HEADER + 40, width))
        check("filter-open", grew > 40, f"{grew} pixels changed around the header after clicking {at}")
        p.key(53)  # escape
        time.sleep(0.6)
        closed = shot(tempfile.mktemp(suffix=".png"))
        back, _ = moved(band(base, 0, HEADER + 40, width), band(closed, 0, HEADER + 40, width))
        check("filter-close", back <= args.flicker, f"{back} pixels differ from the first shot after escape")

    if failures:
        sys.exit("smoke failed: " + ", ".join(failures))
    print("smoke passed")


def main():
    if Quartz is None:
        sys.exit("pyobjc is missing: run this through uv (see the module docstring)")
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--home", help="Herdr home for sidebar width and herdr-app shot; defaults to HERDR_APP_HOME or ~/.config/herdr-app")
    ap.add_argument("--window-id", type=int, help="CGWindowNumber to drive; needed when several Herdr windows are visible")
    sub = ap.add_subparsers(dest="cmd", required=True)

    s = sub.add_parser("scan-edge", help="does holding a row at each y scroll the list?")
    s.add_argument("--ys", default="700,730,745,770,800", help="window y values to hold at")
    s.add_argument("--hold", type=float, default=1.2, help="seconds to hold at each y")
    s.add_argument("--press-x", type=float, default=100)
    s.add_argument("--press-y", type=float, default=150, help="a row near the top of the list")
    s.add_argument("--reset", type=int, default=120, help="wheel lines back to the top before each try")
    s.add_argument("--crop-top", type=float, default=200)
    s.add_argument("--crop-bottom", type=float, default=0, help="0 = 60%% of the window height")
    s.set_defaults(run=cmd_scan_edge)

    d = sub.add_parser("drag", help="press a row, drag it somewhere, let go")
    d.add_argument("--press-x", type=float, default=100)
    d.add_argument("--press-y", type=float, default=150)
    d.add_argument("--to-x", type=float, default=100)
    d.add_argument("--to-y", type=float, required=True)
    d.add_argument("--hold", type=float, default=0.35)
    d.add_argument("--crop-top", type=float, default=200)
    d.add_argument("--crop-bottom", type=float, default=740)
    d.set_defaults(run=cmd_drag)

    c = sub.add_parser("click", help="a real click at a window position")
    c.add_argument("--at", default="100,150", help="x,y in window pixels")
    c.set_defaults(run=cmd_click)

    m = sub.add_parser("smoke", help="is the sidebar drawing, and does it react?")
    m.add_argument("--settle", type=float, default=1.0, help="seconds to wait after parking the pointer")
    m.add_argument("--min-ink", type=int, default=300, help="inked pixels the list band needs to count as drawn")
    m.add_argument("--flicker", type=int, default=400, help="pixels that may change while nothing happens")
    m.add_argument("--rows", type=int, default=0, help="fail when fewer drawn lines than this; 0 = only report")
    m.add_argument("--row", type=int, default=1, help="which drawn line to hover")
    m.add_argument("--filter", action="store_true", help="also open and close the filter box")
    m.add_argument("--filter-at", help="x,y of the filter button; defaults to the place with no update chips")
    m.set_defaults(run=cmd_smoke)

    args = ap.parse_args()
    set_home(args.home)
    p = Pointer(window(args.window_id))
    args.run(p, args)


if __name__ == "__main__":
    main()
