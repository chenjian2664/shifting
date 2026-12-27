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
import { parseAddress, parseSignIn, serverName } from '@shifting/remote/contracts';
import { lastSignedIn } from '@shifting/remote/renderer';
import { isClientWindow } from './clientWindow';

/** The server of the service people sign in to; none where the app has no address for it. */
export function knownCloud(): string | null {
  if (typeof window === 'undefined') return null;
  // ponytail: a development window, which a server of its own serves, takes the server signed in to last for it; goes once an address is built in.
  return window.bridge?.signInServer ?? (window.location?.protocol === 'http:' ? lastSignedIn() : null);
}

/** The same where people sign in to it: a client of your account works on a server of your own. */
export const cloudServer = (): string | null => isClientWindow() ? null : knownCloud();

/** This Mac asked its server for chat; a window whose bridge has no server (a test's, say) hasn't. */
export const chatIsOn = (): Promise<boolean> => Promise.resolve().then(() => window.bridge.getRemoteServer()).then(status => status?.chat === true, () => false);

/** What a server goes by here: the service's by its name, any other by its address. */
export const nameOf = (host: string): string => serverName(host, cloudServer());

/** A link from the service's own pages: where to sign in, or what a sign-in there handed back. */
export function fromCloud(link: string | null): boolean {
  const service = cloudServer();
  return link !== null && service !== null && (parseSignIn(link) ?? parseAddress(link)?.host) === service;
}
