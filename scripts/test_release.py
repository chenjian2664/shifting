"""Exercise the release gate without signing or uploading anything."""

import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from audit_npm import audit, editor_versions, public_versions
import audit_swift
from check_release import release


class TestRelease(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)
        for module in ["backend", "remote/protocol", "remote/server", "remote/worker"]:
            pom = self.root / module / "pom.xml"
            pom.parent.mkdir(parents=True)
            version = "<version>1.2.3-rc1</version>"
            if module != "backend":
                version = f"<parent>{version}</parent>"
            pom.write_text(f'<project xmlns="http://maven.apache.org/POM/4.0.0">{version}</project>')
        self.package = self.root / "frontend/package.json"
        self.package.parent.mkdir()
        self.package.write_text('{"version":"1.2.3-rc1"}')

    def test_server_and_proxy_until_the_host_is_requested(self):
        for setting in (None, "", "false", "yes"):
            self.assertEqual(release(self.root, "refs/heads/main", setting), ("1.2.3-rc1", "server proxy"))
        self.assertEqual(release(self.root, "refs/tags/v1.2.3-rc1", "true"), ("1.2.3-rc1", "server proxy host"))

    def test_rejects_other_branches_and_mismatched_tags(self):
        for ref in ("refs/heads/preview", "refs/tags/v1.2.3", "refs/tags/v1.2.3-rc1/other"):
            with self.assertRaisesRegex(ValueError, "tag"):
                release(self.root, ref, None)

    def test_rejects_invalid_version_or_mismatched_server(self):
        (self.root / "remote/server/pom.xml").write_text("<project/>")
        with self.assertRaisesRegex(ValueError, "remote/server"):
            release(self.root, "refs/heads/main", None)
        self.package.write_text('{"version":"1.2.3-rc..2"}')
        with self.assertRaisesRegex(ValueError, "release version"):
            release(self.root, "refs/heads/main", None)


class TestNpmAdvisories(unittest.TestCase):
    def test_editor_checks_installed_versions_and_expected_patch(self):
        with tempfile.TemporaryDirectory() as folder:
            ide = Path(folder)
            rust = {"id": "rust-lang.rust-analyzer", "version": "1.0.0", "client": {"patches": {
                "example": {"integrity": "expected", "version": "1.2.3"},
            }}}
            (ide / "runtimeManifest.json").write_text(json.dumps({"extensions": [rust]}))
            directory = ide / "extensions/rust-lang.rust-analyzer-1.0.0"
            directory.mkdir(parents=True)
            package = {"version": "1.2.3", "integrity": "expected", "resolved": "https://registry.npmjs.org/example/-/example-1.2.3.tgz"}
            lock = {"lockfileVersion": 3, "packages": {
                "node_modules/example": package, "node_modules/uninstalled": {"dev": True},
            }}
            path = directory / "package-lock.json"
            path.write_text(json.dumps(lock))
            self.assertEqual(editor_versions(ide), {"example": ["1.2.3"]})
            package["integrity"] = "changed"
            path.write_text(json.dumps(lock))
            with self.assertRaises(ValueError):
                editor_versions(ide)

    def test_only_public_packages_including_aliases_and_bundled_dependencies(self):
        packages = {
            "": {"name": "example", "version": "1.0.0"},
            "plugins/local": {"name": "local", "version": "1.0.0"},
            "node_modules/local": {"link": True, "resolved": "plugins/local"},
            "node_modules/alias": {
                "name": "sample", "version": "2.0.0", "dev": True, "integrity": "example",
                "resolved": "https://registry.npmjs.org/sample/-/sample-2.0.0.tgz",
            },
            "node_modules/alias/node_modules/nested": {"version": "3.0.0", "inBundle": True},
        }
        lock = {"lockfileVersion": 3, "packages": packages}
        self.assertEqual(public_versions(lock), {"sample": ["2.0.0"], "nested": ["3.0.0"]})
        packages["node_modules/alias"]["resolved"] = "https://example.invalid/sample.tgz"
        with self.assertRaises(ValueError):
            public_versions(lock)

    @patch("audit_npm.HTTPSConnection")
    def test_advisories_and_registry_failures_block_the_release(self, connection):
        response = connection.return_value.getresponse.return_value
        response.status = 200
        versions = {"sample": ["1.0.0"]}
        response.read.return_value = b"{}"
        audit(versions)
        for severity in ("high", "critical"):
            response.read.return_value = json.dumps({"sample": [{"severity": severity, "id": 123}]})
            with self.assertRaises(SystemExit):
                audit(versions)
        response.status = 503
        with self.assertRaises(RuntimeError):
            audit(versions)


class TestSwiftAdvisories(unittest.TestCase):
    @patch("audit_swift.HTTPSConnection")
    def test_checks_public_revisions_once_and_fails_closed(self, connection):
        revision = "a" * 40
        pin = {"identity": "swift-asn1", "location": "https://github.com/apple/swift-asn1.git",
               "state": {"revision": revision, "version": "1.0.0"}}
        commits = audit_swift.revisions([{"pins": [pin]}, {"pins": [pin]}])
        response = connection.return_value.getresponse.return_value
        response.status = 200
        response.read.return_value = b'{"results":[{}]}'
        audit_swift.audit(commits)
        request = connection.return_value.request.call_args
        self.assertEqual(json.loads(request.args[2]), {"queries": [{"commit": revision}]})
        response.read.return_value = b'{"results":[{"vulns":[{"id":"example"}]}]}'
        with self.assertRaisesRegex(SystemExit, "example"):
            audit_swift.audit(commits)
        response.read.return_value = b'{"results":[]}'
        with self.assertRaises(ValueError):
            audit_swift.audit(commits)
        pin["location"] = "https://example.invalid/swift-asn1.git"
        with self.assertRaises(ValueError):
            audit_swift.revisions([{"pins": [pin]}])


if __name__ == "__main__":
    unittest.main()
