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
import { useEffect } from 'react';
import type { InAppBrowserState } from '../types';
import { useLoaded, type Known } from './saves';

/** The in-app browser's pages and spaces, kept current while the caller shows. */
export function useBrowserState(): Known<InAppBrowserState> {
  const { receive, ...state } = useLoaded(() => window.bridge.getInAppBrowserState());
  useEffect(() => window.bridge.onInAppBrowserState(receive), [receive]);
  return state;
}
