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
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import { appDelta, deltaSources, restoreZip } from '../frontend/src/updates/delta.ts';
import { contentKey } from './part-bundles.mjs';

const BLOCK = 64 * 1024;
const digest = bytes => ({ size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') });

/**
 * A stored ZIP exposes the signed files verbatim. Compare them to the Electron distribution before signing.
 * Differences such as fuses and code signatures always travel with the update, even on the same Electron version.
 */
export async function makeDelta(zip, electron, originals, packaged) {
  const copies = [];
  for (const [file, path] of originals) {
    const target = packaged.get(file);
    if (!target) continue;
    const bytes = await readFile(target);
    if (bytes.length < BLOCK) continue;
    // A matching byte sequence anywhere in the ZIP is sufficient, including an asset packed inside app.asar.
    const start = zip.indexOf(bytes);
    if (start < 0) continue;
    const source = target === path ? bytes : await readFile(path);
    for (let offset = 0; offset < bytes.length; offset += BLOCK) {
      const block = bytes.subarray(offset, offset + BLOCK);
      if (!block.equals(source.subarray(offset, offset + BLOCK))) continue;
      const last = copies.at(-1);
      if (last?.file === file && last.offset + last.length === offset) last.length += block.length;
      else copies.push({ file, start: start + offset, offset, length: block.length });
    }
  }

  const literals = [];
  let end = 0;
  const ranges = [];
  for (const range of copies.sort((a, b) => a.start - b.start)) {
    if (range.start < end) continue;
    literals.push(zip.subarray(end, range.start));
    ranges.push(range);
    end = range.start + range.length;
  }
  literals.push(zip.subarray(end));
  const patch = gzipSync(Buffer.concat(literals));
  return { patch, delta: { ...digest(patch), electron, zip: digest(zip), copies: ranges } };
}

/** Build and test the second transfer from the same app the release verified. The stored ZIP is never uploaded. */
export async function releaseDelta(zip, manifest, arch, signed) {
  const folder = await mkdtemp(join(tmpdir(), 'shifting-delta-'));
  try {
    const output = join(folder, 'stored.zip');
    const dir = resolve('frontend/out/Shifting-darwin-' + arch);
    execFileSync('/usr/bin/zip', ['-0qry', output, 'Shifting.app'], { cwd: dir });
    const dist = resolve('frontend/node_modules/electron/dist');
    const electron = (await readFile(join(dist, 'version'), 'utf8')).trim();
    const originals = await deltaSources(join(dist, 'Electron.app/Contents'), resolve('frontend'));
    const packaged = await deltaSources(join(dir, 'Shifting.app/Contents'), resolve('frontend'));
    const { patch, delta } = await makeDelta(await readFile(output), electron, originals, packaged);
    if (!appDelta({ ...manifest, delta }, electron)) throw new Error('Invalid or oversized Mac update delta');
    const file = zip + '.delta';
    await writeFile(file, patch);
    const restored = join(folder, 'restored.zip');
    await restoreZip(delta, file, restored, originals, new AbortController().signal);
    execFileSync('/usr/bin/ditto', ['-x', '-k', restored, folder]);
    const app = join(folder, 'Shifting.app');
    if (contentKey(join(dir, 'Shifting.app')) !== contentKey(app)) throw new Error('The differential ZIP changed the packaged app');
    if (signed) {
      execFileSync('/usr/bin/codesign', ['--verify', '--deep', '--strict', app]);
      execFileSync('/usr/bin/xcrun', ['stapler', 'validate', app]);
    }
    console.log('Mac update for Electron ' + electron + ': ' + delta.size + ' bytes, full ZIP ' + manifest.size + ' bytes');
    return delta;
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}
