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
import { app, dialog } from 'electron';
import { ChildProcess, execFile, spawn } from 'node:child_process';
import { appendFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { sessionToken } from './backendSession';
import { clientBackend, firstStart, isClient } from './clientMode';
import { errorMessage } from './errorMessage';
import { needsPart, partHome } from './parts';
import { dropStartCache, launchArguments, makeStartCache, stopStartCache, type Engine } from './startCache';

declare const __SHIFTING_JIRA_AUTH_URL__: string;

const PORT_MESSAGE = 'SHIFTING_BACKEND_PORT=';
/** Left to the app's own first reads and syncs before the next start's cache is made. */
const CACHE_AFTER = 2 * 60_000;
/** Where the backend logs, as its application.properties names it. */
export const BACKEND_LOG = path.join(homedir(), 'Library', 'Logs', 'Shifting', 'backend.log');

let child: ChildProcess | null = null;
let failure: string | null = null;
let readinessFailure: string | null = null;
let reported = false;
// Until it first answers, the window's opening screen says why it can't.
let answered = false;
let cacheTimer: ReturnType<typeof setTimeout> | undefined;
let stderrTail = '';
let stopping = false;
// A window onto a Cloud host calls the host's backend through the Mac app's forwarder, and a client through its own once that
// listens; development calls the one dev.sh started.
let backendUrl: string | null = clientBackend ?? (isClient || firstStart || app.isPackaged ? null : portUrl(process.env.SHIFTING_BACKEND_PORT ?? '9527'));

/** A client's own forwarder, once it listens: the backend it calls from then on. */
export function setBackendUrl(url: string): void {
  backendUrl = url;
}

function portUrl(value: string): string {
  const port = Number(value);
  if (!/^\d{1,5}$/.test(value) || port < 1 || port > 65535) {
    throw new Error(`Invalid Shifting backend port: ${value}`);
  }
  return `http://127.0.0.1:${port}`;
}

export function backendBase(): string {
  if (failure) throw new Error(failure);
  if (!backendUrl) throw new Error(readinessFailure ?? 'The Shifting backend has not reported its port yet.');
  return backendUrl;
}

/**
 * Directories a developer's tools land in that a bare PATH never covers.
 * Appended after the login shell's PATH as a backstop, so the probe below
 * failing degrades to "most installs still work" rather than "nothing runs".
 */
const FALLBACK_BIN_DIRS = [
  path.join(homedir(), '.local', 'bin'),
  path.join(homedir(), '.bun', 'bin'),
  '/opt/homebrew/bin',
  '/usr/local/bin',
];

const PATH_MARKER = '__SHIFTING_PATH__';

/**
 * A Finder-launched .app inherits a bare PATH (/usr/bin:/bin:/usr/sbin:/sbin),
 * while the codex, claude, npm, node and gh CLIs the backend runs live on the
 * shell PATH. `-i` matters: zsh only reads .zshrc when interactive, and that is
 * where nvm and similar version managers install themselves. The marker
 * separates the answer from whatever the rc files print on startup. The window
 * draws meanwhile, so this never holds the main process.
 */
export function loginShellPath(): Promise<string | null> {
  const shell = process.env.SHELL;
  if (!shell) return Promise.resolve(null);
  return new Promise(resolve => {
    // An interactive shell ignores SIGTERM.
    const probe = execFile(shell, ['-ilc', `printf '%s%s' ${PATH_MARKER} "$PATH"`], { encoding: 'utf8', timeout: 5_000, killSignal: 'SIGKILL' }, (error, out) => {
      const marker = error ? -1 : out.lastIndexOf(PATH_MARKER);
      resolve(marker < 0 ? null : out.slice(marker + PATH_MARKER.length).trim() || null);
    });
    // A question an rc file asks finds no one to answer it.
    probe.stdin?.end();
  });
}

/** The login shell's PATH, then the inherited one, then the fallback dirs, deduped in order. */
export function mergedPath(shellPath: string | null, currentPath: string | undefined): string {
  const entries = [...(shellPath ?? '').split(':'), ...(currentPath ?? '').split(':'), ...FALLBACK_BIN_DIRS];
  return [...new Set(entries.filter((entry) => entry.length > 0))].join(':');
}

// App-wide RAM budget is ~8 GB; the backend gets ~2 GB of that ceiling.
// ExitOnOutOfMemoryError flips an OOM into a clean exit so Electron
// can surface "backend crashed" instead of getting a wedged sidecar
// limping along after the heap gives up. Metaspace / code cache get
// their own caps so a runaway classloader can't add another 500 MB
// on top of -Xmx. Keep these in sync with dev.sh's MAVEN_OPTS so
// dev mode behaves like the packaged build.
const JVM_OPTIONS = [
  // sqlite-jdbc loads a native library; without this JDK 24+ prints a
  // restricted-method warning on every start (and will fail outright later).
  '--enable-native-access=ALL-UNNAMED',
  '-Xmx2000m',
  // The JDK otherwise starts the heap at 1/64 of RAM, 2 GB on a 128 GB Mac, and startup fills it before G1 shrinks it.
  '-Xms64m',
  '-XX:MaxMetaspaceSize=256m',
  '-XX:ReservedCodeCacheSize=128m',
  '-XX:+ExitOnOutOfMemoryError',
  // Startup's query parsing and a busy hour can grow the heap far past the ~100 MB the backend keeps live, and G1 left
  // to itself never returns it while the app idles. A GC after 15 quiet seconds, tighter free-space bounds and a higher GC
  // time allowance hand that memory back; a few GC threads suffice for a heap this small. The app's own timers cause a small
  // GC about twice a minute, and each one restarts the wait, so a whole quiet minute never comes.
  '-XX:G1PeriodicGCInterval=15000',
  // A full periodic GC returns free regions; a concurrent cycle settles about 100 MB higher.
  '-XX:-G1PeriodicGCInvokesConcurrent',
  '-XX:MinHeapFreeRatio=10',
  '-XX:MaxHeapFreeRatio=40',
  '-XX:GCTimeRatio=4',
  '-XX:ParallelGCThreads=4',
  '-XX:ConcGCThreads=1',
  // Java 25 shrinks the heap after every marking round until only MaxHeapFreeRatio of it is free, and marks again once the old space fills
  // InitiatingHeapOccupancyPercent of that smaller heap. The trigger must therefore lie well above the share that stays in use, here 60%:
  // at 30% free and the default 45%, one idle stretch leaves it passed for good, and marking then takes a third of the backend's processor
  // time. Java 26 shrinks differently, so measure a change here on the Java the app ships, from an idle start. The cap keeps G1 from
  // expecting a young space of 1200 MB, larger than this whole heap.
  '-XX:MaxNewSize=256m',
  '-XX:-G1UseAdaptiveIHOP',
  '-XX:InitiatingHeapOccupancyPercent=75',
  // The optimizing compiler waits for three times its usual number of calls. By default it works through thousands of methods that only the
  // start keeps busy: about 9 s of processor time, and 50 to 120 MB it never gives back. What stays busy is still optimized.
  '-XX:Tier4InvocationThreshold=15000',
  '-XX:Tier4MinInvocationThreshold=1800',
  '-XX:Tier4CompileThreshold=45000',
  '-XX:Tier4BackEdgeThreshold=120000',
];

const backendEngine = (): Engine => ({ java: path.join(partHome('engine'), 'jre', 'bin', 'java'), jar: path.join(partHome('engine'), 'shifting-backend.jar'), options: JVM_OPTIONS });

/**
 * Spawn the packaged Spring Boot JAR as a child process, with the Java runtime beside it in the engine: a part of its own, or in a
 * full build's Resources. In dev mode, we skip this — run Spring Boot manually from IntelliJ or via dev.sh.
 */
export async function spawnBackend(): Promise<void> {
  // A first start has none until its person chooses work on this Mac, which then waits for its engine to download.
  if (!app.isPackaged || isClient || firstStart || needsPart('engine')) return;
  if (child) return;

  // The backend inherits this PATH, and so does every CLI it spawns. Dev runs
  // start from a shell that already has it, so only the packaged app probes.
  process.env.PATH = mergedPath(await loginShellPath(), process.env.PATH);
  if (child || stopping) return;

  const engine = backendEngine();
  const { args, cached } = launchArguments(engine);
  child = spawn(engine.java, [`-Dshifting.launcher-pid=${process.pid}`, '-Dshifting.session-token-from-input=true', ...args], {
    stdio: ['pipe', 'pipe', 'pipe'],
    detached: false,
    env: {
      ...process.env,
      // On its input instead: every program that runs as the user can read these, such as a build that an agent started.
      SHIFTING_DESKTOP_SESSION_TOKEN: undefined,
      SHIFTING_JIRA_AUTH_URL: process.env.SHIFTING_JIRA_AUTH_URL ?? (typeof __SHIFTING_JIRA_AUTH_URL__ === 'string' ? __SHIFTING_JIRA_AUTH_URL__ : ''),
      // The editor and Codex can arrive after the backend starts: it finds each where its part goes once it's there.
      SHIFTING_IDE_HOME: path.join(partHome('editor'), 'ide'),
      // Every Codex lane runs the Codex this release carries or downloads, never one on the PATH.
      SHIFTING_CODEX_EXECUTABLE: path.join(partHome('codex'), 'codex', 'bin', 'codex'),
    },
  });
  // A backend that ends at once takes nothing, and its exit says why.
  child.stdin?.on('error', () => {});
  child.stdin?.end(`${sessionToken()}\n`);
  if (child.stdout) {
    child.stdout.on('data', (chunk: Buffer) => process.stdout.write(chunk));
    // A dedicated startup line survives log-format changes and split stdout chunks.
    createInterface({ input: child.stdout }).on('line', (line) => {
      if (!line.startsWith(PORT_MESSAGE) || backendUrl || failure || stopping) return;
      try {
        backendUrl = portUrl(line.slice(PORT_MESSAGE.length));
      } catch (error) {
        failure = errorMessage(error);
      }
    });
  }
  // The backend logs to ~/Library/Logs/Shifting/backend.log once Spring is up;
  // this tail only exists to explain crashes that happen before that.
  child.stderr?.on('data', (chunk: Buffer) => {
    stderrTail = (stderrTail + chunk.toString()).slice(-4000);
    process.stderr.write(chunk);
  });
  child.on('error', (e) => {
    if (stopping) {
      console.warn('Could not signal the local backend to stop', e);
      return;
    }
    failure = `Could not start Shifting’s bundled Java runtime. Reinstall Shifting from the release package.\n\n${e.message}`;
    backendUrl = null;
    child = null;
  });
  child.on('exit', (code, signal) => {
    console.log(`[backend] exited with code ${code}`);
    backendUrl = null;
    child = null;
    if (!stopping && cached && !answered && !stderrTail.includes(ANOTHER_COPY)) {
      // The cache may be why, so it starts once more without.
      dropStartCache(engine);
      stderrTail = '';
      spawnBackend().catch(error => { failure = errorMessage(error); });
      return;
    }
    if (!stopping) {
      failure ??= `The Shifting backend exited with ${signal ? `signal ${signal}` : `code ${code}`}.\n\n${stderrTail.trim()}`;
      if (answered) reportBackendFailure();
      // Its own log starts only once Spring is up, so what came before that is added for Show the log.
      else appendFile(BACKEND_LOG, `${new Date().toISOString()} ${failure}\n`).catch(() => { /* the opening screen still says why */ });
    }
  });
}

/** How the backend says that another one holds its data folder. */
const ANOTHER_COPY = 'Another Shifting backend';

/** Why the backend didn't start, in the opening screen's words; the log has the rest. */
export function startFailure(): string {
  if (stderrTail.includes(ANOTHER_COPY)) return 'Another copy of Shifting is still open and uses the same data. Quit it, then try again.';
  if (failure?.startsWith('Could not start')) return 'The Java it brings along can’t run. Install Shifting again, then open it.';
  return failure ? 'What runs your work stopped while it was starting. The log says why.' : 'What runs your work has not answered yet. The log says how far it got.';
}

/** Starts the backend again after a start that failed, or one that never answered. */
export async function restartBackend(): Promise<void> {
  await stopBackend();
  stopping = false;
  failure = null;
  readinessFailure = null;
  stderrTail = '';
  await spawnBackend();
}

/** Show the recorded failure once, if there is one. */
export function reportBackendFailure(): void {
  const message = failure ?? readinessFailure;
  if (reported || !message) return;
  reported = true;
  dialog.showErrorBox('Shifting backend is not running', message);
}

export function killBackend(): void {
  clearTimeout(cacheTimer);
  stopStartCache();
  // Told to end while it starts, Java finishes its whole start first and keeps the data folder from the next one. Nothing runs before the
  // port is announced that needs an orderly end.
  const signal = backendUrl === null ? 'SIGKILL' : 'SIGTERM';
  stopping = true;
  backendUrl = null;
  if (child && !child.killed) {
    child.kill(signal);
  }
}

/** A signal is not an exit: the updater must wait for Spring to close SQLite and its agent processes. */
export function stopBackend(): Promise<void> {
  const process = child;
  if (!process) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      clearTimeout(timeout);
      process.removeListener('exit', finish);
      process.removeListener('error', failed);
    };
    const finish = () => { cleanup(); resolve(); };
    const failed = (error: Error) => { cleanup(); reject(error); };
    const timeout = setTimeout(() => failed(new Error('The local backend has not finished shutting down.')), 60_000);
    process.once('exit', finish);
    process.once('error', failed);
    try { killBackend(); }
    catch (error) { failed(error instanceof Error ? error : new Error(String(error))); }
  });
}

export async function waitForBackendReady(timeoutMs = 30_000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (failure) return false;
    const address = backendUrl;
    if (address) {
      try {
        const res = await fetch(`${address}/hello`, {
          signal: AbortSignal.timeout(Math.max(1, Math.min(1000, deadline - Date.now()))),
        });
        if (res.ok && await res.text() === 'Shifting-backend ok' && !failure && backendUrl === address) {
          readinessFailure = null;
          reported = false;
          if (!answered && child !== null) {
            cacheTimer = setTimeout(() => { makeStartCache(backendEngine()).catch(error => console.warn('Unable to make the start cache', error)); }, CACHE_AFTER);
          }
          answered = true;
          return true;
        }
      } catch {
        // not up yet
      }
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  readinessFailure = `The Shifting backend ${backendUrl ? `did not answer on ${backendUrl}` : 'did not report its port'}`
    + ` within ${Math.round(timeoutMs / 1000)}s.`
    + '\n\nSee ~/Library/Logs/Shifting/backend.log.';
  return false;
}
