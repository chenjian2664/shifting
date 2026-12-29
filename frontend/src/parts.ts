/*
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */
import { app, net } from 'electron';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { mkdir, mkdtemp, open, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { errorMessage } from './errorMessage';
import type { PartInfo, PartName, PartProgress } from './types';
import { isLater, RELEASES_URL } from './updates/contracts';

declare const __SHIFTING_SIGNED_RELEASE__: boolean;

// The engine has two independently signed bundles so a changed JAR never requires downloading the same Java again. The app's signed parts.json
// names the size and SHA-256 of each one's zip, and so does the release's update manifest for the version before it. Each downloads into the data
// folder the first time it's needed, and an update brings the new version of each this Mac has before it restarts. A full build carries the same
// bundles, so an update from it copies the ones the next release didn't change rather than downloading them.

type BundleName = PartName | 'backend';
const PARTS: Record<PartName, BundleName[]> = { engine: ['engine', 'backend'], editor: ['editor'], codex: ['codex'] };
export const PART_NAMES = Object.keys(PARTS) as PartName[];
const BUNDLES: Record<BundleName, { bundle: string; file: string; label: string }> = {
  // Updaters installed before the split look for jre/bin/java in Engine.bundle.
  engine: { bundle: 'Engine.bundle', file: path.join('jre', 'bin', 'java'), label: 'the engine' },
  backend: { bundle: 'Backend.bundle', file: 'shifting-backend.jar', label: 'the backend' },
  editor: { bundle: 'Editor.bundle', file: path.join('ide', 'runtimeManifest.json'), label: 'the editor' },
  codex: { bundle: 'Codex.bundle', file: path.join('codex', 'bin', 'codex'), label: 'Codex' },
};
// A connection that went quiet never errors by itself.
const GIVE_UP_AFTER = 5 * 60_000;

type Released = { sha256: string; size: number };
/** A part this Mac has: the release it's at, as that release's manifest named it, and the space it takes. */
type Kept = Released & { version: string; installed: number };
type Records = Partial<Record<BundleName, Kept>>;

const run = promisify(execFile);
const signedRelease = () => typeof __SHIFTING_SIGNED_RELEASE__ !== 'undefined' && __SHIFTING_SIGNED_RELEASE__;
const store = () => path.join(app.getPath('userData'), 'Parts');
const bundleIn = (folder: string, name: BundleName) => path.join(folder, BUNDLES[name].bundle);

function records(folder = store()): Records {
  try { return JSON.parse(readFileSync(path.join(folder, 'parts.json'), 'utf8')) as Records; }
  catch { return {}; }
}

/** A full build carries the part's bundle in its Resources. */
function carried(name: BundleName): boolean {
  return app.isPackaged && existsSync(path.join(bundleIn(process.resourcesPath, name), 'Contents', 'Resources', BUNDLES[name].file));
}

/** Where the part's files are, whether or not they're here yet: in a full app's bundle of it, else in the data folder's. */
export function partHome(name: BundleName): string {
  return path.join(bundleIn(carried(name) ? process.resourcesPath : store(), name), 'Contents', 'Resources');
}

/** Only the list packaged with the app can authorize a bundle in a signed build. */
function packagedList(): Partial<Record<BundleName, Released>> | undefined {
  try { return JSON.parse(readFileSync(path.join(process.resourcesPath, 'parts.json'), 'utf8')); }
  catch { return undefined; }
}

/** Installing from a disk image skips update staging, so an unchanged bundle may still be recorded under an earlier app version. */
function missing(name: BundleName, kept: Records): boolean {
  if (carried(name)) return false;
  const current = kept[name];
  return !current || !matchesRelease(name, current) || !existsSync(path.join(partHome(name), BUNDLES[name].file));
}

export function needsPart(name: PartName): boolean {
  if (!app.isPackaged) return false;
  const kept = records();
  return PARTS[name].some(bundle => missing(bundle, kept));
}

/** The packaged list pins the exact ZIP across versions. Only unsigned builds can rely on a download for their own version alone. */
function matchesRelease(name: BundleName, kept: Kept): boolean {
  const expected = packagedList()?.[name];
  if (expected === undefined) return !signedRelease() && kept.version === app.getVersion();
  return kept.sha256 === expected.sha256 && kept.size === expected.size;
}

/** Where releases are: GitHub's, or for an unsigned local build, a local copy of one that SHIFTING_RELEASES_URL names. */
function releases(): string {
  return !signedRelease() && process.env.SHIFTING_RELEASES_URL?.trim() || RELEASES_URL;
}

const partUrl = (name: BundleName, version: string) => `${releases()}/download/v${version}/Shifting-${name}-darwin-${process.arch}-${version}.zip`;

/** The part as a release's update manifest names it. */
export function releasedPart(manifest: unknown, name: BundleName): Released {
  const entry = (manifest as { parts?: Partial<Record<BundleName, Partial<Released>>> } | null)?.parts?.[name];
  if (typeof entry?.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(entry.sha256) || !Number.isSafeInteger(entry.size) || Number(entry.size) <= 0) {
    throw new Error(`The release doesn’t name ${BUNDLES[name].label}.`);
  }
  return { sha256: entry.sha256, size: Number(entry.size) };
}

/** Bytes that aren't what the release named, or a part that isn't signed as the app is. */
export class DamagedDownload extends Error {}

/** Streams url into file and checks it against the size and SHA-256 its release names; a connection quiet for five minutes gives up. */
export async function downloadChecked(url: string, file: string, expected: Released, onBytes: (received: number) => void, signal?: AbortSignal): Promise<void> {
  const quiet = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const waiting = () => { clearTimeout(timer); timer = setTimeout(() => quiet.abort(), GIVE_UP_AFTER); };
  const hash = createHash('sha256');
  let received = 0;
  waiting();
  try {
    const response = await net.fetch(url, { credentials: 'omit', signal: signal === undefined ? quiet.signal : AbortSignal.any([signal, quiet.signal]) });
    if (!response.ok || !response.body) throw new Error(`The download returned ${response.status}`);
    const output = await open(file, 'w');
    try {
      const reader = response.body.getReader();
      for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
        if (received + chunk.value.byteLength > expected.size) {
          await reader.cancel().catch(() => undefined);
          throw new DamagedDownload('The download doesn’t match its release.');
        }
        waiting();
        hash.update(chunk.value);
        await output.write(chunk.value);
        received += chunk.value.byteLength;
        onBytes(received);
      }
    }
    finally { await output.close(); }
  }
  finally { clearTimeout(timer); }
  if (received !== expected.size || hash.digest('hex') !== expected.sha256) throw new DamagedDownload('The download doesn’t match its release.');
}

