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
import { GoogleMark, useGoogle } from '@shifting/google/renderer';
import { JiraIcon } from '@shifting/jira/renderer';
import { Button } from '@shifting/ui/slate';
import { pressedAway } from '@shifting/ui/usePopoverDismiss';
import { Smartphone } from 'lucide-react';
import { useEffect, useRef, useState, type ComponentType, type ReactNode } from 'react';
import { isClientWindow } from '../clientWindow';
import { GoogleSettings } from '../integrations/google';
import { JIRA_CHANGED } from '../jira/contracts';
import JiraPage from '../settings/JiraPage';
import { Badge, SettingsCard, SettingsRow, StatusDot } from '../settings/primitives';
import RemoteAccessPage from '../settings/RemoteAccessPage';
import { useLoaded } from '../settings/saves';
import { SlackMark } from '../slack/SlackMark';

export type Connection = 'jira' | 'google' | 'iphone';
const PAGES: Record<Connection, ComponentType> = { jira: JiraPage, google: GoogleSettings, iphone: () => <RemoteAccessPage alone /> };

const Is = ({ tone = 'ok', children }: { tone?: 'ok' | 'idle' | 'warn'; children: ReactNode }) => <span className="setw-status"><StatusDot tone={tone} /><span>{children}</span></span>;

/** What else Shifting can bring in. Each row opens its settings page here, which stays while it waits for the browser. */
export default function ConnectionsStep({ shown, open, assistant, slack, onOpen, onSlack, onAny }: {
  shown: boolean;
  /** The one whose page shows in place of the list. */
  open: Connection | null;
  /** ⌘J answers. */
  assistant: boolean;
  /** Its page opens once the setup is over, as there is no place for one here. */
  slack: boolean;
  onOpen: (connection: Connection) => void;
  onSlack: (opens: boolean) => void;
  onAny: (any: boolean) => void;
}) {
  // An iPhone reaches a server of one's own itself.
  const mac = !isClientWindow();
  const [opened, setOpened] = useState<Connection[]>([]);
  if (open !== null && !opened.includes(open)) setOpened([...opened, open]);
  const { value: jira, read } = useLoaded(() => window.bridge.listJiraConnections());
  useEffect(() => { const reread = () => void read(); window.addEventListener(JIRA_CHANGED, reread); return () => window.removeEventListener(JIRA_CHANGED, reread); }, [read]);
  const { status: google } = useGoogle(window.bridge);
  const { value: companion, receive } = useLoaded(() => window.bridge.readCompanion(), mac);
  useEffect(() => mac ? window.bridge.onCompanionChanged?.(receive) : undefined, [mac, receive]);
  const { value: workspaces } = useLoaded(() => window.bridge.getSlackGroupSettings());

  const sites = jira?.filter(({ state }) => state === 'connected') ?? [];
  const accounts = google?.accounts ?? [], phones = companion?.phones ?? [], signedIn = workspaces ?? [];
  const any = sites.length + accounts.length + phones.length + signedIn.length > 0;
  useEffect(() => { onAny(any); }, [any, onAny]);

  // The keyboard goes with the page that opens, and back to the row it was opened from.
  const page = useRef<HTMLDivElement>(null), rows = useRef<Partial<Record<Connection, HTMLButtonElement | null>>>({}), last = useRef<Connection | null>(null);
  useEffect(() => {
    if (open !== null) page.current?.focus();
    else if (last.current !== null) {
      rows.current[last.current]?.focus();
      pressedAway();
    }
    last.current = open;
  }, [open]);
  const opens = (connection: Connection, words: string, has: boolean) => <Button ref={button => { rows.current[connection] = button; }} type="button" variant="outline" onClick={() => onOpen(connection)}>{has ? 'Manage' : words}</Button>;
  const browser = <Is tone="idle">Waiting for your browser</Is>;
  return <>
    {opened.map(connection => { const Page = PAGES[connection]; return <div key={connection} ref={connection === open ? page : undefined} tabIndex={-1} hidden={!shown || connection !== open} className="setup-inner"><Page /></div>; })}
    <div hidden={!shown || open !== null}>
      <SettingsCard>
        <SettingsRow icon={<JiraIcon size={24} />} title="Jira" subtitle={sites.length > 0 ? <Is>{sites.length > 1 ? `${sites.length} accounts connected` : `Connected as ${sites[0].account?.displayName ?? sites[0].tokenEmail ?? 'you'}`}</Is>
          : jira?.some(({ state }) => state === 'pending') ? browser : 'Your tickets beside your pull requests. Start a task from any of them.'}>{opens('jira', 'Connect', sites.length > 0)}</SettingsRow>
        <SettingsRow icon={<GoogleMark size={24} />} title="Gmail and Calendar" badge={<Badge>Experimental</Badge>} subtitle={accounts.length > 0 ? <Is>{accounts.length > 1 ? `${accounts.length} accounts signed in` : `Signed in as ${accounts[0].email}`}</Is>
          : google?.connector.state === 'INSTALLING' ? <Is tone="idle">Installing…</Is> : google?.connector.state === 'FAILED' ? <Is tone="warn">Install failed</Is>
          : google?.signIn?.state === 'WAITING' ? browser : 'Your mail and your day. Start a task from an email. Needs Node.js.'}>{opens('google', 'Connect', accounts.length > 0)}</SettingsRow>
        <SettingsRow icon={<SlackMark size={24} />} title="Slack" badge={<Badge>Experimental</Badge>} subtitle={signedIn.length > 0 ? <Is>{`Signed in to ${new Intl.ListFormat('en-GB').format(signedIn.map(({ name }) => name))}`}</Is>
          : slack ? <Is tone="idle">Opens after the setup</Is> : 'Answer on Home. You sign in on its own page, once the setup is done.'}>
          {signedIn.length === 0 && <Button type="button" variant={slack ? 'ghost' : 'outline'} onClick={() => onSlack(!slack)}>{slack ? 'Don’t open' : 'Connect'}</Button>}
        </SettingsRow>
        {mac && <SettingsRow icon={<Smartphone size={24} aria-hidden="true" />} title="iPhone" subtitle={phones.length > 0 ? <Is>{phones.length > 1 ? `${phones.length} iPhones paired` : `Paired with ${phones[0].name}`}</Is>
          : 'Decide, review and start tasks away from your Mac. The app is in the App Store.'}>{opens('iphone', 'Pair', phones.length > 0)}</SettingsRow>}
      </SettingsCard>
      <div className="setw-section"><span className="setw-section-title">{assistant ? 'Three' : 'Two'} keys to start with</span></div>
      <SettingsCard><div className="setup-keys">
        <span><kbd>⇧⌘N</kbd>Start a task</span>{assistant && <span><kbd>⌘J</kbd>Ask the Assistant</span>}<span><kbd>⌘K</kbd>Find anything</span>
      </div></SettingsCard>
    </div>
  </>;
}
