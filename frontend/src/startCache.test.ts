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
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Engine } from './startCache';

let folder = '';
vi.mock('electron', () => ({ app: { getPath: () => path.join(folder, 'Application Support') } }));

/** A stand-in for Java: it unpacks a JAR, or starts, says its port and writes the cache once it's told to end. */
const JAVA = `#!/bin/sh
echo "$@" >> "$0.log"
case "$*" in *jarmode*) for last; do :; done; mkdir -p "$last/lib"; echo unpacked > "$last/backend.jar"; exit 0;; esac
echo "home=$HOME data=$SHIFTING_DATA_DIR path=$PATH secret=$SHIFTING_TEST_SECRET" >> "$0.log"
for option; do case "$option" in -XX:AOTCacheOutput=*) out="\${option#*=}";; esac; done
trap 'BEFORE_CACHE; echo classes > "$out"; exit 143' TERM
echo SHIFTING_BACKEND_PORT=41234
while :; do sleep 0.05; done
`;

let engine: Engine;
let cache: typeof import('./startCache');
const store = () => path.join(folder, 'Application Support', 'Start cache');
const log = () => readFileSync(`${engine.java}.log`, 'utf8');
function java(beforeCache = ':'): void {
  writeFileSync(engine.java, JAVA.replace('BEFORE_CACHE', beforeCache));
  chmodSync(engine.java, 0o755);
}

beforeEach(async () => {
  folder = mkdtempSync(path.join(tmpdir(), 'shifting-start-cache-test-'));
  mkdirSync(path.join(folder, 'Application Support'));
  mkdirSync(path.join(folder, 'jre', 'bin'), { recursive: true });
  mkdirSync(path.join(folder, 'jre', 'lib'));
  writeFileSync(path.join(folder, 'jre', 'lib', 'modules'), 'modules');
  engine = { java: path.join(folder, 'jre', 'bin', 'java'), jar: path.join(folder, 'backend.jar'), options: ['-Xmx2000m'] };
  writeFileSync(engine.jar, 'jar');
  java();
  vi.resetModules();
  cache = await import('./startCache');
});
afterEach(() => {
  cache.stopStartCache();
  vi.unstubAllEnvs();
  rmSync(folder, { recursive: true, force: true });
});

it('runs the engine as it is until its cache is made, then the unpacked JAR from it', async () => {
  expect(cache.launchArguments(engine)).toEqual({ args: ['-Xmx2000m', '-jar', engine.jar], cached: false });
  await cache.makeStartCache(engine);
  const { args, cached } = cache.launchArguments(engine);
  expect(cached).toBe(true);
  const [made] = readdirSync(store());
  expect(args).toEqual(['-Xmx2000m', `-XX:AOTCache=${path.join(store(), made, 'classes.aot')}`, '-jar', path.join(store(), made, 'backend.jar')]);
  expect(readdirSync(path.join(store(), made)).sort()).toEqual(['backend.jar', 'classes.aot', 'lib']);
  // Made once.
  const before = log();
  await cache.makeStartCache(engine);
  expect(log()).toBe(before);
});

it('makes it in a start that sees nothing of the person’s: a home, data folder and environment of its own', async () => {
  vi.stubEnv('SHIFTING_TEST_SECRET', 'private');
  await cache.makeStartCache(engine);
  const [, start, environment] = log().split('\n');
  const home = /-Duser\.home=(\S+)/.exec(start)?.[1] ?? '';
  expect(home).toMatch(/shifting-start-cache-/);
  expect(environment).toBe(`home=${home} data=${home}/data path=/usr/bin:/bin secret=`);
  expect(start).toContain('--server.port=0 --shifting.scheduling.enabled=false --shifting.agent.codex-enabled=false --shifting.agent.claude-enabled=false --shifting.agent.antigravity-enabled=false');
  expect(existsSync(home)).toBe(false);
});

it.each([
  ['another JAR', () => writeFileSync(engine.jar, 'a newer jar')],
  ['another Java', () => utimesSync(path.join(folder, 'jre', 'lib', 'modules'), 1, 1)],
  ['other options', () => { engine = { ...engine, options: ['-Xmx3000m'] }; }],
])('makes a new one for %s, in place of the old', async (_what, change) => {
  await cache.makeStartCache(engine);
  const old = readdirSync(store());
  change();
  expect(cache.launchArguments(engine).cached).toBe(false);
  await cache.makeStartCache(engine);
  expect(cache.launchArguments(engine).cached).toBe(true);
  expect(readdirSync(store())).toHaveLength(1);
  expect(readdirSync(store())).not.toEqual(old);
});

it('keeps no half of a cache when the app closes, and makes it the next time', async () => {
  java('touch "$out.begun"; echo half > "$out"; sleep 30');
  const making = cache.makeStartCache(engine);
  await vi.waitFor(() => expect(readdirSync(store(), { recursive: true }).map(String).some(file => file.endsWith('.begun'))).toBe(true), { timeout: 10_000 });
  cache.stopStartCache();
  await making;
  expect(cache.launchArguments(engine).cached).toBe(false);
  java();
  vi.resetModules();
  cache = await import('./startCache');
  await cache.makeStartCache(engine);
  expect(cache.launchArguments(engine).cached).toBe(true);
});

it('doesn’t try again on every start where one can’t be made', async () => {
  java('exit 1');
  await expect(cache.makeStartCache(engine)).rejects.toThrow('ENOENT');
  const before = log();
  await cache.makeStartCache(engine);
  expect(log()).toBe(before);
  expect(cache.launchArguments(engine).cached).toBe(false);
});

it('starts without the cache once a start from it failed, and makes none again for this engine', async () => {
  await cache.makeStartCache(engine);
  cache.dropStartCache(engine);
  expect(cache.launchArguments(engine)).toEqual({ args: ['-Xmx2000m', '-jar', engine.jar], cached: false });
  vi.resetModules();
  cache = await import('./startCache');
  const before = log();
  await cache.makeStartCache(engine);
  expect(log()).toBe(before);
});
