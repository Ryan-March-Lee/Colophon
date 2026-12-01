"""Prepare immutable build metadata and sign the final installer manifest."""

from __future__ import annotations

import argparse
import base64
import hashlib
import json
import os
import sys
from pathlib import Path

from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey, Ed25519PublicKey

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from app.release import MANIFEST_NAME, MAX_INSTALLER_SIZE, REPOSITORY, installer_name, version_key

BUILD_INFO = ROOT / "build" / "colophon-build.json"


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for block in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(block)
    return digest.hexdigest()


def prepare(version: str) -> None:
    version_key(version)
    key = os.environ.get("COLOPHON_UPDATE_PUBLIC_KEY", "").strip().lower()
    if key:
        Ed25519PublicKey.from_public_bytes(bytes.fromhex(key))
    BUILD_INFO.parent.mkdir(parents=True, exist_ok=True)
    BUILD_INFO.write_text(json.dumps({"version": version, "publicKey": key}), encoding="utf-8")


def sign(version: str) -> None:
    version_key(version)
    dist = ROOT / "dist"
    build = json.loads((dist / "Colophon" / "_internal" / BUILD_INFO.name).read_text(encoding="utf-8"))
    key = Ed25519PrivateKey.from_private_bytes(bytes.fromhex(os.environ["COLOPHON_UPDATE_PRIVATE_KEY"].strip()))
    if build != {"version": version, "publicKey": key.public_key().public_bytes_raw().hex()}:
        raise ValueError("The signing key or release version does not match the packaged build metadata")
    installer = dist / installer_name(version)
    size = installer.stat().st_size
    if not 0 < size <= MAX_INSTALLER_SIZE:
        raise ValueError("Unexpected installer size")
    digest = sha256_file(installer)
    payload = json.dumps({"format": 1, "repository": REPOSITORY, "version": version,
                          "installer": installer.name, "size": size, "sha256": digest}).encode("utf-8")
    (dist / MANIFEST_NAME).write_text(json.dumps({
        "payload": base64.b64encode(payload).decode("ascii"),
        "signature": base64.b64encode(key.sign(payload)).decode("ascii"),
    }), encoding="utf-8")


def generate_key(file: Path) -> None:
    key = Ed25519PrivateKey.generate()
    with file.open("x", encoding="ascii") as handle:
        handle.write(key.private_bytes_raw().hex() + "\n")
    print(key.public_key().public_bytes_raw().hex())


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("prepare").add_argument("version")
    commands.add_parser("sign").add_argument("version")
    commands.add_parser("keygen").add_argument("file", type=Path)
    args = parser.parse_args()
    if args.command == "keygen":
        generate_key(args.file)
    elif args.command == "prepare":
        prepare(args.version)
    else:
        sign(args.version)


if __name__ == "__main__":
    main()
