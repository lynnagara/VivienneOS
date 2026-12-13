#!/usr/bin/env python3
"""Control a QEMU VM over its QMP socket.

Uses `screendump` to capture the screen and `input-send-event` to drive a
usb-tablet (absolute coordinates, 0-32767) and the keyboard.

Coordinates given to click/drag/move are screen pixels; they are scaled to the
tablet range using the size of the current screen (read from a fresh
screendump, cached between calls).

Usage:
  vmctl.py screenshot [OUT.png]
  vmctl.py move X Y
  vmctl.py click X Y [--button left|right|middle]
  vmctl.py double-click X Y
  vmctl.py drag X1 Y1 X2 Y2
  vmctl.py scroll X Y up|down [N]
  vmctl.py type TEXT
  vmctl.py key COMBO [COMBO ...]     e.g. ret, ctrl-alt-t, super, shift-tab
Options: --socket PATH (default /tmp/vivienne-qmp.sock, or $VMCTL_SOCKET)
"""
import argparse
import json
import os
import socket
import struct
import sys
import tempfile
import time

DEFAULT_SOCKET = os.environ.get("VMCTL_SOCKET", "/tmp/vivienne-qmp.sock")
STATE_DIR = os.environ.get("VMCTL_STATE", os.path.join(tempfile.gettempdir(), "vmctl"))
DEFAULT_SHOT = os.path.join(STATE_DIR, "screen.png")
ABS_MAX = 32767


class QMP:
    def __init__(self, path):
        self.sock = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        self.sock.connect(path)
        self.buf = b""
        self._read()  # greeting
        self.cmd("qmp_capabilities")

    def _read(self):
        while b"\n" not in self.buf:
            chunk = self.sock.recv(65536)
            if not chunk:
                raise ConnectionError("QMP socket closed")
            self.buf += chunk
        line, self.buf = self.buf.split(b"\n", 1)
        return json.loads(line)

    def cmd(self, name, **args):
        msg = {"execute": name}
        if args:
            msg["arguments"] = args
        self.sock.sendall(json.dumps(msg).encode() + b"\n")
        while True:
            reply = self._read()
            if "event" in reply:
                continue
            if "error" in reply:
                raise RuntimeError(f"{name}: {reply['error'].get('desc', reply['error'])}")
            return reply.get("return")

    def events(self, events):
        self.cmd("input-send-event", events=events)


# ---------- screen ----------

def png_size(path):
    with open(path, "rb") as f:
        head = f.read(24)
    if head[:8] != b"\x89PNG\r\n\x1a\n":
        raise ValueError(f"{path} is not a PNG")
    return struct.unpack(">II", head[16:24])


def screendump(q, out):
    out = os.path.abspath(out)
    os.makedirs(os.path.dirname(out), exist_ok=True)
    if os.path.exists(out):
        os.remove(out)
    q.cmd("screendump", filename=out, format="png")
    for _ in range(100):  # QEMU may write the file asynchronously
        if os.path.exists(out) and os.path.getsize(out) > 24:
            break
        time.sleep(0.05)
    w, h = png_size(out)
    os.makedirs(STATE_DIR, exist_ok=True)
    with open(os.path.join(STATE_DIR, "size"), "w") as f:
        f.write(f"{w} {h}")
    return w, h


def screen_size(q):
    os.makedirs(STATE_DIR, exist_ok=True)
    return screendump(q, os.path.join(STATE_DIR, "probe.png"))


# ---------- mouse ----------

def to_abs(v, size):
    v = max(0, min(v, size - 1))
    return round(v * ABS_MAX / max(size - 1, 1))


def move(q, x, y, size):
    w, h = size
    q.events([
        {"type": "abs", "data": {"axis": "x", "value": to_abs(x, w)}},
        {"type": "abs", "data": {"axis": "y", "value": to_abs(y, h)}},
    ])


def button(q, btn, down):
    q.events([{"type": "btn", "data": {"down": down, "button": btn}}])


def click(q, x, y, size, btn="left", count=1):
    move(q, x, y, size)
    time.sleep(0.05)
    for i in range(count):
        button(q, btn, True)
        time.sleep(0.04)
        button(q, btn, False)
        if i + 1 < count:
            time.sleep(0.08)


def drag(q, x1, y1, x2, y2, size, steps=20):
    move(q, x1, y1, size)
    time.sleep(0.05)
    button(q, "left", True)
    time.sleep(0.1)
    for i in range(1, steps + 1):
        move(q, x1 + (x2 - x1) * i / steps, y1 + (y2 - y1) * i / steps, size)
        time.sleep(0.02)
    time.sleep(0.1)
    button(q, "left", False)


def scroll(q, x, y, size, direction, n):
    move(q, x, y, size)
    btn = "wheel-up" if direction == "up" else "wheel-down"
    for _ in range(n):
        button(q, btn, True)
        button(q, btn, False)
        time.sleep(0.03)


# ---------- keyboard ----------

