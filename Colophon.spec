# -*- mode: python ; coding: utf-8 -*-
"""Collect the desktop application files for the Windows installer.

    .\build.ps1 -Version 1.0.0

The collected directory is an intermediate build, not a release asset.
"""

from pathlib import Path
import sys

from PyInstaller.utils.hooks import collect_all

ROOT = Path(SPECPATH)

datas = [
    (str(ROOT / "dist" / "web"), "web"),
    (str(ROOT / "docs"), "docs"),
    (str(ROOT / "app" / "schema.sql"), "app"),
    (str(ROOT / "build" / "colophon-build.json"), "."),
]

# pymupdf 在 app/meta_pdf.py 里是函数内导入，PyInstaller 扫不到，
# 需要显式收集原生库；pypdf 同理但更简单。
binaries = []
hiddenimports = [
    "jaraco.text",
    "jaraco.classes",
    "platformdirs",
    "uvicorn.logging",
    "uvicorn.loops.auto",
    "uvicorn.protocols.http.auto",
    "uvicorn.protocols.websockets.auto",
    "uvicorn.lifespan.on",
    "webview.platforms.winforms",
    "webview.platforms.edgechromium",
]

for package in ("pymupdf", "pypdf", "webview"):
    pkg_datas, pkg_binaries, pkg_hidden = collect_all(package)
    datas += pkg_datas
    binaries += pkg_binaries
    hiddenimports += pkg_hidden

a = Analysis(
    [str(ROOT / "run.py")],
    pathex=[str(ROOT)],
    binaries=binaries,
    datas=datas,
    hiddenimports=hiddenimports,
    hookspath=[],
    hooksconfig={},
    runtime_hooks=[],
    excludes=[
        "matplotlib",
        "numpy",
        "pandas",
        "IPython",
        "pytest",
        "setuptools",
    ],
    noarchive=False,
)

# A user PATH can resolve native dependencies from another application (such as MATLAB).
# When building in a venv based on Conda, use the base interpreter's matching DLLs.
runtime_bin = Path(sys.base_prefix) / "Library" / "bin"
if (Path(sys.base_prefix) / "conda-meta").is_dir():
    a.binaries = [
        (name, str(runtime_bin / name), kind)
        if name.lower().startswith(("libssl-", "libcrypto-")) and (runtime_bin / name).is_file()
        else (name, str(runtime_bin / name), kind)
        if name.lower() == "libexpat.dll" and (runtime_bin / name).is_file()
        else (name, source, kind)
        for name, source, kind in a.binaries
    ]

pyz = PYZ(a.pure)

exe = EXE(
    pyz,
    a.scripts,
    [],
    exclude_binaries=True,
    name="Colophon",
    debug=False,
    bootloader_ignore_signals=False,
    strip=False,
    upx=False,
    console=False,
    disable_windowed_traceback=False,
    icon=str(ROOT / "web" / "favicon.ico"),
)

coll = COLLECT(
    exe,
    a.binaries,
    a.datas,
    strip=False,
    upx=False,
    upx_exclude=[],
    name="Colophon",
)
