"""Windows desktop updater. The web page never supplies a URL or executable path."""

from __future__ import annotations

import base64
import hashlib
import http.client
import json
import logging
import os
import re
import shutil
import sqlite3
import subprocess
import sys
import tempfile
import threading
import time
from contextlib import closing
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PublicKey

from .release import MANIFEST_NAME, MAX_INSTALLER_SIZE, REPOSITORY, Build, installer_name, version_key

LATEST_RELEASE = f"https://api.github.com/repos/{REPOSITORY}/releases/latest"
RELEASE_ROOT = f"https://github.com/{REPOSITORY}/releases/download"
DOWNLOAD_HOSTS = {"github.com", "api.github.com", "release-assets.githubusercontent.com", "objects.githubusercontent.com"}
CHUNK_SIZE = 128 * 1024
log = logging.getLogger(__name__)


def _sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as source:
        for block in iter(lambda: source.read(CHUNK_SIZE), b""):
            digest.update(block)
    return digest.hexdigest()


class UpdateError(Exception):
    pass


class _GitHubRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        url = urlsplit(newurl)
        if url.scheme != "https" or url.netloc not in DOWNLOAD_HOSTS:
            raise UpdateError("更新服务返回了不受信任的下载地址。")
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def _open(url: str):
    return build_opener(_GitHubRedirect()).open(Request(url, headers={"User-Agent": "Colophon-Updater"}), timeout=20)


def _read(url: str, limit: int) -> bytes:
    with _open(url) as response:
        data = response.read(limit + 1)
    if len(data) > limit:
        raise UpdateError("更新服务返回的数据过大。")
    return data


@dataclass(frozen=True)
class Update:
    version: str
    size: int
    sha256: str
    notes: str

    @property
    def url(self) -> str:
        return f"{RELEASE_ROOT}/v{self.version}/{installer_name(self.version)}"


def find_update(build: Build) -> Update | None:
    try:
        release = json.loads(_read(LATEST_RELEASE, 2 * 1024 * 1024))
    except HTTPError as exc:
        if exc.code == 404:
            return None  # The public repository has no stable release yet.
        raise
    try:
        tag = release["tag_name"]
        if not tag.startswith("v") or release["draft"] or release["prerelease"]:
            raise ValueError("Not a stable Colophon release")
        version = tag[1:]
        if version_key(version) <= version_key(build.version):
            return None
    except (KeyError, AttributeError, TypeError, ValueError) as exc:
        raise UpdateError("无法识别 GitHub 返回的正式版本。") from exc

    try:
        envelope = json.loads(_read(f"{RELEASE_ROOT}/{tag}/{MANIFEST_NAME}", 16 * 1024))
        payload = base64.b64decode(envelope["payload"], validate=True)
        signature = base64.b64decode(envelope["signature"], validate=True)
        key = Ed25519PublicKey.from_public_bytes(bytes.fromhex(build.public_key))
        key.verify(signature, payload)
        manifest = json.loads(payload)
        size = manifest["size"]
        digest = manifest["sha256"]
        if (manifest["format"] != 1 or manifest["repository"] != REPOSITORY or manifest["version"] != version
                or manifest["installer"] != installer_name(version) or type(size) is not int
                or not 0 < size <= MAX_INSTALLER_SIZE or not re.fullmatch(r"[0-9a-f]{64}", digest)):
            raise ValueError("Manifest does not match this release")
    except (InvalidSignature, KeyError, TypeError, ValueError) as exc:
        raise UpdateError("新版的更新清单未通过签名或内容校验，已停止更新。") from exc
    notes = release.get("body")
    return Update(version, size, digest, notes.strip()[:12000] if isinstance(notes, str) else "")


def _failure(exc: Exception) -> str:
    if isinstance(exc, UpdateError):
        return str(exc)
    log.warning("Update operation failed", exc_info=exc)
    if isinstance(exc, HTTPError):
        if exc.code in {403, 429}:
            return "GitHub 暂时限制了请求，请稍后重试。"
        return f"更新服务暂不可用（HTTP {exc.code}），请稍后重试。"
    if isinstance(exc, (URLError, TimeoutError, ConnectionError, http.client.HTTPException)):
        return "无法连接更新服务，请检查网络后重试。"
    if isinstance(exc, OSError):
        return "无法读写更新文件，请检查磁盘空间和目录权限后重试。"
    return "无法读取更新信息，请稍后重试。"


def install_download(path: Path, app_dir: Path) -> None:
    # PyInstaller prepends _internal to the Windows DLL search path, which a native installer must not inherit.
    import ctypes

    kernel = ctypes.windll.kernel32
    if not kernel.SetDllDirectoryW(None):
        raise ctypes.WinError()
    args = [str(path), "/SILENT", "/NOCANCEL", "/NORESTART", "/LOG", "/COLOPHONUPDATE", f"/DIR={app_dir}"]
    env = os.environ.copy()
    env["PYINSTALLER_RESET_ENVIRONMENT"] = "1"
    try:
        subprocess.Popen(args, cwd=path.parent, close_fds=True, env=env)
    finally:
        kernel.SetDllDirectoryW(getattr(sys, "_MEIPASS", None))


def backup_database(library: Path, version: str) -> Path:
    from .workspace import _info

    directory = library / "backups"
    _info(directory)  # Do not follow links or junctions in the workspace.
    directory.mkdir(exist_ok=True)
    stamp = datetime.now(timezone.utc).strftime("%Y%m%d-%H%M%S")
    with tempfile.NamedTemporaryFile(dir=directory, prefix=f"pre-update-{version}-{stamp}-", suffix=".part", delete=False) as file:
        partial = Path(file.name)
    try:
        with closing(sqlite3.connect((library / "library.db").as_uri() + "?mode=ro", uri=True)) as original:
            with closing(sqlite3.connect(partial)) as destination:
                original.backup(destination)
        return partial.rename(partial.with_suffix(".sqlite3"))
    finally:
        partial.unlink(missing_ok=True)


