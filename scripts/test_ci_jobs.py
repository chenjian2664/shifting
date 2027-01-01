"""Keep shared inputs covered when selecting pull request checks."""

import unittest
from unittest.mock import patch

from ci_jobs import ALL, checks, pull_request_checks


class TestCiJobs(unittest.TestCase):
    def test_frontend_source_keeps_all_browser_suites_without_packaging(self):
        self.assertEqual(checks("frontend/src/agents/events.ts"), {"frontend"})
        for path in ("frontend/src/main.ts", "frontend/src/diagramPage.ts", "frontend/src/notices/entry.tsx",
                     "frontend/src/ide/runtimeManifest.json", "frontend/src/updates/delta.ts", "frontend/src/css/fonts/font.woff2",
                     "frontend/package-lock.json", "frontend/forge.config.ts"):
            with self.subTest(path=path):
                self.assertEqual(checks(path), {"frontend", "package"})

    def test_shared_inputs(self):
        cases = {
            "dev.sh": {"frontend", "scripts"},
            "scripts/prepare-macos-signing.sh": {"frontend", "scripts"},
            "services/jira-auth/broker.mjs": {"scripts"},
            "backend/app/src/test/java/TestApp.java": {"backend"},
            "backend/app/src/main/resources/agent-skills/example.md": {"backend", "package"},
            "remote/protocol/pom.xml": {"backend", "package"},
            "backend/plugins/jira/src/test/resources/jira/rich-description.md": {"backend", "frontend"},
            "remote/protocol/examples/message.json": {"backend", "frontend"},
            "website/cloud/index.html": {"backend"},
            "apple/Packages/ShiftingSync/Tests/ShiftingSyncTests/Fixtures/pairing-claim.json": {"backend"},
            "apple/ShiftingMacHelper/Helper.swift": {"package"},
            "remote/apple/ShiftingRemote/Package.resolved": {"package"},
        }
        for path, jobs in cases.items():
            with self.subTest(path=path):
                self.assertEqual(checks(path), jobs)

    def test_independent_changes_need_no_desktop_jobs(self):
        for path in ("README.md", "docs/design.md", "website/dist/index.html", "apple/Shifting/Work/Work.swift"):
            with self.subTest(path=path):
                self.assertEqual(checks(path), set())

    def test_workflow_and_unrecognized_inputs_run_everything(self):
        for path in (".github/workflows/ci.yml", "scripts/ci_jobs.py", ".nvmrc-new"):
            with self.subTest(path=path):
                self.assertEqual(checks(path), ALL)

    @patch("ci_jobs.subprocess.check_output")
    def test_combines_both_sides_of_moves_and_does_not_split_on_newlines(self, diff):
        diff.return_value = b"frontend/src/old.ts\0backend/app/src/test/new.ts\0docs/line\nbreak.md\0"
        self.assertEqual(pull_request_checks(), {"backend", "frontend"})
        self.assertIn("--no-renames", diff.call_args.args[0])
        self.assertIn("-z", diff.call_args.args[0])


if __name__ == "__main__":
    unittest.main()
