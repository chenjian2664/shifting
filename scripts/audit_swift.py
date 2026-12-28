"""Check the public SwiftPM revisions used by each client against OSV."""

from http.client import HTTPSConnection
import json
from pathlib import Path
import re


LOCKFILES = [
    "apple/Packages/ShiftingSync/Package.resolved",
    "remote/apple/ShiftingRemote/Package.resolved",
    "apple/Shifting.xcodeproj/project.xcworkspace/xcshareddata/swiftpm/Package.resolved",
]


def revisions(locks):
    commits = {}
    for lock in locks:
        if not lock["pins"]:
            raise ValueError("Missing Swift package pins")
        for pin in lock["pins"]:
            name = pin["identity"]
            if name not in ("swift-crypto", "swift-asn1") or pin["location"] != f"https://github.com/apple/{name}.git":
                raise ValueError("Review the new Swift dependency before submitting its revision to OSV")
            state = pin["state"]
            if not re.fullmatch("[0-9a-f]{40}", state["revision"]):
                raise ValueError("Expected an exact Swift package revision")
            commits[state["revision"]] = f"{name} {state['version']}"
    return commits


def audit(commits):
    # OSV can list Swift fixes by Git revision alone, without a package/version match.
    body = json.dumps({"queries": [{"commit": revision} for revision in commits]})
    service = HTTPSConnection("api.osv.dev", timeout=30)
    try:
        service.request("POST", "/v1/querybatch", body, {"Content-Type": "application/json"})
        response = service.getresponse()
        if response.status != 200:
            raise RuntimeError(f"OSV returned HTTP {response.status}")
        results = json.load(response)["results"]
    finally:
        service.close()
    if len(results) != len(commits):
        raise ValueError("Incomplete OSV response")
    for name, result in zip(commits.values(), results):
        if result.get("vulns"):
            raise SystemExit(f"Review {name} before release. OSV reported " + ", ".join(item["id"] for item in result["vulns"]))
    print(f"Checked {len(commits)} public Swift revisions")


if __name__ == "__main__":
    audit(revisions(json.loads(Path(file).read_text()) for file in LOCKFILES))