class DesktopUpdater:
    def __init__(self, build: Build, directory: Path, stop: threading.Event, *, installed: bool):
        self._build = build
        self._stop = stop
        self._directory = directory / "updates"
        self._lock = threading.Lock()
        self._update: Update | None = None
        self._installer: Path | None = None
        self._received = 0
        self._error = ""
        self._operation = None
        self._workers: set[threading.Thread] = set()
        self._disabled = "" if installed and build.public_key else (
            "此构建未配置更新签名公钥。" if installed else "请在 Windows 安装版中更新。"
        )
        self._state = "disabled" if self._disabled else "idle"

    def status(self) -> dict:
        with self._lock:
            return self._status()

    def _status(self) -> dict:
        update = self._update
        return {
            "version": self._build.version, "state": self._state, "disabled": self._disabled,
            "latest": update.version if update else None, "notes": update.notes if update else "",
            "size": update.size if update else 0, "received": self._received, "error": self._error,
        }

    def check(self) -> dict:
        return self._start({"idle", "current", "available", "check-error"}, "checking", self._check, "check-error")

    def download(self) -> dict:
        return self._start({"available"}, "downloading", self._download, "available")

    def _start(self, states, running, task, failed) -> dict:
        with self._lock:
            if self._state not in states or self._stop.is_set():
                return self._status()
            self._state, self._error, self._received = running, "", 0
            token = object()
            self._operation = token
            update = self._update
            if running == "checking":
                self._update = None

            def run():
                try:
                    task(token, update)
                except Exception as exc:
                    with self._lock:
                        if self._operation is token:
                            self._installer = None
                            self._received = 0
                            self._state, self._error = failed, _failure(exc)
                finally:
                    with self._lock:
                        self._workers.discard(threading.current_thread())

            worker = threading.Thread(target=run, daemon=True, name=f"colophon-update-{running}")
            self._workers.add(worker)
            try:
                worker.start()
            except RuntimeError as exc:
                self._workers.remove(worker)
                self._state, self._error = failed, _failure(exc)
            return self._status()

    def _check(self, token, _previous) -> None:
        update = find_update(self._build)
        with self._lock:
            if self._operation is token and not self._stop.is_set():
                self._update = update
                self._state = "available" if update else "current"

    def _download(self, token, update: Update | None) -> None:
        if update is None:
            raise UpdateError("请先检查更新。")
        self._directory.mkdir(parents=True, exist_ok=True)
        if shutil.disk_usage(self._directory).free < update.size:
            raise UpdateError("磁盘空间不足，无法下载更新。")
        hold = Path(tempfile.mkdtemp(prefix="download-", dir=self._directory))
        try:
            partial = hold / "installer.part"
            digest = hashlib.sha256()
            received = 0
            deadline = time.monotonic() + 30 * 60
            with _open(update.url) as response, partial.open("xb") as output:
                while True:
                    if self._stop.is_set() or time.monotonic() > deadline:
                        raise UpdateError("更新下载已中断，请重试。")
                    block = response.read(CHUNK_SIZE)
                    if not block:
                        break
                    received += len(block)
                    if received > update.size:
                        raise UpdateError("安装包大小与签名清单不一致。")
                    output.write(block)
                    digest.update(block)
                    with self._lock:
                        if self._operation is not token:
                            raise UpdateError("更新下载已中断，请重试。")
                        self._received = received
            if received != update.size or digest.hexdigest() != update.sha256:
                raise UpdateError("安装包校验失败，请重新下载。")
            installer = partial.rename(hold / installer_name(update.version))
            with self._lock:
                if self._operation is not token or self._stop.is_set():
                    raise UpdateError("更新下载已中断，请重试。")
                self._installer, self._state = installer, "ready"
        except BaseException:
            shutil.rmtree(hold, ignore_errors=True)
            raise

    def prepare_install(self) -> Path:
        with self._lock:
            if self._state != "ready":
                raise UpdateError("请先下载更新。")
            installer, update = self._installer, self._update
            if installer is None or update is None:
                raise UpdateError("请先下载更新。")
            self._state = "installing"
        try:
            if installer.stat().st_size != update.size or _sha256_file(installer) != update.sha256:
                raise UpdateError("安装包已改变，请重新下载。")
        except (UpdateError, OSError) as exc:
            shutil.rmtree(installer.parent, ignore_errors=True)
            with self._lock:
                self._installer, self._state, self._received = None, "available", 0
            raise UpdateError("无法验证已下载的安装包，请重新下载。") from exc
        return installer

    def cleanup(self, *, handoff: bool) -> None:
        if not handoff and self._installer:
            shutil.rmtree(self._installer.parent, ignore_errors=True)

    def shutdown(self) -> None:
        with self._lock:
            workers = tuple(self._workers)
        for worker in workers:
            if worker is not threading.current_thread():
                worker.join(timeout=45)

    def cancel_install(self) -> None:
        with self._lock:
            if self._state == "installing":
                self._state = "ready"

    def prune_downloads(self) -> None:
        if not self._disabled and self._directory.is_dir():
            for path in self._directory.glob("download-*"):
                # A directory can still be in use by Setup during the new version's startup.
                shutil.rmtree(path, ignore_errors=True)
