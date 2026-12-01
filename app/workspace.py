"""Workspace selection and offline, resumable migration."""

from __future__ import annotations

import hashlib
import json
import os
import shutil
import sqlite3
import stat
import tempfile
from contextlib import contextmanager
from pathlib import Path
from uuid import uuid4


MANAGED_DIRS = ("files", "backups", ".colophon", ".trash")
MANAGED_FILES = ("library.db", "colophon.log", "colophon-error.log")
MARKER = ".colophon-migration"
PART = ".colophon-copy-part"
CHUNK = 4 * 1024 * 1024


class WorkspaceError(Exception):
    pass


class WorkspaceBusy(WorkspaceError):
    pass


class Paused(Exception):
    pass


def config_directory(frozen: bool, resource_root: Path) -> Path:
    base = os.environ.get("LOCALAPPDATA" if os.name == "nt" else "XDG_CONFIG_HOME")
    root = (Path(base) if base else Path.home() / ".config") / "ColophonSettings"
    if not frozen:
        key = hashlib.sha256(os.fsencode(resource_root)).hexdigest()[:16]
        root /= "dev-" + key
    return root.resolve()


@contextmanager
def exclusive_lock(path: Path):
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("a+b") as handle:
        handle.seek(0)
        try:
            if os.name == "nt":
                import msvcrt

                msvcrt.locking(handle.fileno(), msvcrt.LK_NBLCK, 1)
            else:
                import fcntl

                fcntl.flock(handle.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError as exc:
            raise WorkspaceBusy("Colophon 或其他进程正在使用这个工作区。") from exc
        yield


def workspace_lock(directory: Path, path: Path):
    root = directory.parent if directory.name.startswith("dev-") else directory
    key = hashlib.sha256(os.fsencode(os.path.normcase(str(path)))).hexdigest()
    return exclusive_lock(root / "locks" / (key + ".lock"))


def _info(path: Path):
    try:
        info = path.lstat()
    except FileNotFoundError:
        return None
    if stat.S_ISLNK(info.st_mode) or getattr(info, "st_file_attributes", 0) & 0x400:
        raise WorkspaceError(f"工作区内存在链接或重解析点：{path}")
    return info


def _root_id(path: Path) -> list[int]:
    info = _info(path)
    if info is None or not stat.S_ISDIR(info.st_mode) or path.resolve() != path:
        raise WorkspaceError(f"工作区不可用：{path}")
    return [info.st_dev, info.st_ino]


def _check_chain(path: Path) -> None:
    for parent in reversed((path, *path.parents)):
        _info(parent)


def _local_path(value: str | Path) -> Path:
    path = Path(value).expanduser()
    if not path.is_absolute() or ".." in path.parts:
        raise WorkspaceError("请选择本机磁盘上的绝对路径。")
    if os.name == "nt":
        import ctypes

        if path.drive.startswith("\\") or ctypes.windll.kernel32.GetDriveTypeW(str(path.anchor)) == 4:
            raise WorkspaceError("工作区不支持网络位置，请选择本机磁盘。")
    _check_chain(path)
    return path.resolve()


def _overlaps(first: Path, second: Path) -> bool:
    return first.is_relative_to(second) or second.is_relative_to(first)


def _writable(path: Path) -> None:
    with tempfile.NamedTemporaryFile(prefix=".colophon-write-", dir=path):
        pass


@contextmanager
def _database(path: Path, *, readonly: bool = False):
    mode = "ro" if readonly else "rw"
    connection = sqlite3.connect(path.as_uri() + "?mode=" + mode, uri=True, timeout=3)
    try:
        yield connection
    finally:
        connection.close()


def check_library(root: Path, *, integrity: bool = False) -> None:
    _check_chain(root)
    _root_id(root)
    db = root / "library.db"
    info = _info(db)
    if info is None or not stat.S_ISREG(info.st_mode):
        raise WorkspaceError(f"找不到书库数据库：{db}")
    for suffix in ("-wal", "-shm", "-journal"):
        sidecar = _info(db.with_name(db.name + suffix))
        if sidecar is not None and not stat.S_ISREG(sidecar.st_mode):
            raise WorkspaceError("SQLite 日志文件不是普通文件。")
    try:
        with _database(db, readonly=True) as connection:
            connection.execute("SELECT id FROM item LIMIT 1").fetchone()
            connection.execute("SELECT rel_path FROM file LIMIT 1").fetchone()
            if integrity and connection.execute("PRAGMA quick_check").fetchall() != [("ok",)]:
                raise WorkspaceError("目标书库数据库未通过完整性检查。")
    except sqlite3.Error as exc:
        raise WorkspaceError(f"无法打开有效的 Colophon 书库：{db}") from exc


def _inventory(root: Path):
    directories: list[Path] = []
    files: list[tuple[Path, os.stat_result]] = []

    def visit(path: Path):
        info = _info(root / path)
        if info is None:
            return
        if stat.S_ISDIR(info.st_mode):
            directories.append(path)
            for entry in sorted((root / path).iterdir()):
                visit(path / entry.name)
        elif stat.S_ISREG(info.st_mode):
            files.append((path, info))
        else:
            raise WorkspaceError(f"无法迁移非常规文件：{root / path}")

    for name in (*MANAGED_FILES, *MANAGED_DIRS):
        visit(Path(name))
    return directories, files


def _regular(path: Path):
    info = _info(path)
    if info is None or not stat.S_ISREG(info.st_mode):
        raise WorkspaceError(f"文件不可用：{path}")
    return info


def _digest(path: Path, cancel) -> str:
    _regular(path)
    value = hashlib.sha256()
    with path.open("rb") as handle:
        while data := handle.read(CHUNK):
            cancel()
            value.update(data)
    return value.hexdigest()


def _sync_directory(path: Path) -> None:
    if os.name != "nt":
        fd = os.open(path, os.O_RDONLY)
        try:
            os.fsync(fd)
        finally:
            os.close(fd)


def _replace(source: Path, target: Path) -> None:
    if os.name == "nt":
        import ctypes

        move = ctypes.WinDLL("kernel32", use_last_error=True).MoveFileExW
        move.argtypes = (ctypes.c_wchar_p, ctypes.c_wchar_p, ctypes.c_uint)
        if not move(str(source), str(target), 0x1 | 0x8):  # replace, write through
            raise ctypes.WinError(ctypes.get_last_error())
    else:
        source.replace(target)
        _sync_directory(target.parent)


class WorkspaceStore:
    def __init__(self, directory: Path, program: Path | None = None, *, legacy_library: Path | None = None):
        self.directory = directory
        self.program = program
        self.legacy_library = legacy_library
        self.path = directory / "workspace.json"

    def check_program_path(self, path: Path, *, existing: bool = False) -> None:
        if self.program is None or not _overlaps(self.program, path):
            return
        if existing and path == self.legacy_library and (path / "library.db").is_file():
            check_library(path)
            return
        raise WorkspaceError("请选择与 Colophon 程序目录分开的书库文件夹。旧版书库请先在关闭程序后完整复制到程序目录之外，再打开副本。")

    def load(self) -> dict:
        try:
            state = json.loads(self.path.read_text(encoding="utf-8"))
        except FileNotFoundError:
            return {}
        except ValueError as exc:
            raise WorkspaceError(f"无法读取工作区设置：{self.path}") from exc
        if not isinstance(state, dict):
            raise WorkspaceError(f"无法读取工作区设置：{self.path}")
        return state

    def active_path(self, state: dict) -> Path:
        path = _local_path(state["path"])
        self.check_program_path(path, existing=True)
        check_library(path)
        if state.get("identity") and _root_id(path) != state["identity"]:
            raise WorkspaceError(f"书库所在的磁盘或文件夹已改变：{path}")
        _writable(path)
        return path

    def save(self, state: dict) -> None:
        self.directory.mkdir(parents=True, exist_ok=True)
        fd, name = tempfile.mkstemp(prefix="workspace-", dir=self.directory)
        temporary = Path(name)
        try:
            with os.fdopen(fd, "w", encoding="utf-8") as handle:
                json.dump(state, handle, ensure_ascii=False)
                handle.flush()
                os.fsync(handle.fileno())
            _replace(temporary, self.path)
        finally:
            temporary.unlink(missing_ok=True)

    def select(self, value: str | Path, *, existing: bool, schema: Path) -> Path:
        path = _local_path(value)
        self.check_program_path(path, existing=existing)
        if _overlaps(self.directory, path):
            raise WorkspaceError("请选择专用于书库的文件夹。")
        with workspace_lock(self.directory, path):
            if existing:
                if _info(path / MARKER) is not None:
                    raise WorkspaceError("此书库仍有未完成的迁移，请从原 Colophon 继续。")
                check_library(path, integrity=True)
                _writable(path)
            else:
                path.mkdir(parents=True, exist_ok=True)
                if any(path.iterdir()):
                    raise WorkspaceError("请选择空文件夹，或使用「打开已有书库」。")
                _writable(path)
                db = path / "library.db"
                connection = sqlite3.connect(db)
                try:
                    connection.executescript(schema.read_text(encoding="utf-8"))
                except (OSError, sqlite3.Error):
                    connection.close()
                    db.unlink(missing_ok=True)
                    raise
                finally:
                    connection.close()
            self.save({"path": str(path), "identity": _root_id(path)})
        return path

    def preview(self, source: Path, selected: str | Path) -> dict:
        target = _local_path(selected)
        self._check_target(source, target)
        if target.is_dir() and any(target.iterdir()):
            target = target / "Colophon 书库"
            if target.exists():
                raise WorkspaceError("此位置已有 Colophon 书库子目录，请选择另一个文件夹。")
        self._check_target(source, target)
        parent = target.parent
        _writable(parent)
        _, entries = _inventory(source)
        size = sum(info.st_size for _, info in entries)
        free = shutil.disk_usage(parent).free
        if not _has_space(free, size):
            raise WorkspaceError("目标磁盘剩余空间不足，无法同时保留原书库和迁移副本。")
        return {"source": str(source), "target": str(target), "bytes": size, "free": free, "files": len(entries)}

    def _check_target(self, source: Path, target: Path) -> None:
        self.check_program_path(target)
        if _overlaps(source, target) or _overlaps(self.directory, target):
            raise WorkspaceError("目标不能和原书库相同、相互包含，或包含用户配置目录。")
        _check_chain(target)
        if target.exists() and not target.is_dir():
            raise WorkspaceError(f"目标不是文件夹：{target}")

    def begin(self, source: Path, target: Path) -> None:
        state = self.load()
        if state.get("job"):
            raise WorkspaceError("已有工作区迁移或清理尚未完成。")
        self._check_target(source, target)
        if target.exists() and any(target.iterdir()):
            raise WorkspaceError("目标文件夹已有内容，请重新选择。")
        _writable(target.parent)
        job = {"id": uuid4().hex, "source": str(source), "target": str(target),
               "sourceId": _root_id(source), "sourceParentId": _root_id(source.parent),
               "targetParentId": _root_id(target.parent), "phase": "copying"}
        self.save({"path": str(source), "identity": job["sourceId"], "job": job})

    def checkpoint(self, job: dict) -> Path:
        return self.directory / ("migration-" + job["id"] + ".sqlite3")

    def abandon(self, state: dict) -> None:
        job = state["job"]
        if job["phase"] == "cleanup":
            raise WorkspaceError("工作区已经切换，不能再打开旧副本。")
        source = Path(job["source"])
        if _root_id(source) != job["sourceId"]:
            raise WorkspaceError("原书库所在的文件夹已改变，无法打开。")
        with workspace_lock(self.directory, source):
            check_library(source)
        stage = _stage(job)
        note = ""
        try:
            if _info(stage) is not None:
                _check_chain(stage)
                _verify_marker(stage, job)
                shutil.rmtree(stage)
        except (OSError, WorkspaceError):
            note = f"未能清理迁移临时目录：{stage}"
        if job["phase"] in {"ready", "starting"} and Path(job["target"]).is_dir():
            note = f"目标处可能仍有一份书库副本：{job['target']}"
        self.save({"path": str(source), "identity": job["sourceId"], "notice": note})
        _remove_checkpoint(self.checkpoint(job))


def _remove_checkpoint(checkpoint: Path) -> None:
    try:
        checkpoint.unlink(missing_ok=True)
    except OSError:
        pass


def _has_space(free: int, required: int) -> bool:
    return free >= required + 8 * 1024 * 1024


def _stage(job: dict) -> Path:
    return Path(job["target"]).with_name(".colophon-moving-" + job["id"])


def _verify_marker(path: Path, job: dict) -> None:
    marker = path / MARKER
    if _regular(marker).st_size != len(job["id"]) or marker.read_text(encoding="ascii") != job["id"]:
        raise WorkspaceError(f"无法确认迁移目录的归属：{path}")


def _verify_copy(checkpoint: Path, target: Path, cancel) -> None:
    with _ledger(checkpoint) as ledger:
        for key, digest in ledger.execute("SELECT path, digest FROM copied"):
            cancel()
            path = target / key
            _check_chain(path)
            if _digest(path, cancel) != digest:
                raise WorkspaceError(f"已复制的文件发生变化：{key}。请放弃本次迁移后重新开始。")


@contextmanager
def _ledger(path: Path, *, create=False):
    if not create:
        _regular(path)
    connection = sqlite3.connect(path)
    try:
        if create:
            connection.execute("CREATE TABLE IF NOT EXISTS copied (path TEXT PRIMARY KEY, size INTEGER, digest TEXT)")
            connection.commit()
        yield connection
    finally:
        connection.close()


def _checkpoint_source(source: Path) -> None:
    check_library(source)
    with _database(source / "library.db") as connection:
        busy, _, _ = connection.execute("PRAGMA wal_checkpoint(TRUNCATE)").fetchone()
        if busy:
            raise WorkspaceError("原书库仍在使用中，请关闭其他正在使用它的程序。")
    wal = _info(source / "library.db-wal")
    if wal is not None and wal.st_size:
        raise WorkspaceError("原书库还有未保存完成的 SQLite 日志，请稍后重试。")


def migrate(store: WorkspaceStore, state: dict, report, stopped) -> None:
    """Copy with a durable per-file ledger; commit the new path only after publishing."""
    job = state["job"]
    source, target = Path(job["source"]), Path(job["target"])
    stage = _stage(job)

    def cancel():
        if stopped():
            raise Paused()

    def validating():
        cancel()
        report(phase="校验书库", current="library.db")

    if job["phase"] == "starting":
        validating()
        with workspace_lock(store.directory, target):
            validate_target(job)
        return

    with workspace_lock(store.directory, source), workspace_lock(store.directory, target):
        _check_chain(source)
        if _root_id(source) != job["sourceId"]:
            raise WorkspaceError("原书库所在的文件夹已改变，无法继续迁移。")
        store._check_target(source, target)
        if _root_id(target.parent) != job["targetParentId"]:
            raise WorkspaceError("目标磁盘或上级文件夹已改变，请重新连接原目标磁盘。")
        if job["phase"] == "copying" or _info(stage) is not None:
            _checkpoint_source(source)
            if target.exists() and any(target.iterdir()):
                raise WorkspaceError("目标文件夹已有内容，请清空后继续。")
            _writable(target.parent)
            if _info(stage) is None:
                stage.mkdir()
            _root_id(stage)
            if not any(stage.iterdir()):
                with (stage / MARKER).open("x", encoding="ascii") as handle:
                    handle.write(job["id"])
                    handle.flush()
                    os.fsync(handle.fileno())
                _sync_directory(stage)
            _verify_marker(stage, job)
            _copy_tree(store, job, stage, source, report, cancel)
            validating()
            check_library(stage, integrity=True)
            job["phase"] = "ready"
            store.save(state)

        if job["phase"] == "ready":
            validating()
            if _info(stage) is not None:
                if target.exists():
                    target.rmdir()  # only an empty directory; never overwrite user files
                stage.rename(target)
                _sync_directory(target.parent)
            else:
                # A crash between publishing the directory and saving the new path.
                _verify_marker(target, job)
                _verify_copy(store.checkpoint(job), target, cancel)
            _verify_marker(target, job)
            check_library(target, integrity=True)
            state["path"] = str(target)
            job["targetId"] = _root_id(target)
            state["identity"] = job["targetId"]
            job["phase"] = "starting"
            store.save(state)


def validate_target(job: dict) -> None:
    target = Path(job["target"])
    _check_chain(target)
    if _root_id(target) != job["targetId"]:
        raise WorkspaceError(f"迁移目标所在的磁盘或文件夹已改变：{target}")
    if job["phase"] == "starting":
        _verify_marker(target, job)
    check_library(target)


def _copy_tree(store, job, stage, source, report, cancel):
    report(phase="检查文件", current="")
    directories, entries = _inventory(source)
    total = sum(info.st_size for _, info in entries)
    completed_bytes = 0
    completed_files = 0

    def progress(phase, current, written=0):
        report(phase=phase, current=current, doneBytes=completed_bytes + written,
               totalBytes=total, doneFiles=completed_files, totalFiles=len(entries))

    for relative in directories:
        cancel()
        _check_chain(stage / relative)
        (stage / relative).mkdir(exist_ok=True)
    temporary = stage / PART
    if _info(temporary) is not None:
        _regular(temporary)
        temporary.unlink()

    with _ledger(store.checkpoint(job), create=True) as ledger:
        expected = {str(relative) for relative, _ in entries}
        for key, in ledger.execute("SELECT path FROM copied").fetchall():
            if key not in expected:
                _check_chain(stage / key)
                (stage / key).unlink(missing_ok=True)
                ledger.execute("DELETE FROM copied WHERE path = ?", (key,))
        ledger.commit()
        pending = []
        for relative, info in entries:
            cancel()
            origin, destination = source / relative, stage / relative
            key = str(relative)
            _check_chain(destination)
            saved = ledger.execute("SELECT size, digest FROM copied WHERE path = ?", (key,)).fetchone()
            progress("检查已复制文件", key)
            if (saved and saved[0] == info.st_size and _info(destination) is not None
                    and _digest(origin, cancel) == saved[1] == _digest(destination, cancel)):
                completed_bytes += info.st_size
                completed_files += 1
            else:
                # Remove an invalid or uncommitted copy before accounting for free space.
                if _info(destination) is not None:
                    _regular(destination)
                    destination.unlink()
                pending.append((relative, info))

        if not _has_space(shutil.disk_usage(stage).free, total - completed_bytes):
            raise WorkspaceError("目标磁盘剩余空间不足，请释放空间后继续。")
        for relative, info in pending:
            cancel()
            origin, destination = source / relative, stage / relative
            key = str(relative)
            digest = hashlib.sha256()
            written = 0
            progress("复制文件", key)
            _regular(origin)
            with origin.open("rb") as src, temporary.open("xb") as dst:
                while data := src.read(CHUNK):
                    cancel()
                    dst.write(data)
                    digest.update(data)
                    written += len(data)
                    progress("复制文件", key, written)
                dst.flush()
                os.fsync(dst.fileno())
            current = _regular(origin)
            if (written, current.st_size, current.st_mtime_ns) != (info.st_size, info.st_size, info.st_mtime_ns):
                raise WorkspaceError(f"文件在迁移期间发生变化，请重试：{key}")
            progress("校验文件", key, written)
            if _digest(temporary, cancel) != digest.hexdigest():
                raise WorkspaceError(f"文件校验失败：{key}")
            _replace(temporary, destination)
            ledger.execute("INSERT OR REPLACE INTO copied VALUES (?, ?, ?)", (key, written, digest.hexdigest()))
            ledger.commit()
            completed_bytes += written
            completed_files += 1
        progress("文件校验完成", "")


def finish_cleanup(store: WorkspaceStore, state: dict, stopped) -> None:
    job = state["job"]
    if job["phase"] != "cleanup":
        raise WorkspaceError("新书库还没有确认启动，不能清理旧副本。")
    source, target = Path(job["source"]), Path(job["target"])
    checkpoint = store.checkpoint(job)
    notice = ""
    with workspace_lock(store.directory, source):
        validate_target(job)
        _check_chain(source.parent)
        if _root_id(source.parent) != job["sourceParentId"]:
            raise WorkspaceError(f"旧书库所在的磁盘或文件夹已改变：{source.parent}")
        if _info(source) is not None:
            _check_chain(source)
            if _root_id(source) != job["sourceId"]:
                raise WorkspaceError(f"旧目录已改变，未自动清理：{source}")
            with _ledger(checkpoint) as ledger:
                rows = ledger.execute("SELECT path, size, digest FROM copied").fetchall()
            directories = {source}

            def cancel():
                if stopped():
                    raise Paused()

            def unchanged(key, size, digest):
                path = source / key
                _check_chain(path)
                info = _info(path)
                return info is not None and stat.S_ISREG(info.st_mode) and info.st_size == size and _digest(path, cancel) == digest

            database = next((row for row in rows if row[0] == "library.db"), None)
            if database is None:
                raise WorkspaceError("旧副本校验记录不完整，未执行清理。")
            # A newly opened or edited source may still need all of its attachments.
            source_db = _info(source / "library.db")
            if any(_info(source / ("library.db" + suffix)) is not None for suffix in ("-wal", "-shm", "-journal")) or (
                source_db is not None and not unchanged(*database)
            ):
                rows = []
            rows.sort(key=lambda row: row[0] == "library.db")
            for row in rows:
                cancel()
                path = source / row[0]
                try:
                    if unchanged(*row):
                        path.unlink()
                except WorkspaceError:
                    # A changed path or a link is not part of the verified source copy.
                    pass
                directories.update(parent for parent in path.parents if parent.is_relative_to(source))
            for path in sorted(directories, key=lambda item: len(item.parts), reverse=True):
                cancel()
                try:
                    _check_chain(path)
                    if path.is_dir() and not any(path.iterdir()):
                        path.rmdir()
                except WorkspaceError:
                    pass
            if source.exists():
                notice = f"旧目录中有未迁移或已改变的内容，已保留：{source}"
        marker = target / MARKER
        if _info(marker) is not None:
            _verify_marker(target, job)
            marker.unlink()
        store.save({"path": str(target), "identity": job["targetId"], "notice": notice})
        _remove_checkpoint(checkpoint)
