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
import { readFileSync, rmSync } from 'node:fs';
import { createConnection, createServer } from 'node:net';
import { backendJson } from '../../../src/backendJson';
import { portUrl, sessionToken, setBackendUrl } from '../../../src/backendSession';
import { CompanionHost } from '../../../src/companion/CompanionHost';
import { HelperClient } from '../../../src/companion/HelperClient';
import packageInfo from '../package.json';
import { BackendCalls } from './calls';
import { confirmDigits, joinLine, type JoinStatus } from './join';

// A task host's phone part: the desktop's own CompanionHost in plain Node, with the host's link helper in place of the Mac's and the
// backend on 127.0.0.1. shifting-host starts it once the backend answers, with what it needs in the environment. `confirm` instead
// tells the running phone part the six digits its owner's device shows, through a socket in the data folder only this user reaches.

function setting(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} is not set.`);
  return value;
}

async function serve(): Promise<void> {
  const origin = portUrl(process.env.SERVER_PORT ?? '9527');
  setBackendUrl(origin);
  const backend = `${origin}/agent/companion`;
  const name = process.env.SHIFTING_HOST_NAME?.trim() || 'My server';
  const server = { host: setting('SHIFTING_SERVER_HOST'), email: setting('SHIFTING_HOST_EMAIL'), name };
  const control = setting('SHIFTING_HOST_CONTROL');
  const helper = new HelperClient(setting('SHIFTING_HOST_LINK'), undefined, undefined, undefined,
    { SHIFTING_HOST_LINK_DIR: setting('SHIFTING_HOST_LINK_DIR'), SHIFTING_SERVER_URL: setting('SHIFTING_SERVER_URL') });
  let message: string | null = null;
  const companion = new CompanionHost({
    helper,
    backend: (suffix, body) => backendJson(`${backend}${suffix}`, body === undefined ? undefined
      : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
    changed: view => {
      if (view.message !== message && view.message !== null) console.log(view.message);
      message = view.message;
    },
    mac: () => Promise.resolve({ model: null, version: packageInfo.version }),
    // A host has no screen to bring a task up on, and no chat.
    openTask: () => undefined, shareWork: () => undefined,
  });
  // The account's computers call this host's backend as their screens call their own.
  const calls = new BackendCalls(helper, origin, sessionToken);
  helper.onCloudChange = () => companion.cloudHint();
  helper.onLinkChange = () => companion.linkHint();
  helper.onCallsChange = () => calls.hint();

  let said = '';
  let phones = '';
  /** Says what joining needs next, and gives the account's phones grants once the host is in: they have no pairing of their own. */
  const look = async (): Promise<void> => {
    const line = joinLine((await helper.request('serverStatus')).server as JoinStatus | undefined, server);
    if (line !== said) console.log(line);
    said = line;
    const listed = (await helper.request('accountPhones')).accountPhones;
    if (listed === undefined || JSON.stringify(listed) === phones) return;
    await companion.accountPhones(listed);
    phones = JSON.stringify(listed);
  };

  rmSync(control, { force: true });
  createServer(socket => {
    let held = '';
    socket.on('data', chunk => {
      held += chunk.toString('utf8');
      if (held.length > 256) return void socket.destroy();
      const newline = held.indexOf('\n');
      if (newline < 0) return;
      let typed: unknown;
      try { typed = (JSON.parse(held.slice(0, newline)) as { confirm?: unknown }).confirm; }
      catch { return void socket.destroy(); }
      void confirmDigits(helper, typed).catch(failure => ({ line: failure instanceof Error ? failure.message : String(failure), ok: false }))
        .then(answer => socket.end(`${JSON.stringify(answer)}\n`));
    });
    socket.on('error', () => undefined);
  }).listen(control);

  const view = await companion.read();
  if (!view.enabled) await companion.enable(name);
  else if (view.macName !== name) await companion.rename(name);
  const current = (await helper.request('serverStatus')).server as { host?: string; email?: string } | undefined;
  if (current?.host !== server.host || current.email !== server.email) await helper.request('configureServer', server);
  await companion.start();
  setInterval(() => void look().catch(() => undefined), 5_000);
  await look();
  for (const signal of ['SIGTERM', 'SIGINT'] as const) {
    process.on(signal, () => {
      companion.stop();
      process.exit(0);
    });
  }
}

/** `shifting-host confirm` gets the digits on stdin so they stay out of process arguments. */
function confirm(typed: string): void {
  const socket = createConnection(setting('SHIFTING_HOST_CONTROL'));
  let held = '';
  const finish = (line: string, ok: boolean) => {
    console.log(line);
    socket.destroy();
    process.exit(ok ? 0 : 1);
  };
  socket.on('error', () => finish('The host’s phone part isn’t running.', false));
  socket.on('data', chunk => {
    held += chunk.toString('utf8');
    const newline = held.indexOf('\n');
    if (newline < 0) return;
    const answer = JSON.parse(held.slice(0, newline)) as { line: string; ok: boolean };
    finish(answer.line, answer.ok);
  });
  socket.write(`${JSON.stringify({ confirm: typed })}\n`);
}

if (process.argv[2] === 'confirm') {
  confirm(readFileSync(0, 'utf8').trim());
}
else {
  serve().catch(failure => {
    console.error(`The host's phone part could not start: ${failure instanceof Error ? failure.message : String(failure)}`);
    process.exit(1);
  });
}
