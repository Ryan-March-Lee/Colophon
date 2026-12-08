"""Native setup and maintenance windows, shown while the book service is offline."""

from __future__ import annotations

import os
import queue
import sqlite3
import threading
import tkinter as tk
from pathlib import Path
from tkinter import filedialog, messagebox, ttk

from .workspace import Paused, WorkspaceError, finish_cleanup, migrate, validate_target
from .updater import UpdateError


ERRORS = (WorkspaceError, OSError, sqlite3.Error)
BRIDGE_ERRORS = (*ERRORS, UpdateError)


def readable_error(exc):
    if isinstance(exc, OSError) and exc.errno == 28:
        return "目标磁盘空间不足。请释放空间后重试。"
    return str(exc)


def _window(title: str):
    window = tk.Tk()
    window.title("Colophon · " + title)
    window.minsize(600, 220)
    body = ttk.Frame(window, padding=22)
    body.pack(fill="both", expand=True)
    ttk.Label(body, text=title, font="TkHeadingFont").pack(anchor="w")
    return window, body


def select_workspace(store, default: Path, schema: Path, *, recovery=""):
    window, body = _window("选择书库位置" if not recovery else "书库位置不可用")
    result = None
    path = tk.StringVar(value=str(default))
    error = tk.StringVar(value=recovery)
    existing_default = (default / "library.db").is_file()

    def choose(mode):
        nonlocal result
        selected = default
        if mode != "default":
            initial = Path(path.get())
            initial = initial if initial.is_dir() else initial.parent
            answer = filedialog.askdirectory(parent=window, initialdir=str(initial), mustexist=True,
                                             title="选择已有书库" if mode == "existing" else "选择空文件夹")
            if not answer:
                return
            selected = Path(answer)
            path.set(answer)
        try:
            result = store.select(selected, existing=mode == "existing" or
                                  (mode == "default" and existing_default), schema=schema)
        except ERRORS as exc:
            error.set(readable_error(exc))
        else:
            window.destroy()

    help_text = ("请重新连接磁盘后启动，或打开另一个已有书库。" if recovery else
                 "PDF 副本、数据库和备份将保存在书库中。请选择本机空间充足的磁盘。")
    ttk.Label(body, text=help_text, wraplength=550).pack(anchor="w", pady=(10, 8))
    ttk.Entry(body, textvariable=path, state="readonly").pack(fill="x")
    ttk.Label(body, textvariable=error, wraplength=550, foreground="#a22c26").pack(anchor="w", pady=(8, 12))
    controls = ttk.Frame(body)
    controls.pack(anchor="e", side="bottom")
    if not recovery:
        ttk.Button(controls, text="使用原书库" if existing_default else "使用默认位置",
                   command=lambda: choose("default")).pack(side="left", padx=4)
        ttk.Button(controls, text="选择空文件夹…", command=lambda: choose("new")).pack(side="left", padx=4)
    ttk.Button(controls, text="打开已有书库…", command=lambda: choose("existing")).pack(side="left", padx=4)
    ttk.Button(controls, text="退出", command=window.destroy).pack(side="left", padx=4)
    window.mainloop()
    return result


def _size(value):
    for unit in ("B", "KiB", "MiB", "GiB", "TiB"):
        if value < 1024 or unit == "TiB":
            return f"{value:.1f} {unit}"
        value /= 1024


