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
import { execFileSync } from 'node:child_process';
import { chmod, copyFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

test('only unsigned CI reuses a working Mac link helper on an exact cache hit', { skip: process.platform !== 'darwin' }, async t => {
  const root = await mkdtemp(join(tmpdir(), 'shifting-client-link-test-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const script = join(root, 'scripts', 'client-link.mjs');
  const binary = join(root, 'frontend', 'vendor', 'client-link', 'shifting-client-link');
  await mkdir(join(root, 'scripts'));
  await copyFile(new URL('./client-link.mjs', import.meta.url), script);
  // Supply a small native executable for lipo, without fetching Swift packages.
  execFileSync('xcrun', ['clang', '-x', 'c', '-', '-o', join(root, 'shifting-client-link')], { input: 'int main(void) { return 0; }' });
  await writeFile(join(root, 'swift'), `#!/bin/sh
case "$*" in
  *--show-bin-path) pwd ;;
  *) echo compiled ;;
esac
`, { mode: 0o755 });
  const run = (env = {}, arch = process.arch) => execFileSync(process.execPath, [script, `darwin-${arch}`], {
    cwd: root, encoding: 'utf8',
    env: { PATH: root, GITHUB_ACTIONS: 'true', SHIFTING_CI_CLIENT_LINK_CACHE_HIT: 'true', ...env },
  });
  assert.match(run(), /compiled/);
  assert.match(run(), /reusing cached/);
  assert.match(run({ SHIFTING_CI_CLIENT_LINK_CACHE_HIT: 'false' }), /compiled/);
  assert.match(run({ GITHUB_ACTIONS: 'false' }), /compiled/);
  assert.match(run({ SHIFTING_SIGN_RELEASE: '1' }), /compiled/);
  assert.match(run({}, process.arch === 'arm64' ? 'x64' : 'arm64'), /compiled/);
  await chmod(binary, 0o644);
  assert.match(run(), /compiled/);
  await writeFile(binary, 'incomplete');
  assert.match(run(), /compiled/);
});
