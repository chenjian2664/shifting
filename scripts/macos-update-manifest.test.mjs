import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { appDelta, restoreZip } from '../frontend/src/updates/delta.ts';
import { makeDelta } from './macos-delta.mjs';
import { makeUpdateManifest, releasedParts } from './macos-update-manifest.mjs';

test('a delta restores the exact archive across changes to Electron signatures and fuses', async t => {
  const folder = await mkdtemp(join(tmpdir(), 'shifting-delta-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const block = 64 * 1024;
  const original = Buffer.alloc(6 * block, 42);
  const target = Buffer.from(original);
  target[0] = 1;
  target[3 * block] = 2;
  target[target.length - 1] = 3;
  const media = Buffer.alloc(2 * block, 100);
  const zip = Buffer.concat([Buffer.from('header'), target, media, Buffer.from('directory')]);
  const source = join(folder, 'original');
  const signed = join(folder, 'signed');
  const asset = join(folder, 'media');
  const patchFile = join(folder, 'patch');
  const result = join(folder, 'result');
  await writeFile(source, original);
  await writeFile(signed, target);
  await writeFile(asset, media);
  const files = new Map([['assets/media.webm', asset], ['framework', source]]);
  const { patch, delta } = await makeDelta(zip, '44.0.0', files, new Map([...files, ['framework', signed]]));
  assert.equal(appDelta({ size: zip.length, delta }, '44.0.0'), delta);
  assert.deepEqual(delta.copies.map(copy => [copy.file, copy.offset, copy.length]), [
    ['framework', block, 2 * block], ['framework', 4 * block, block], ['assets/media.webm', 0, media.length],
  ]);
  // ASAR only supports reading the whole asset. Reject requests for fragments or repeated reads.
  const assetCopy = delta.copies.at(-1);
  for (const copies of [[{ ...assetCopy, offset: 1 }], [{ ...assetCopy, start: 0 }, assetCopy]]) {
    assert.equal(appDelta({ size: zip.length, delta: { ...delta, copies } }, '44.0.0'), undefined);
  }
  await writeFile(patchFile, patch);
  original[0] = 4;
  original[original.length - 1] = 5;
  await writeFile(source, original);
  const restore = () => restoreZip(delta, patchFile, result, files, new AbortController().signal);
  await restore();
  assert.deepEqual(await readFile(result), zip);
  original[block] = 6;
  await writeFile(source, original);
  await assert.rejects(restore(), /Incorrect update ZIP/);
});

test('pins a release ZIP by tag and architecture, with its exact size and digest', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'shifting-update-'));
  try {
    for (const arch of ['arm64', 'x64']) {
      const zip = join(folder, `Shifting-darwin-${arch}-0.6.0.zip`);
      const bytes = Buffer.from('fixture ZIP bytes'); await writeFile(zip, bytes);
      const manifest = await makeUpdateManifest(zip, '0.6.0', 'v0.6.0');
      assert.equal(manifest.url, `https://github.com/shifting-labs/shifting/releases/download/v0.6.0/Shifting-darwin-${arch}-0.6.0.zip`);
      assert.equal(manifest.name, manifest.version);
      assert.equal(manifest.size, bytes.length);
      assert.equal(manifest.sha256, createHash('sha256').update(bytes).digest('hex'));
      await assert.rejects(makeUpdateManifest(zip, '0.6.0', 'v0.7.0'), /tag must match/);
      await assert.rejects(makeUpdateManifest(zip, '0.7.0', 'v0.7.0'), /ZIP must match/);
    }
    await assert.rejects(makeUpdateManifest(join(folder, 'unknown.zip'), '0.6.0', 'v0.6.0'), /ZIP must match/);
  } finally { await rm(folder, { recursive: true, force: true }); }
});

test('names each part the release publishes beside the app, checked against the list its build wrote', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'shifting-update-parts-'));
  try {
    const listed = {};
    for (const name of ['engine', 'backend', 'editor', 'codex']) {
      const bytes = Buffer.from(`${name} zip`);
      await writeFile(join(folder, `Shifting-${name}-darwin-arm64-0.6.0.zip`), bytes);
      listed[name] = { sha256: createHash('sha256').update(bytes).digest('hex'), size: bytes.length, source: name[0].repeat(64) };
    }
    assert.deepEqual(await releasedParts(listed, folder, '0.6.0', 'arm64'), listed);
    await assert.rejects(releasedParts(listed, folder, '0.6.0', 'x64'), /ENOENT/);
    await assert.rejects(releasedParts({ ...listed, codex: undefined }, folder, '0.6.0', 'arm64'), /doesn't name the codex/);
    await assert.rejects(releasedParts({ ...listed, backend: undefined }, folder, '0.6.0', 'arm64'), /doesn't name the backend/);
    await writeFile(join(folder, 'Shifting-editor-darwin-arm64-0.6.0.zip'), 'another editor');
    await assert.rejects(releasedParts(listed, folder, '0.6.0', 'arm64'), /editor's zip doesn't match parts\.json/);
  } finally { await rm(folder, { recursive: true, force: true }); }
});
