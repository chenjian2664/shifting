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

import { RemoteServerSettings, type RemoteHost } from '@shifting/remote/renderer';
import Avatar from '../Avatar';
import { isClientWindow } from '../clientWindow';
import { knownCloud } from '../cloudServer';
import { copied } from '../said';
import { RowMenu } from '../WorkRowMenu';
import { Dialog } from './primitives';

export const openChats = (githubID?: number): void => { window.location.hash = githubID === undefined ? '#/chats' : `#/chats/${githubID}`; };

// A Mac joins by the name it has for iPhone access. One without it, before a first start can read it, or working on its Cloud host as a
// client, goes by this computer's own.
export const remoteHost = (): RemoteHost => ({
  bridge: window.bridge,
  service: knownCloud(),
  macName: async () => (isClientWindow() ? null : await window.bridge.readCompanion().then(view => view.macName, () => null)) ?? window.bridge.computerName(),
  openExternal: url => window.bridge.openInAppBrowser(url),
  findGitHubUser: login => window.bridge.findGitHubUser(login),
  copied,
  openChats,
  Avatar,
  Dialog,
  RowMenu,
  client: isClientWindow(),
});

/** Where the Mac turns the service on, or joins a server of its person's own, which the plugin draws. */
export default function RemoteServerPage() {
  return <RemoteServerSettings host={remoteHost()} />;
}
