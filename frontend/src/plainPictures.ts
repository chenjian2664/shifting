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
import type { Session } from 'electron';

/**
 * A picture that somebody put into their words loads over https only. Its site could still send it on to a plain address, and have this Mac ask
 * its own network, or itself: that stops here.
 */
export function stopPlainPictures({ webRequest }: Session): void {
  const sentOn = new Set<number>();
  webRequest.onBeforeRedirect({ urls: ['https://*/*'], types: ['image'] }, ({ id, redirectURL }) => {
    if (URL.parse(redirectURL)?.protocol === 'http:') sentOn.add(id);
  });
  webRequest.onBeforeRequest({ urls: ['http://*/*'], types: ['image'] }, ({ id }, callback) => callback({ cancel: sentOn.delete(id) }));
}
