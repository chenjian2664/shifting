# Releasing Shifting

This file documents how a release moves from a `git tag` to an
installer on a user's Mac. It covers the release workflow, the
Gatekeeper / quarantine model that decides what users see on first
launch, and updates from the sidebar. The
[signed macOS releases runbook](scripts/macos-release.md) covers
certificates, notarization credentials, and signing checks.

---

## The release flow at a glance

| Stage         | How                                                                 |
|---------------|---------------------------------------------------------------------|
| Build the DMG | GitHub Actions on tag push (`release.yml`), signed with Developer ID and notarized |
| Hosting       | GitHub Releases assets include DMG, ZIP, ZIP delta, `update-darwin-<arch>.json`, the component ZIPs, and Linux's AppImage and .deb |
| User installs | Download → standard "downloaded from the Internet" prompt → Open    |
| User upgrades | Sidebar **Update to v…** button, from the first signed release on   |

---

## Cutting a release (manual + automated paths)

### Versioning

These places carry the version number — keep them in sync before tagging.
The app reads its own version from `frontend/package.json` through
`app.getVersion()`.

| File                                                      | Field                                   |
|-----------------------------------------------------------|-----------------------------------------|
| `frontend/package.json`                                   | `version` and the four `@shifting/*` dependencies |
| `frontend/packages/ui/package.json`                       | `version`                               |
| `frontend/plugins/{google,jira,remote}/package.json`      | `version` and the `@shifting/ui` dependency |
| `frontend/package-lock.json`                              | the same fields for the root and the four workspaces |
| `backend/pom.xml`                                         | top-level `<version>`                   |
| every module `pom.xml` under `backend/` and `remote/`     | parent `<version>`                      |

The `shifting-codej.version` property in `backend/pom.xml` names the agent SDK release from Maven
Central, which follows the Codex release it runs. A Shifting release leaves it alone.

The poms change together from `backend/`:

```bash
mvn versions:set -DnewVersion=0.5.2 -DgenerateBackupPoms=false
```

`npm version --workspaces` leaves the `@shifting/*` dependency versions
behind, so edit the frontend rows by hand. Then check that
`git grep -n '<old version>'` finds only unrelated dependency versions.
Before any signing or publication, the release workflow checks that the
tagged commit is on `main` and that the tag, frontend version, backend
version and Remote parent versions agree. Run `python3 scripts/test_release.py`
to test the checks locally. Both CI and the release also run
`python3 scripts/audit_npm.py`. It sends public dependency names and versions
from the lockfile, including build tools, to npm's bulk advisory service.
Workspace names and links stay local. A failed check or a High or Critical
advisory blocks release before the signing job starts.

Run `python3 scripts/audit_swift.py` to check the public Swift revisions
from all three lockfiles against OSV. An advisory or a failed check blocks
the Mac and iPhone signing jobs. The release builds of the iPhone app,
Mac helper, client links and optional task host require the locked Swift
versions. If the manifest changes, refresh and review the affected
`Package.resolved` files before tagging. After Mac packaging, CI and release run
`python3 scripts/audit_npm.py --editor` to check the production dependencies
of the bundled Rust extension before publishing.

The iPhone app has its own version. A phone and a Mac talk only when their
`CompanionProtocol.version` (in `apple/Packages/ShiftingSync`) matches, so
raise it only for a change an older device can't read. When you raise it,
release the Mac first and the iPhone after it: Mac users update from the
sidebar, while the App Store updates phones on its own schedule. Until both
match, each side shows which device to update.

### Tag + push

```bash
# bump the versions above, commit, push to main first
git push origin main

# then tag and push the tag
git tag v0.1.0 -m "First public release"
git push origin v0.1.0
```

### What happens automatically

Pushing a `v*` tag runs the [release workflow](.github/workflows/release.yml).
After the checks above, the build jobs run in parallel with read access.

1. On macOS, Forge packages the app, Java, the backend, the editor and Codex. It signs
   them with Developer ID and submits them for notarization. Release checks
   verify the app inside the ZIP as well as the installer, and create a
   versioned update manifest with the size and SHA-256 of each download.
2. On Linux, the client build makes an AppImage and a .deb.
3. On native amd64 and arm64 runners, Maven verifies the message server and
   its dependencies. Docker builds the server and the HTTPS proxy, then checks
   the proxy's configuration with networking disabled. Grype checks
   the finished archives against a fresh advisory database. A scanner
   failure or a High or Critical finding stops publication for that tag,
   even if no fix is available. Check the matches and rebuild with corrected
   dependencies or an updated base image before retrying. Set the Actions
   repository variable `SHIFTING_PUBLISH_TASK_HOST` to exactly `true` only when
   ready to distribute the optional task host too.
4. Once all builds pass, a fresh runner attaches the installers, update
   manifest, ZIP delta and parts to the release. The current Apple silicon DMG also
   goes up as `Shifting-arm64.dmg` for the website. A tag containing a
   hyphen, such as `v0.2.0-rc1`, creates a prerelease.
5. Only after that, a separate runner publishes the images to GitHub's
   container registry. It checks their architectures and source revision
   before signing in and joins the two digests under the version. Only
   stable releases update `latest`.

After the first release, check the visibility of the server and proxy packages under
the organization's **Packages**. Make a package public only when everyone
should be able to pull it. Fill in the release notes on GitHub.

Update the Go image digest and the
module pins in [Dockerfile.proxy](remote/deploy/Dockerfile.proxy) as
security fixes arrive. When updating Caddy, remove each dependency override
that the new stable release already includes. Check both architectures
again with a manual release run on `main`.

