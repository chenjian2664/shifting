"""Select desktop CI checks for the files a pull request changes."""

import os
import subprocess


ALL = {"backend", "frontend", "package", "scripts"}


def checks(path):
    # The browser fixtures exercise code across feature folders. Keep the frontend suites together.
    if path.startswith("frontend/src/") and path.endswith((".ts", ".tsx", ".css")):
        source = path.removeprefix("frontend/src/")
        # Forge and the HTML pages refer to entry points that TypeScript alone cannot check.
        if source.startswith(("ide/", "updates/")) or source.endswith("Preload.ts") or source in {
            "main.ts", "preload.ts", "renderer.tsx", "diagramPage.ts", "notices/entry.tsx", "css/opening.css",
            "backendProcess.ts", "parts.ts", "startCache.ts",
        }:
            return {"frontend", "package"}
        return {"frontend"}
    if path.startswith(("frontend/", "build/")):
        return {"frontend", "package"}
    if path == ".nvmrc" or path == "scripts/audit_npm.py":
        return {"frontend", "package", "scripts"}

    # Some fixtures have consumers in a second language.
    if path.startswith(("remote/protocol/examples/", "backend/plugins/jira/src/test/resources/")):
        return {"backend", "frontend"}
    if path.startswith(("apple/Packages/ShiftingSync/Tests/", "website/cloud/", "licenses/")):
        return {"backend"}
    if path.startswith(("backend/", "remote/protocol/", "remote/server/", "remote/worker/")):
        # The packaged backend must boot with the trimmed Java runtime.
        if path.endswith("/pom.xml") or (path.startswith("backend/") and "/src/main/" in path):
            return {"backend", "package"}
        return {"backend"}
    if path.startswith(("apple/Packages/", "apple/ShiftingMacHelper/", "apple/Shifting.xcodeproj/", "apple/Config/", "remote/apple/")):
        return {"package"}

    if path == "dev.sh" or (path.startswith("scripts/") and path.endswith(".sh")):
        return {"frontend", "scripts"}
    if path.startswith("services/jira-auth/") or path in {"scripts/check_release.py", "scripts/test_release.py", "scripts/test_dev.py"}:
        return {"scripts"}
    if path in {"scripts/ci_jobs.py", "scripts/test_ci_jobs.py"}:
        return ALL
    if path.startswith("scripts/") and not path.endswith(".md"):
        return {"scripts", "package"}

    # Apple and the static website have their own workflows. Markdown inside source trees can be a runtime resource.
    if path.startswith(("apple/", "website/", "docs/", "paper/", ".github/ISSUE_TEMPLATE/")):
        return set()
    if path.endswith(".md") and ("/" not in path or path.startswith((".github/", "scripts/")) or path == "remote/README.md"):
        return set()
    return ALL


def pull_request_checks():
    # Compare the merge commit to its base parent. Include both paths of renames, even on large PRs.
    diff = subprocess.check_output(["git", "diff", "--no-renames", "--name-only", "-z", "HEAD^1", "HEAD", "--"])
    return {job for path in diff.split(b"\0") if path for job in checks(os.fsdecode(path))}


if __name__ == "__main__":
    selected = pull_request_checks()
    print("Selected checks:", ", ".join(sorted(selected)) or "none")
    with open(os.environ["GITHUB_OUTPUT"], "a") as output:
        for job in sorted(ALL):
            print(f"{job}={str(job in selected).lower()}", file=output)
