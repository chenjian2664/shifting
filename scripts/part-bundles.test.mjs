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
import assert from 'node:assert/strict';
import { execFile, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cp, mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';

const sha256 = async file => createHash('sha256').update(await readFile(file)).digest('hex');

/** A checkout with what a package builds before the parts: the JAR, the Java runtime, the editor and Codex. */
async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'shifting-part-bundles-test-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, 'scripts'));
  await cp(new URL('./part-bundles.mjs', import.meta.url), join(root, 'scripts', 'part-bundles.mjs'));
  const files = {
    'frontend/package.json': '{"version":"0.6.0"}', 'backend/app/target/shifting-backend.jar': 'jar 1',
    'frontend/vendor/jre/bin/java': 'java', 'frontend/vendor/jre/legal/java.base/LICENSE': 'license',
    'frontend/vendor/ide/runtimeManifest.json': '{}', 'frontend/vendor/codex/bin/codex': 'codex',
  };
  for (const [file, text] of Object.entries(files)) {
    await mkdir(join(root, file, '..'), { recursive: true });
    await writeFile(join(root, file), text);
  }
  return root;
}

function build(root, env = {}, ...args) {
  const result = spawnSync(process.execPath, ['scripts/part-bundles.mjs', 'darwin-arm64', ...args], { cwd: root, encoding: 'utf8', env: { ...process.env, ...env } });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout;
}

/** As build, without blocking: the test serves the latest release from this process meanwhile. */
function buildServed(root, port, env = {}) {
  return promisify(execFile)(process.execPath, ['scripts/part-bundles.mjs', 'darwin-arm64', '--reuse'], { cwd: root, encoding: 'utf8',
    env: { ...process.env, ...env, SHIFTING_RELEASES_URL: `http://127.0.0.1:${port}` } });
}

const listed = async root => JSON.parse(await readFile(join(root, 'frontend', 'vendor', 'parts', 'parts.json'), 'utf8'));

test('builds each part as a bundle with the layout the app reads, zipped and listed by size, SHA-256 and contents', async t => {
  const root = await fixture(t);
  build(root);
  const parts = join(root, 'frontend', 'vendor', 'parts');
  assert.deepEqual(await readdir(join(parts, 'Engine.bundle', 'Contents', 'Resources')), ['jre']);
  assert.deepEqual(await readdir(join(parts, 'Backend.bundle', 'Contents', 'Resources')), ['shifting-backend.jar']);
  for (const file of ['Engine.bundle/Contents/Resources/jre/bin/java', 'Engine.bundle/Contents/Resources/jre/legal/java.base/LICENSE',
    'Editor.bundle/Contents/Resources/ide/runtimeManifest.json', 'Codex.bundle/Contents/Resources/codex/bin/codex']) {
    await stat(join(parts, file));
  }
  assert.match(await readFile(join(parts, 'Engine.bundle', 'Contents', 'Info.plist'), 'utf8'), /io\.github\.shifting-labs\.shifting\.engine/);
  const first = await listed(root);
  for (const name of ['engine', 'backend', 'editor', 'codex']) {
    const zip = join(root, 'frontend', 'out', 'parts', `Shifting-${name}-darwin-arm64-0.6.0.zip`);
    assert.deepEqual(first[name], { sha256: await sha256(zip), size: (await stat(zip)).size, source: first[name].source });
    const bundle = join(parts, name[0].toUpperCase() + name.slice(1) + '.bundle');
    const plist = await readFile(join(bundle, 'Contents', 'Info.plist'), 'utf8');
    assert.ok(plist.includes(`<key>ShiftingSource</key>\n  <string>${first[name].source}</string>`));
  }
  // The Java runtime and backend can change independently.
  await writeFile(join(root, 'backend', 'app', 'target', 'shifting-backend.jar'), 'jar 2');
  build(root);
  const second = await listed(root);
  assert.notEqual(second.backend.source, first.backend.source);
  for (const name of ['engine', 'editor', 'codex']) assert.equal(second[name].source, first[name].source);
  await writeFile(join(root, 'frontend', 'vendor', 'jre', 'bin', 'java'), 'new java');
  build(root);
  const third = await listed(root);
  assert.notEqual(third.engine.source, second.engine.source);
  assert.equal(third.backend.source, second.backend.source);
});

