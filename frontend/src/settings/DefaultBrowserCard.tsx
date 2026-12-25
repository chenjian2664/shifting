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
import { SaveButton, SettingsCard, SettingsRow } from './primitives';
import { useLoaded } from './saves';
import { Unread } from './Unread';

/** Settings → Browser → Default web browser: links from other apps open in Shifting. */
export function DefaultBrowserCard() {
  const { value: state, error, read } = useLoaded(() => window.bridge.getDefaultBrowser());
  // macOS confirms the change in its own dialog; coming back to Shifting shows the answer.
  useEffect(() => {
    const look = () => { void read(); };
    window.addEventListener('focus', look);
    return () => window.removeEventListener('focus', look);
  }, [read]);
  return <SettingsCard>
    {state === null ? <Unread what="your default browser" error={error} read={read} line /> : <SettingsRow title="Default web browser" subtitle={state.isDefault
      ? 'Links from other apps, such as Slack, Mail and the terminal, open here.'
      : state.canSet ? 'Open links from other apps, such as Slack, Mail and the terminal, in Shifting.' : 'Works in the installed Shifting app.'}>
      {state.isDefault
        ? <span className="setw-row-sub">Shifting is your default browser</span>
        : <SaveButton variant="outline" className="setw-btn" unsaved="Not changed." disabled={!state.canSet} onClick={() => window.bridge.makeDefaultBrowser().then(read)}>Make Shifting the default</SaveButton>}
    </SettingsRow>}
  </SettingsCard>;
}