### Manual fallback

If a tag run fails for a flaky reason, open it under **Actions →
Release** and choose **Re-run failed jobs**. The Mac job stops when the
release has its Mac files already: the app names its parts by their
SHA-256, so other ones under the same names would leave whoever has
that version without them. A manual run on `main` keeps verified installers
as Actions artifacts without publishing. You can retry publication with
the same build artifacts while they are retained. Installer artifacts last
seven days and image artifacts last one day.

Anyone signed in with repository read access can
[download Actions artifacts](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/download-workflow-artifacts).
That includes installers from a manual run and image archives from a tag run,
even while the container packages are private. Keep the repository private
until those artifacts are ready for public access or have expired.

Don't publish a DMG built locally with `npm run make`. It is unsigned,
so users would hit Gatekeeper's block, and it has no update manifest.

---

## Linux

Linux's app is a client of your account: it opens onto your Cloud host
and runs no work itself. `scripts/linux-packages.mjs` makes its .deb,
which installs the libraries it needs and Chromium's sandbox helper
setuid, and its AppImage, which needs a distribution that lets Chromium
sandbox itself without that helper. Ubuntu 24.04 and later restrict
that, so Ubuntu users take the .deb. Neither package updates itself.

---

## Why first launch is silent on your machine but not for users

macOS Gatekeeper inspects only files that carry the
`com.apple.quarantine` extended attribute. That attribute is set by
**the thing that downloaded the file** — Safari, Chrome, AirDrop,
Mail. Locally built files don't have it, so a `npm run make` install
opens silently no matter what.

Verify the difference:

```bash
xattr frontend/out/make/.../Shifting-0.1.0-arm64.dmg
# → (no output — locally built, no quarantine)

xattr ~/Downloads/Shifting-0.1.0-arm64.dmg
# → com.apple.quarantine  (downloaded via browser)
```

To preview what an end user actually sees without round-tripping
through a real release, simulate the quarantine attribute on a local
build:

```bash
xattr -w com.apple.quarantine "0181;0;Safari;" \
  frontend/out/make/.../Shifting-0.1.0-arm64.dmg
open frontend/out/make/.../Shifting-0.1.0-arm64.dmg
```

---

## What users see at each signing level

| State                                  | First-launch dialog                                                                | Has an "Open" button? |
|----------------------------------------|-----------------------------------------------------------------------------------|----------------------|
| Locally built, no quarantine attribute | _nothing_ — opens silently                                                        | n/a                  |
| Unsigned (0.5.5 and older releases)    | "Shifting can't be opened because the developer cannot be verified."              | ❌ no — must right-click → Open |
| Signed but not notarized               | "macOS cannot verify Shifting is free of malware."                                | ✅ yes               |
| Signed + notarized (0.5.6 and later)   | "Shifting is an app downloaded from the Internet. Are you sure you want to open it?" | ✅ yes               |
| App Store                              | _nothing_                                                                          | n/a                  |

Signing a new release does not change files users downloaded before.
Users of an unsigned release download a signed one once.

---

## Updates from the sidebar

An installed signed build checks the latest stable release's
`update-darwin-<arch>.json` every hour. When a newer version is
published, the sidebar shows **Update to v…**. Clicking it downloads
the app and any installed bundles that changed. Shifting then checks for
running work before restarting. A matching Electron version can use
`.zip.delta`. Keep the full ZIP available for earlier clients, Electron
upgrades and recovery.

An updater from before the Java split downloads Java under the existing
`engine` name. On first local startup after that upgrade, Shifting needs
a connection once to fetch the separate backend JAR. Subsequent in-app
updates stage both bundles before restarting and reuse each unchanged one.

The first signed build with the updater is 0.5.6, so 0.5.5 and older
cannot update themselves. Pre-releases are never offered, because
GitHub does not count them as the latest release. Keep the bundle
identifier and signing team the same across releases. Don't delete a
published ZIP, delta, component ZIP or manifest while that release is the latest.

For a full build, `SHIFTING_CARRY_PARTS=1` includes all four bundles
in the app. An update from that build copies unchanged bundles from the
installed app. Standard releases leave the bundles out of the app.

The release after 0.5.6 changes the bundle identifier from
`com.electron.shifting` to `io.github.shifting-labs.shifting`, so 0.5.6
can't update to it from the sidebar, and it starts with none of 0.5.6's
data. Its release notes must ask people to download it once, sign in and
add their repositories again, and allow the microphone and notifications
again.

---

## Universal binaries (Intel + Apple Silicon)

The DMG produced today is `arm64`-only. Intel Macs (and Rosetta
fallbacks) get an "app not supported on this Mac" dialog. Two
options when there's actual demand:

- **Two DMGs** — keep the current `arm64` build, add a second
  `forge.config.ts` matrix entry for `x64`. Workflow uploads both.
  Users pick the right one.
- **Universal binary** — add `arch: 'universal'` to `packagerConfig`.
  One DMG that runs everywhere, but ~70MB heavier on download.

Defer until someone asks. The app is targeted at developers, who
overwhelmingly run Apple Silicon by now.

---

## Protect release access

Use repository rulesets to restrict who can create, change or delete
`v*` tags and require review of changes to `main`, especially workflows,
build scripts and lockfiles. Check that CI passed for the tagged commit.
Only grant repository write access to trusted maintainers. Code guards in
a workflow cannot protect a signing secret from someone allowed to replace
that workflow.

Keep each external action pinned to a complete commit SHA. Verify the
commit in the upstream repository when updating a pin, and run
`actionlint .github/workflows/*.yml` before merging workflow changes.
