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
import type { Session, WebContents } from 'electron';

const sealed = new WeakMap<Session, Promise<void>>();

/**
 * Keeps a page that shows what others wrote from reaching anything but what `mayLoad` lets through: no network, window, permission or
 * download. It needs a session of its own. Done once nothing gets out.
 */
export function sealPage(contents: WebContents, mayLoad: (url: string) => boolean): Promise<void> {
  const { session } = contents;
  let done = sealed.get(session);
  if (!done) {
    session.webRequest.onBeforeRequest((details, callback) => callback({ cancel: !mayLoad(details.url) }));
    session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
    session.setPermissionCheckHandler(() => false);
    session.on('will-download', event => event.preventDefault());
    // WebRTC, DNS prefetch and preconnect never reach onBeforeRequest; a proxy nothing listens on takes what they would send.
    done = session.setProxy({ proxyRules: 'socks5://127.0.0.1:9' });
    sealed.set(session, done);
  }
  contents.setWebRTCIPHandlingPolicy('disable_non_proxied_udp');
  contents.setWindowOpenHandler(() => ({ action: 'deny' }));
  contents.on('will-navigate', event => event.preventDefault());
  return done;
}