test('keeps the latest release’s zip of a part whose contents are unchanged, checked against its manifest', async t => {
  const root = await fixture(t);
  build(root);
  const before = await listed(root);
  const kept = await readFile(join(root, 'frontend', 'out', 'parts', 'Shifting-codex-darwin-arm64-0.6.0.zip'));
  const java = await readFile(join(root, 'frontend', 'out', 'parts', 'Shifting-engine-darwin-arm64-0.6.0.zip'));
  const latest = { version: '0.5.9', parts: { codex: before.codex, engine: before.engine, backend: before.backend } };
  const served = new Map([['/latest/download/update-darwin-arm64.json', Buffer.from(JSON.stringify(latest))],
    ['/download/v0.5.9/Shifting-engine-darwin-arm64-0.5.9.zip', java],
    ['/download/v0.5.9/Shifting-codex-darwin-arm64-0.5.9.zip', kept]]);
  const requests = [];
  const server = createServer((request, response) => {
    requests.push(request.url);
    const body = served.get(request.url);
    response.writeHead(body ? 200 : 404).end(body);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  await writeFile(join(root, 'backend', 'app', 'target', 'shifting-backend.jar'), 'jar 2');
  const { stdout } = await buildServed(root, server.address().port);
  assert.match(stdout, /codex is unchanged since 0\.5\.9/);
  const after = await listed(root);
  assert.deepEqual(after.engine, before.engine);
  assert.notEqual(after.backend.sha256, before.backend.sha256);
  assert.deepEqual(after.codex, before.codex);
  assert.deepEqual(requests, ['/latest/download/update-darwin-arm64.json', '/download/v0.5.9/Shifting-engine-darwin-arm64-0.5.9.zip',
    '/download/v0.5.9/Shifting-codex-darwin-arm64-0.5.9.zip']);
  // A published zip that doesn't match its manifest stops the build.
  served.set('/download/v0.5.9/Shifting-codex-darwin-arm64-0.5.9.zip', Buffer.from('not the zip'));
  await assert.rejects(buildServed(root, server.address().port), /doesn't match its manifest/);
  // A part archive must leave its siblings alone, even if the download matches its published digest.
  const combined = join(root, 'combined.zip');
  const result = spawnSync('ditto', ['-c', '-k', join(root, 'frontend', 'vendor', 'parts'), combined]);
  assert.equal(result.status, 0);
  latest.parts.codex = { ...before.codex, size: (await stat(combined)).size, sha256: await sha256(combined) };
  served.set('/latest/download/update-darwin-arm64.json', Buffer.from(JSON.stringify(latest)));
  served.set('/download/v0.5.9/Shifting-codex-darwin-arm64-0.5.9.zip', await readFile(combined));
  await assert.rejects(buildServed(root, server.address().port), /Expected only Codex\.bundle/);
});

test('a signed build rejects an unsigned part even when its archive matches the published manifest', async t => {
  const root = await fixture(t);
  build(root);
  const { engine } = await listed(root);
  const zip = await readFile(join(root, 'frontend', 'out', 'parts', 'Shifting-engine-darwin-arm64-0.6.0.zip'));
  const server = createServer((request, response) => {
    response.end(request.url.endsWith('.json') ? JSON.stringify({ version: '0.5.9', parts: { engine } }) : zip);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  await assert.rejects(buildServed(root, server.address().port, { SHIFTING_SIGN_RELEASE: '1', APPLE_TEAM_ID: 'ABCDE12345' }), error => {
    assert.match(error.stderr, /code object is not signed/);
    assert.ok(error.stderr.includes('certificate leaf[subject.OU] = "ABCDE12345"'));
    assert.ok(error.stderr.includes('identifier "io.github.shifting-labs.shifting.engine"'));
    assert.ok(error.stderr.includes(`info[ShiftingSource] = "${engine.source}"`));
    return true;
  });
});