let team: Promise<string> | undefined;
/** The team that signed this app, which must have signed every part it runs. */
function appTeam(): Promise<string> {
  team ??= run('/usr/bin/codesign', ['-d', '--verbose=2', path.resolve(process.resourcesPath, '..', '..')])
    .then(({ stderr }) => /^TeamIdentifier=([A-Z0-9]+)$/m.exec(stderr)?.[1], () => undefined)
    .then(found => {
      if (found !== undefined) return found;
      team = undefined;
      throw new Error('This copy of Shifting isn’t signed by a team.');
    });
  return team;
}

/** Unpacks a part's zip into folder and checks its bundle: in a signed release, signed by this app's team with every file as signed. */
async function unpack(name: BundleName, zip: string, folder: string): Promise<string> {
  await run('/usr/bin/ditto', ['-x', '-k', zip, folder]);
  const bundle = bundleIn(folder, name);
  if (signedRelease()) {
    const requirement = `=anchor apple generic and certificate leaf[subject.OU] = "${await appTeam()}"`;
    await run('/usr/bin/codesign', ['--verify', '--deep', '--strict', '-R', requirement, bundle])
      .catch(() => { throw new DamagedDownload(`The download of ${BUNDLES[name].label} isn’t signed as Shifting is.`); });
  }
  if (!existsSync(path.join(bundle, 'Contents', 'Resources', BUNDLES[name].file))) throw new DamagedDownload(`The download doesn’t hold ${BUNDLES[name].label}.`);
  return bundle;
}

async function installedSize(folder: string): Promise<number> {
  const { stdout } = await run('/usr/bin/du', ['-sk', folder]);
  return Number.parseInt(stdout, 10) * 1024;
}