ALIASES = {
    "enter": "ret", "return": "ret", "esc": "esc", "escape": "esc",
    "backspace": "backspace", "bs": "backspace", "del": "delete",
    "ctrl": "ctrl", "control": "ctrl", "alt": "alt", "shift": "shift",
    "super": "meta_l", "win": "meta_l", "meta": "meta_l", "cmd": "meta_l",
    "altgr": "alt_r", "pgup": "pgup", "pageup": "pgup", "pgdn": "pgdn",
    "pagedown": "pgdn", "space": "spc", " ": "spc", "ins": "insert",
    "-": "minus", "=": "equal", "[": "bracket_left", "]": "bracket_right",
    ";": "semicolon", "'": "apostrophe", "`": "grave_accent", "\\": "backslash",
    ",": "comma", ".": "dot", "/": "slash", "\t": "tab", "\n": "ret",
}

UNSHIFTED = {
    " ": "spc", "\n": "ret", "\t": "tab", "-": "minus", "=": "equal",
    "[": "bracket_left", "]": "bracket_right", ";": "semicolon",
    "'": "apostrophe", "`": "grave_accent", "\\": "backslash",
    ",": "comma", ".": "dot", "/": "slash",
}
SHIFTED = {
    "!": "1", "@": "2", "#": "3", "$": "4", "%": "5", "^": "6", "&": "7",
    "*": "8", "(": "9", ")": "0", "_": "minus", "+": "equal",
    "{": "bracket_left", "}": "bracket_right", ":": "semicolon",
    '"': "apostrophe", "~": "grave_accent", "|": "backslash",
    "<": "comma", ">": "dot", "?": "slash",
}


def key_ev(code, down):
    return {"type": "key", "data": {"down": down, "key": {"type": "qcode", "data": code}}}


def char_codes(ch):
    """Return (qcode, needs_shift) for one character."""
    if ch.isascii() and ch.isalpha():
        return ch.lower(), ch.isupper()
    if ch.isdigit():
        return ch, False
    if ch in UNSHIFTED:
        return UNSHIFTED[ch], False
    if ch in SHIFTED:
        return SHIFTED[ch], True
    raise ValueError(f"cannot type character {ch!r}")


def press(q, codes, hold=0.05):
    q.events([key_ev(c, True) for c in codes])
    time.sleep(hold)
    q.events([key_ev(c, False) for c in reversed(codes)])


def type_text(q, text, delay=0.02):
    for ch in text:
        code, shift = char_codes(ch)
        press(q, ["shift", code] if shift else [code], hold=0.01)
        time.sleep(delay)


def parse_combo(combo):
    # "ctrl-alt-t", "ctrl+shift+minus", "-" alone means minus
    if combo in ("-", "+"):
        parts = [combo]
    else:
        parts = [p for p in combo.replace("+", "-").split("-") if p]
    codes = []
    for p in parts:
        lp = p.lower()
        if lp in ALIASES:
            codes.append(ALIASES[lp])
        elif len(p) == 1:
            codes.append(char_codes(p)[0])
        else:
            codes.append(lp)  # raw qcode: f1, tab, up, home, meta_l, ...
    return codes


# ---------- CLI ----------

def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--socket", default=DEFAULT_SOCKET)
    sub = ap.add_subparsers(dest="cmd", required=True)

    p = sub.add_parser("screenshot"); p.add_argument("out", nargs="?", default=DEFAULT_SHOT)
    p = sub.add_parser("move"); p.add_argument("x", type=float); p.add_argument("y", type=float)
    p = sub.add_parser("click"); p.add_argument("x", type=float); p.add_argument("y", type=float)
    p.add_argument("--button", default="left", choices=["left", "right", "middle"])
    p = sub.add_parser("double-click"); p.add_argument("x", type=float); p.add_argument("y", type=float)
    p = sub.add_parser("drag")
    for a in ("x1", "y1", "x2", "y2"):
        p.add_argument(a, type=float)
    p = sub.add_parser("scroll"); p.add_argument("x", type=float); p.add_argument("y", type=float)
    p.add_argument("direction", choices=["up", "down"]); p.add_argument("n", nargs="?", type=int, default=3)
    p = sub.add_parser("type"); p.add_argument("text")
    p = sub.add_parser("key"); p.add_argument("combos", nargs="+")

    a = ap.parse_args()
    q = QMP(a.socket)

    if a.cmd == "screenshot":
        w, h = screendump(q, a.out)
        print(f"{os.path.abspath(a.out)} {w}x{h}")
        return
    if a.cmd in ("move", "click", "double-click", "drag", "scroll"):
        size = screen_size(q)
        if a.cmd == "move":
            move(q, a.x, a.y, size)
        elif a.cmd == "click":
            click(q, a.x, a.y, size, a.button)
        elif a.cmd == "double-click":
            click(q, a.x, a.y, size, count=2)
        elif a.cmd == "drag":
            drag(q, a.x1, a.y1, a.x2, a.y2, size)
        else:
            scroll(q, a.x, a.y, size, a.direction, a.n)
    elif a.cmd == "type":
        type_text(q, a.text)
    elif a.cmd == "key":
        for c in a.combos:
            press(q, parse_combo(c))
            time.sleep(0.05)
    print("ok")


if __name__ == "__main__":
    try:
        main()
    except (RuntimeError, ValueError, ConnectionError, FileNotFoundError) as e:
        print(f"vmctl: {e}", file=sys.stderr)
        sys.exit(1)
