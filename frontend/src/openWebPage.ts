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
import type { Bridge } from './types';

/** Opens a web page in Shifting, or in the Mac's own browser while a setup page fills the window, which has no place for one. */
export function openWebPage(url: string, bridge: Pick<Bridge, 'openInAppBrowser'> = window.bridge): Promise<void> {
  return document.querySelector('.setup-shell') === null ? bridge.openInAppBrowser(url) : window.bridge.openExternal(url);
}