const progress = new Map<PartName, PartProgress>();
let report: (progress: PartProgress) => void = () => {};
/** Where each part's download is, for the screens that wait on one. */
export function onPartProgress(listener: (progress: PartProgress) => void): void { report = listener; }
function publish(next: PartProgress): void {
  progress.set(next.name, next);
  report(next);
}

async function manifestOf(version: string): Promise<unknown> {
  const manifest = await net.fetch(`${releases()}/download/v${version}/update-darwin-${process.arch}.json`,
    { credentials: 'omit', signal: AbortSignal.timeout(20_000), cache: 'no-store' });
  if (!manifest.ok) throw new Error(`The release’s list of parts returned ${manifest.status}.`);
  return await manifest.json();
}

// Unpack each ZIP in its own folder so extra files cannot overwrite another bundle checked earlier.
async function downloadBundle(name: BundleName, version: string, entry: Released, dest: string, onBytes: (received: number) => void, signal?: AbortSignal): Promise<Kept> {
  const folder = await mkdtemp(path.join(dest, '.download-'));
  try {
    const zip = path.join(folder, 'part.zip');
    await downloadChecked(partUrl(name, version), zip, entry, onBytes, signal);
    const bundle = await unpack(name, zip, folder);
    const target = bundleIn(dest, name);
    await rm(target, { recursive: true, force: true });
    await rename(bundle, target);
    return { ...entry, version, installed: await installedSize(target) };
  }
  finally { await rm(folder, { recursive: true, force: true }); }
}

const fetching = new Map<PartName, Promise<void>>();
/** Downloads the missing bundles once, even when more than one window is waiting. */
export function fetchPart(name: PartName): Promise<void> {
  const running = fetching.get(name);
  if (running) return running;
  const work = installPart(name).finally(() => fetching.delete(name));
  fetching.set(name, work);
  return work;
}

async function installPart(name: PartName): Promise<void> {
  const version = app.getVersion();
  publish({ name, state: 'downloading', received: 0, total: 0 });
  try {
    await mkdir(store(), { recursive: true });
    const kept = records();
    const own = packagedList();
    const needed = PARTS[name].filter(bundle => missing(bundle, kept));
    const fallback = !signedRelease() && needed.some(bundle => !own?.[bundle]) ? await manifestOf(version) : undefined;
    const downloads = needed.map(bundle => ({ bundle, entry: releasedPart(own?.[bundle] ? { parts: own } : fallback, bundle) }));
    const total = downloads.reduce((sum, { entry }) => sum + entry.size, 0);
    let done = 0;
    let shown = -1;
    for (const { bundle, entry } of downloads) {
      const record = await downloadBundle(bundle, version, entry, store(), bytes => {
        const received = done + bytes;
        // Whole percents only, so a large download sends at most a hundred updates.
        const percent = Math.floor(received / total * 100);
        if (percent !== shown) publish({ name, state: received === total ? 'checking' : 'downloading', received, total });
        shown = percent;
      });
      // A retry after the second download failed can keep the first.
      keep({ ...records(), [bundle]: record });
      done += entry.size;
    }
    publish({ name, state: 'ready', received: total, total });
  }
  catch (failure) {
    const said = errorMessage(failure);
    // A connection that broke says only Chromium's name for it.
    const error = said.startsWith('net::') || failure instanceof DOMException ? 'The download stopped. Check your connection, then try again.' : said;
    publish({ name, state: 'failed', received: 0, total: 0, error });
    throw failure instanceof DamagedDownload ? failure : new Error(error);
  }
}

// The read and write must happen in the same tick, as downloads of different parts can finish together.
function keep(kept: Records): void {
  writeFileSync(path.join(store(), 'parts.json'), JSON.stringify(kept));
}

/** Frees a part's space; it downloads again the next time it's needed. Work on this Mac always runs on the engine. */
export async function removePart(name: PartName): Promise<void> {
  if (name === 'engine') throw new Error('Work on this Mac runs on the engine, so it stays.');
  if (carried(name)) throw new Error(`This copy of Shifting comes with ${BUNDLES[name].label}.`);
  await rm(bundleIn(store(), name), { recursive: true, force: true });
  const kept = records();
  delete kept[name];
  keep(kept);
  progress.delete(name);
}

