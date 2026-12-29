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
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { readFile, readdir } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { createGunzip } from 'node:zlib';

type Digest = { size: number; sha256: string };
type CopyRange = { file: string; offset: number; length: number; start: number };
type AppDelta = Digest & { electron: string; zip: Digest; copies: CopyRange[] };

const valid = (file: Digest) => Number.isSafeInteger(file?.size) && file.size > 0 && typeof file.sha256 === 'string' && /^[a-f0-9]{64}$/.test(file.sha256);

/** An optional, smaller transfer for this Electron build. The full ZIP always works independently. */
export function appDelta(entry: unknown, electron = process.versions.electron): AppDelta | undefined {
  const { delta, size } = entry as { delta?: AppDelta; size: number };
  if (!electron || !delta || delta.electron !== electron || !valid(delta) || delta.size >= size || !valid(delta.zip)
    || delta.zip.size > 1024 ** 3 || !Array.isArray(delta.copies) || !delta.copies.length || delta.copies.length > 1024) return;
  const assets = new Set<string>();
  let end = 0;
  for (const range of delta.copies) {
    if (!range || typeof range.file !== 'string' || !Number.isSafeInteger(range.start) || range.start < end
      || !Number.isSafeInteger(range.offset) || range.offset < 0 || !Number.isSafeInteger(range.length) || range.length <= 0
      || range.start + range.length > delta.zip.size || range.offset + range.length > delta.zip.size) return;
    if (range.file.startsWith('assets/')) {
      if (range.offset !== 0 || assets.has(range.file)) return;
      assets.add(range.file);
    }
    end = range.start + range.length;
  }
  return delta;
}

/** Only files found inside the local app can supply bytes. Never use a path from a release as a filesystem path. */
export async function deltaSources(contents: string, app: string): Promise<Map<string, string>> {
  const files = new Map<string, string>();
  const framework = join(contents, 'Frameworks', 'Electron Framework.framework', 'Versions', 'A');
  for (const item of await readdir(framework, { recursive: true, withFileTypes: true })) {
    if (!item.isFile()) continue;
    const file = join(item.parentPath, item.name);
    files.set(relative(framework, file), file);
  }
  // Electron exposes these Vite assets as files inside app.asar.
  const assets = join(app, '.vite', 'renderer', 'main_window', 'assets');
  for (const item of await readdir(assets, { withFileTypes: true })) {
    if (item.isFile() && /\.(webm|png)$/.test(item.name)) files.set('assets/' + item.name, join(assets, item.name));
  }
  return files;
}

/** Interleave the downloaded literals with local ranges. Only the verified result can go to Squirrel. */
export async function restoreZip(delta: AppDelta, patch: string, zip: string, files: Map<string, string>, signal: AbortSignal): Promise<void> {
  const hash = createHash('sha256');
  let written = 0;
  function checked(bytes: Buffer) {
    written += bytes.length;
    if (written > delta.zip.size) throw new Error('Oversized update');
    hash.update(bytes);
    return bytes;
  }
  async function* restore(literals: AsyncIterable<Buffer>) {
    let index = 0;
    for await (const chunk of literals) {
      let at = 0;
      while (index < delta.copies.length && delta.copies[index].start <= written + chunk.length - at) {
        const { start, file, offset, length } = delta.copies[index++];
        const next = at + start - written;
        yield checked(chunk.subarray(at, next));
        at = next;
        const source = files.get(file);
        if (!source) throw new Error('Missing update source');
        if (file.startsWith('assets/')) {
          // ASAR's virtual files have no native file descriptor for ranged reads.
          yield checked(await readFile(source, { signal }));
        } else {
          for await (const bytes of createReadStream(source, { start: offset, end: offset + length - 1, signal })) yield checked(bytes);
        }
        if (written !== start + length) throw new Error('Incomplete update source');
      }
      yield checked(chunk.subarray(at));
    }
    if (index !== delta.copies.length || written !== delta.zip.size || hash.digest('hex') !== delta.zip.sha256) throw new Error('Incorrect update ZIP');
  }
  await pipeline(createReadStream(patch), createGunzip(), restore, createWriteStream(zip), { signal });
}
