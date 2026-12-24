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
import { app } from 'electron';
import { type ChildProcess, execFile, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { mkdtemp, rename, rm, statfs } from 'node:fs/promises';
import { constants, setPriority, tmpdir } from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { promisify } from 'node:util';

// Java can keep the classes one start loaded, with what it learned about running them, and begin the next start from there. That takes
// about half the time off the backend's start. A cache fits only the Java, JAR and options it was made with, so each Mac makes its own
// after an update, once the app is open: the JAR unpacked, as Java can't keep classes of a JAR inside a JAR, and a start of its own.

/** The backend's Java, its JAR, and the options it runs with. */
export type Engine = { java: string; jar: string; options: string[] };

const CACHE = 'classes.aot';
/** Left where a cache couldn't be made or a start from it failed, so it isn't tried again on every start; the next update tries anew. */
const FAILED = 'failed';
/** The unpacked JAR and the cache take about 230 MB; a disk with little more left keeps them for its own use. */
const ROOM = 2 * 1024 ** 3;
/** The start that makes a cache lets all other work go first, so on a busy Mac it takes minutes. */
const GIVE_UP_AFTER = 20 * 60_000;
const store = () => path.join(app.getPath('userData'), 'Start cache');

/** One folder for each engine and its options. Java checks both files too, by the same size and time. */
function folderFor({ java, jar, options }: Engine): string {
  const stamp = (file: string) => { const { size, mtimeMs } = statSync(file); return [size, mtimeMs]; };
  const key = JSON.stringify([stamp(jar), stamp(path.join(path.dirname(java), '..', 'lib', 'modules')), options]);
  return path.join(store(), createHash('sha256').update(key).digest('hex').slice(0, 16));
}

/** How to run the engine's JAR: from its cache once there is one. Java starts without a cache it can't read. */
export function launchArguments(engine: Engine): { args: string[]; cached: boolean } {
  try {
    const folder = folderFor(engine);
    const cache = path.join(folder, CACHE);
    if (!dropped && existsSync(cache)) return { args: [...engine.options, `-XX:AOTCache=${cache}`, '-jar', path.join(folder, path.basename(engine.jar))], cached: true };
  }
  catch (error) { console.warn('Unable to look for the start cache', error); }
  return { args: [...engine.options, '-jar', engine.jar], cached: false };
}

let making: ChildProcess | null = null;
let stopped = false;
let dropped = false;

/** Makes the engine's cache unless it's there, and frees the space of one another engine left. Stopping it, or a full disk, only leaves the next start as it was. */
export async function makeStartCache(engine: Engine): Promise<void> {
  const folder = folderFor(engine);
  if (stopped || making !== null || existsSync(path.join(folder, CACHE)) || existsSync(path.join(folder, FAILED))) return;
  await rm(store(), { recursive: true, force: true });
  const disk = await statfs(app.getPath('userData'));
  if (disk.bavail * disk.bsize < ROOM) return;
  // This start must never see the person's data: its home and data folder are its own, and it runs no agent, schedule or shell PATH.
  const home = await mkdtemp(path.join(tmpdir(), 'shifting-start-cache-'));
  try {
    await promisify(execFile)(engine.java, ['-Djarmode=tools', '-jar', engine.jar, 'extract', '--destination', folder]);
    if (stopped || !await recordStart(engine, folder, home)) return;
    // Under its name only once it's whole.
    await rename(path.join(folder, `new-${CACHE}`), path.join(folder, CACHE));
  }
  catch (error) {
    dropStartCache(engine);
    throw error;
  }
  finally { await rm(home, { recursive: true, force: true }); }
}

/** One start and stop of the unpacked JAR, at the lowest priority; Java writes the cache as it ends. False when it was cut off, which may leave half of one. */
function recordStart(engine: Engine, folder: string, home: string): Promise<boolean> {
  return new Promise((resolve, reject) => {
    // Its own group, as Java writes the cache in a second process.
    const child = making = spawn(engine.java, [...engine.options, `-Dshifting.launcher-pid=${process.pid}`, `-Duser.home=${home}`,
      `-XX:AOTCacheOutput=${path.join(folder, `new-${CACHE}`)}`, '-jar', path.join(folder, path.basename(engine.jar)), '--server.port=0', '--shifting.scheduling.enabled=false',
      '--shifting.agent.codex-enabled=false', '--shifting.agent.claude-enabled=false', '--shifting.agent.antigravity-enabled=false'],
    { detached: true, stdio: ['ignore', 'pipe', 'ignore'], env: { HOME: home, SHIFTING_DATA_DIR: path.join(home, 'data'), PATH: '/usr/bin:/bin', TMPDIR: home } });
    if (child.pid !== undefined) setPriority(child.pid, constants.priority.PRIORITY_LOW);
    const timer = setTimeout(stopMaking, GIVE_UP_AFTER);
    // The port is the last thing a start says.
    if (child.stdout) createInterface({ input: child.stdout }).on('line', line => { if (line.startsWith('SHIFTING_BACKEND_PORT=')) child.kill('SIGTERM'); });
    const ended = () => {
      clearTimeout(timer);
      making = null;
    };
    child.on('error', error => { ended(); reject(error); });
    // Told to end, Java writes the cache and then exits by itself.
    child.on('exit', (_code, signal) => { ended(); resolve(signal === null); });
  });
}

function stopMaking(): void {
  if (making?.pid === undefined) return;
  try { process.kill(-making.pid, 'SIGKILL'); }
  catch { /* it ended by itself */ }
}

/** The app is closing, so nothing more is made for it. */
export function stopStartCache(): void {
  stopped = true;
  stopMaking();
}

/** Leaves this engine to start without a cache. */
export function dropStartCache(engine: Engine): void {
  dropped = true;
  try {
    const folder = folderFor(engine);
    rmSync(folder, { recursive: true, force: true });
    mkdirSync(folder, { recursive: true });
    writeFileSync(path.join(folder, FAILED), '');
  }
  catch (error) { console.warn('Unable to remove the start cache', error); }
}