/** The parts for Settings: whether each is here, the space it takes and a download in progress. A full build's own aren't listed. */
export function listParts(): PartInfo[] {
  if (!app.isPackaged) return [];
  const kept = records();
  return PART_NAMES.filter(name => !PARTS[name].every(carried)).map(name => {
    const installed = PARTS[name].reduce((sum, bundle) => sum + (kept[bundle]?.installed ?? 0), 0);
    return { name, ready: !needsPart(name), installed: installed || null, progress: progress.get(name) ?? null };
  });
}

/** Once either half of the engine is here, an update must leave both ready before restarting. */
function updateBundles(manifest: unknown) {
  const kept = records();
  const own = packagedList();
  return PART_NAMES.flatMap(part => {
    if (!PARTS[part].some(name => carried(name) || kept[name])) return [];
    return PARTS[part].map(name => {
      const released = releasedPart(manifest, name);
      const fromApp = carried(name);
      const installed = fromApp ? undefined : kept[name];
      const current = fromApp ? own?.[name] : installed;
      const download = current?.sha256 !== released.sha256 || current.size !== released.size || !existsSync(path.join(partHome(name), BUNDLES[name].file));
      return { name, released, download, installed };
    });
  });
}

/** What updating to a release downloads beyond the app. */
export function changedParts(manifest: unknown): Array<{ name: BundleName; size: number }> {
  return updateBundles(manifest).filter(bundle => bundle.download).map(({ name, released }) => ({ name, size: released.size }));
}

/**
 * Before an update restarts the app: the new version of each part this Mac has, where it changed, downloaded and checked beside the
 * ones in use, and every part's record moved to the new release; a full build's unchanged parts are copied out of it. That release's
 * first start puts them in place.
 */
export async function stageParts(version: string, manifest: unknown, signal: AbortSignal, onBytes: (received: number) => void): Promise<void> {
  const next = path.join(store(), 'next');
  await rm(next, { recursive: true, force: true });
  const updates = updateBundles(manifest);
  if (!updates.length) return;
  await mkdir(next, { recursive: true });
  const staged: Records = {};
  let done = 0;
  for (const { name, released, download, installed } of updates) {
    if (download) {
      staged[name] = await downloadBundle(name, version, released, next, received => onBytes(done + received), signal);
      done += released.size;
    }
    else if (installed) staged[name] = { ...installed, version };
    else {
      await run('/usr/bin/ditto', [bundleIn(process.resourcesPath, name), bundleIn(next, name)]);
      staged[name] = { ...released, version, installed: await installedSize(bundleIn(next, name)) };
    }
  }
  await writeFile(path.join(next, 'parts.json'), JSON.stringify({ version, parts: staged }));
}

/**
 * At start, before anything runs a part: once this app is the release an update staged parts for, they're put in place.
 * Parts staged for an earlier release are dropped; a later release's wait for its update to install.
 */
export function settleParts(): void {
  if (!app.isPackaged || !existsSync(store())) return;
  // What a download that stopped with the app left.
  for (const left of readdirSync(store()).filter(entry => entry.startsWith('.download-'))) rmSync(path.join(store(), left), { recursive: true, force: true });
  const next = path.join(store(), 'next');
  if (!existsSync(next)) return;
  let staged: { version?: unknown; parts?: Records } = {};
  try { staged = JSON.parse(readFileSync(path.join(next, 'parts.json'), 'utf8')) as typeof staged; }
  catch { /* an update stopped while staging */ }
  const version = app.getVersion();
  if (isLater(staged.version, version)) return;
  if (staged.version === version) {
    const kept = records();
    for (const name of Object.values(PARTS).flat()) {
      const record = staged.parts?.[name];
      // A release that carries the part runs its own, and none runs another one than it names.
      if (record === undefined || carried(name) || !matchesRelease(name, record)) continue;
      if (existsSync(bundleIn(next, name))) {
        rmSync(bundleIn(store(), name), { recursive: true, force: true });
        renameSync(bundleIn(next, name), bundleIn(store(), name));
      }
      kept[name] = record;
    }
    keep(kept);
  }
  rmSync(next, { recursive: true, force: true });
}