def migration_window(store, state, *, autostart=False):
    window, body = _window("迁移工作区")
    job = state["job"]
    result = False
    stop = threading.Event()
    finished = queue.SimpleQueue()
    progress = {}
    worker = None
    phase = tk.StringVar(value="检测到尚未完成的迁移。")
    counts = tk.StringVar()
    failure = tk.StringVar()
    ttk.Label(body, text=f"原位置：{job['source']}\n新位置：{job['target']}", wraplength=560).pack(anchor="w", pady=(10, 10))
    ttk.Label(body, text="迁移期间请勿强制关闭程序。需要退出时，可使用「暂停并退出」。",
              wraplength=560).pack(anchor="w", pady=(0, 12))
    ttk.Label(body, textvariable=phase, wraplength=560).pack(anchor="w")
    bar = ttk.Progressbar(body, maximum=100)
    bar.pack(fill="x", pady=(6, 6))
    ttk.Label(body, textvariable=counts).pack(anchor="w")
    ttk.Label(body, textvariable=failure, foreground="#a22c26", wraplength=560).pack(anchor="w", pady=(6, 10))
    controls = ttk.Frame(body)
    controls.pack(anchor="e")

    def run():
        try:
            migrate(store, store.load(), progress.update, stop.is_set)
        except Paused:
            finished.put(("paused", ""))
        except Exception as exc:
            finished.put(("failed", readable_error(exc)))
        else:
            finished.put(("done", ""))

    def poll():
        nonlocal worker, result
        current = progress.copy()
        if current and not stop.is_set():
            name = current.get("current", "")
            phase.set(current["phase"] + (" · " + Path(name).name if name else ""))
            if "totalBytes" in current:
                total, done = current["totalBytes"], current["doneBytes"]
                percent = min(100, done * 100 // max(total, 1))
                bar.configure(value=percent)
                counts.set(f"{percent}% · {_size(done)} / {_size(total)} · 已校验 {current['doneFiles']} / {current['totalFiles']} 个文件")
        try:
            status, detail = finished.get_nowait()
        except queue.Empty:
            window.after(120, poll)
            return
        worker.join()
        worker = None
        if status in {"paused", "done"} or stop.is_set():
            result = status == "done" and not stop.is_set()
            window.destroy()
            return
        phase.set("迁移未完成。已完成的文件可以继续使用。")
        failure.set(detail)
        resume.state(["!disabled"])
        abandon.state(["!disabled"])
        pause.configure(text="退出")

    def start():
        nonlocal worker
        resume.state(["disabled"])
        abandon.state(["disabled"])
        phase.set("正在准备迁移…")
        failure.set("")
        progress.clear()
        pause.configure(text="暂停并退出")
        worker = threading.Thread(target=run)
        worker.start()
        window.after(120, poll)

    def exit_window():
        if worker is None:
            window.destroy()
            return
        stop.set()
        pause.state(["disabled"])
        phase.set("正在保存进度，稍后退出…")

    def use_original():
        nonlocal result
        if not messagebox.askyesno("放弃迁移", "将打开原书库，并清理本次迁移的临时副本。继续吗？", parent=window):
            return
        try:
            store.abandon(store.load())
        except ERRORS as exc:
            failure.set(readable_error(exc))
        else:
            result = True
            window.destroy()

    pause = ttk.Button(controls, text="退出", command=exit_window)
    pause.pack(side="left", padx=4)
    abandon = ttk.Button(controls, text="放弃迁移，打开原书库", command=use_original)
    abandon.pack(side="left", padx=4)
    resume = ttk.Button(controls, text="继续迁移", command=start)
    resume.pack(side="left", padx=4)
    window.protocol("WM_DELETE_WINDOW", exit_window)
    if autostart:
        window.after_idle(start)
    window.mainloop()
    return result


def show_error(title, text):
    window = tk.Tk()
    window.withdraw()
    try:
        messagebox.showerror(title, text, parent=window)
    finally:
        window.destroy()


class WorkspaceBridge:
    """Desktop-only operations exposed by run.py to the application's own WebView.

    The nine public methods take no arguments and return JSON-serializable objects.
    Expected workspace, OS, database and update failures become ``{"error": text}``;
    successful actions without data return ``{}``. See docs/desktop-bridge-contract.md
    for per-method results and the app/api boundary. No ordinary library HTTP
    operations belong on this bridge.
    """

    def __init__(self, store, path, url, reason, stop, updater):
        self._store = store
        self._path = path
        self._url = url
        self._reason = reason
        self._window = None
        self._preview = None
        self._requested = False
        self._updater = updater
        self._busy = threading.Lock()
        self._stop = stop
        self._cleanup_thread = None
        self._cleanup_error = ""

    def _guard(self):
        current = self._window.get_current_url() or ""
        if current.split("#", 1)[0] != self._url:
            raise WorkspaceError("只能从 Colophon 主界面管理工作区。")

    def _call(self, operation):
        try:
            self._guard()
            return operation()
        except BRIDGE_ERRORS as exc:
            return {"error": readable_error(exc)}

    def update_status(self):
        """Return the updater status object, or {error} for a bridge failure."""
        return self._call(self._updater.status)

    def update_check(self):
        """Start a background update check when allowed and return its status."""
        return self._call(self._updater.check)

    def update_download(self):
        """Start a background download when allowed and return its status."""
        return self._call(self._updater.download)

    def update_install(self):
        """Validate a ready installer, request window close, and return {}."""
        def install():
            if not self._busy.acquire(blocking=False):
                raise UpdateError("工作区正在处理其他操作，请稍后重试。")
            try:
                if self._requested or self._store.load().get("job"):
                    raise UpdateError("请先完成工作区迁移和清理，再安装更新。")
                installer = self._updater.prepare_install()
                self._requested = installer
                try:
                    self._window.destroy()
                except Exception:
                    self._requested = False
                    self._updater.cancel_install()
                    raise UpdateError("无法关闭应用，请稍后重试。") from None
                return {}
            finally:
                self._busy.release()

        return self._call(install)

    def workspace_info(self):
        """Return {path, notice, disabled}, or {error} for a bridge failure."""
        def info():
            state = self._store.load() if not self._reason else {}
            notice = self._cleanup_error or state.get("notice", "")
            if not notice and state.get("job", {}).get("phase") == "cleanup":
                notice = "新工作区已启用，正在清理旧副本。"
            return {"path": str(self._path), "notice": notice,
                    "disabled": self._reason or ("旧副本清理完成后才能迁移。" if state.get("job") else "")}

        return self._call(info)

    def workspace_open(self):
        """Open the current workspace folder on Windows and return {}."""
        def open_folder():
            if os.name != "nt":
                raise WorkspaceError("此操作目前仅在 Windows 桌面版提供。")
            os.startfile(self._path)
            return {}

        return self._call(open_folder)

    def workspace_choose(self):
        """Return a migration preview; cancellation or busy returns {}."""
        def choose():
            import webview

            if self._reason or self._store.load().get("job"):
                raise WorkspaceError(self._reason or "已有迁移或清理尚未完成。")
            if not self._busy.acquire(blocking=False):
                return {}
            try:
                self._preview = None
                paths = self._window.create_file_dialog(webview.FileDialog.FOLDER, directory=str(self._path.parent))
                if not paths:
                    return {}
                self._preview = self._store.preview(self._path, paths[0])
                return self._preview
            finally:
                self._busy.release()

        return self._call(choose)

    def workspace_start(self):
        """Save the previewed migration, request window close, and return {}."""
        def start():
            if not self._busy.acquire(blocking=False):
                raise WorkspaceError("正在检查工作区，请稍后重试。")
            try:
                if self._requested:
                    raise WorkspaceError("应用正在退出，请稍后重试。")
                if self._reason or not self._preview:
                    raise WorkspaceError(self._reason or "请先选择迁移目标。")
                self._store.begin(self._path, Path(self._preview["target"]))
                self._requested = True
                self._preview = None
                self._window.destroy()
                return {}
            finally:
                self._busy.release()

        return self._call(start)

    def workspace_ready(self):
        """Confirm the new workspace, start background cleanup, and return {}."""
        def ready():
            with self._busy:
                if self._reason or self._stop.is_set() or self._cleanup_thread is not None:
                    return {}
                state = self._store.load()
                job = state.get("job")
                if not job:
                    return {}
                validate_target(job)
                if job["phase"] == "starting":
                    job["phase"] = "cleanup"
                    self._store.save(state)
                elif job["phase"] != "cleanup":
                    return {}

                def cleanup():
                    try:
                        finish_cleanup(self._store, state, self._stop.is_set)
                    except Paused:
                        pass
                    except Exception as exc:
                        self._cleanup_error = "新工作区已启用，旧副本尚未清理；下次启动会重试。" + readable_error(exc)
                    finally:
                        self._notify()

                self._cleanup_thread = threading.Thread(target=cleanup)
                self._cleanup_thread.start()
            return {}

        return self._call(ready)

    def _notify(self):
        if self._stop.is_set():
            return
        try:
            self._window.run_js('window.dispatchEvent(new Event("colophon-workspace-updated"))')
        except Exception:
            pass  # The window may be closing; the status is available on next launch.
