"""Check public npm versions without sending workspace names or the dependency tree."""

from http.client import HTTPSConnection
import json
from pathlib import Path
import re
import sys


def public_versions(lock):
    if lock.get("lockfileVersion") != 3:
        raise ValueError("Expected an npm v3 lockfile")
    versions = {}
    registry_packages = set()
    for path, package in sorted(lock["packages"].items()):
        parent, separator, install_name = path.rpartition("node_modules/")
        if not separator or package.get("link"):
            continue
        # An alias can have a different name from the package in the registry.
        name = package.get("name", install_name)
        version = package["version"]
        if not re.fullmatch(r"(?:@[\w.-]+/)?[\w.-]+", name) or not re.fullmatch(r"\d+\.\d+\.\d+[\w.+-]*", version):
            raise ValueError("Expected a registry package name and version")
        if package.get("inBundle"):
            if parent.rstrip("/") not in registry_packages:
                raise ValueError("Unexpected bundled npm dependency")
        elif not package.get("resolved", "").startswith(f"https://registry.npmjs.org/{name}/-/") or not package.get("integrity"):
            raise ValueError("Review npm dependencies outside the public registry or missing integrity data")
        registry_packages.add(path)
        versions.setdefault(name, set()).add(version)
    if not versions:
        raise ValueError("Expected public npm dependencies")
    return {name: sorted(values) for name, values in versions.items()}


def audit(versions):
    # npm audit can fall back to submitting the full lockfile on a registry error.
    registry = HTTPSConnection("registry.npmjs.org", timeout=30)
    try:
        registry.request("POST", "/-/npm/v1/security/advisories/bulk", json.dumps(versions), {"Content-Type": "application/json"})
        response = registry.getresponse()
        if response.status != 200:
            raise RuntimeError(f"npm advisory service returned HTTP {response.status}")
        report = json.load(response)
    finally:
        registry.close()
    blocked = False
    for name, advisories in report.items():
        if name not in versions or not isinstance(advisories, list):
            raise ValueError("Unexpected npm advisory response")
        for advisory in advisories:
            severity = advisory["severity"]
            if severity not in ("low", "moderate", "high", "critical"):
                raise ValueError("Unknown npm advisory severity")
            print(f"{name} {', '.join(versions[name])} — {severity} advisory {advisory['id']}")
            blocked |= severity in ("high", "critical")
    if blocked:
        raise SystemExit("High or Critical npm advisory found")


def editor_versions(ide):
    # This extension is rebuilt from upstream sources with production dependencies only.
    manifest = json.loads((ide / "runtimeManifest.json").read_text())
    rust = next(entry for entry in manifest["extensions"] if entry["id"] == "rust-lang.rust-analyzer")
    lockfile = ide / "extensions" / f"{rust['id']}-{rust['version']}" / "package-lock.json"
    lock = json.loads(lockfile.read_text())
    lock["packages"] = {key: value for key, value in lock["packages"].items() if not value.get("dev")}
    versions = public_versions(lock)
    for name, patch in rust["client"]["patches"].items():
        if lock["packages"][f"node_modules/{name}"]["integrity"] != patch["integrity"] or patch["version"] not in versions[name]:
            raise ValueError(f"Missing editor dependency update for {name}")
    return versions


if __name__ == "__main__":
    if sys.argv[1:] == ["--editor"]:
        versions = editor_versions(Path("frontend/vendor/parts/Editor.bundle/Contents/Resources/ide"))
    elif not sys.argv[1:]:
        versions = public_versions(json.loads(Path("frontend/package-lock.json").read_text()))
    else:
        raise SystemExit("Usage: python3 scripts/audit_npm.py [--editor]")
    audit(versions)
    print(f"Checked {len(versions)} public npm packages")
