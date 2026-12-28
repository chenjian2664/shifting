"""Resolve the versions and image list before the release gets credentials."""

import json
import os
from pathlib import Path
import re
from xml.etree import ElementTree


def release(root, ref, include_host):
    version = json.loads((root / "frontend/package.json").read_text())["version"]
    if not re.fullmatch(r"(?:0|[1-9][0-9]*)(?:\.(?:0|[1-9][0-9]*)){2}(?:-[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*)?", version):
        raise ValueError("Use a release version such as 1.0.0 or 1.0.0-rc1")
    if ref not in ("refs/heads/main", f"refs/tags/v{version}"):
        raise ValueError("Release from main or push a version tag matching frontend/package.json")
    for module in ["backend", "remote/protocol", "remote/server", "remote/worker"]:
        pom = ElementTree.parse(root / module / "pom.xml")
        field = "{*}version" if module == "backend" else "{*}parent/{*}version"
        if pom.findtext(field) != version:
            raise ValueError(f"{module}/pom.xml must match frontend/package.json")
    return version, "server proxy host" if include_host == "true" else "server proxy"


if __name__ == "__main__":
    version, images = release(Path.cwd(), os.environ["GITHUB_REF"], os.environ.get("INCLUDE_HOST"))
    print(f"version={version}")
    print(f"images={images}")
