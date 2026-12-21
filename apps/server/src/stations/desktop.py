# SPDX-License-Identifier: AGPL-3.0-or-later
# SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
"""One attended operation in an explicitly selected application, on the primary display."""
import base64
import io
import json
import sys
import time


def run(action, allowed, windows, gui, approve):
    def describe(w):
        left, top, width, height = w.box
        return dict(app=w.getAppName(), title=w.title[:160], x=left, y=top, width=width, height=height)

    matches = [w for w in windows.getAllWindows() if w.isVisible and w.getAppName() in allowed]
    op = action["op"]
    if op == "windows":
        return {"text": json.dumps([describe(w) for w in matches[:32]])}
    app = action["app"]
    if app not in allowed:
        raise PermissionError()
    if op == "activate":
        target = next(w for w in matches if w.getAppName() == app)
    else:
        target = windows.getActiveWindow()
        if target not in matches or target.getAppName() != app:
            raise PermissionError()
    before = describe(target)
    if not approve(action, before):
        raise PermissionError()
    if op == "activate":
        target.activate()
        return {"text": "Window requested."}
    time.sleep(0.3)
    if windows.getActiveWindow() != target or describe(target) != before:
        raise PermissionError()
    if op == "screen":
        # Share only the part of the selected window visible on the primary screen.
        x, y = max(0, target.left), max(0, target.top)
        width, height = gui.size()
        right, bottom = min(width, target.right), min(height, target.bottom)
        if x >= right or y >= bottom:
            raise PermissionError()
        screen = gui.screenshot()
        sx, sy = screen.width / width, screen.height / height
        image = screen.crop((round(x*sx), round(y*sy), round(right*sx), round(bottom*sy)))
        image.thumbnail((1440, 1000))
        buf = io.BytesIO()
        image.convert("RGB").save(buf, "JPEG", quality=65)
        return {"text": json.dumps(dict(x=x, y=y, width=right-x, height=bottom-y)),
                "jpeg": base64.b64encode(buf.getvalue()).decode("ascii")}
    if op in ("point", "wheel"):
        x, y = (action["x"], action["y"]) if op == "point" else gui.position()
        if not gui.onScreen(x, y) or windows.getTopWindowAt(x, y) != target:
            raise PermissionError()
        if op == "point":
            gui.click(x, y)
        else:
            gui.scroll(max(-10, min(10, action["delta"])))
    elif op == "type":
        text = action["text"]
        if not text.isascii() or not text.isprintable() or len(text) > 500:
            raise PermissionError()
        for ch in text:
            if windows.getActiveWindow() != target:
                raise PermissionError()
            gui.write(ch, _pause=False)
    elif op == "press":
        gui.press(action["key"].lower().removeprefix("arrow"))
    else:
        raise PermissionError()
    return {"text": "Done."}


def main():
    import pyautogui
    import pywinctl
    import tkinter as tk
    from tkinter import messagebox

    def approve(action, window):
        root = tk.Tk()
        root.withdraw()
        root.attributes("-topmost", True)
        try:
            return messagebox.askyesno("Based · Allow once?", json.dumps(window) + "\n" +
                json.dumps(action) + "\nA screen capture may include overlapping content and go to the AI provider.",
                default="no", parent=root)
        finally:
            root.destroy()

    data = json.load(sys.stdin)
    print(json.dumps(run(data["action"], data["apps"], pywinctl, pyautogui, approve)))


if __name__ == "__main__":
    main()
