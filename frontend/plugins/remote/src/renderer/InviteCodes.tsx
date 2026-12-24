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

import { SettingsCard } from '@shifting/ui/settings';
import { Button } from '@shifting/ui/slate';
import { Check, Copy, Ellipsis, MessageSquare, Ticket, Trash2, UserCheck } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { MOST_CODES, type RemoteInviteCode, type RemoteInviteCodes, type RemotePeople } from '../contracts';
import { useRemoteHost, type RemoteRowMenu } from './host';
import { Foot, Outline, Pill, Primary, Section, Tile, TileRow, ago, day, icon } from './parts';

const ONCE = 'Each code makes one account, once.';
/** Used codes show by themselves while there are this few. */
const FEW = 10;

type Change = (change: RemoteInviteCodes) => Promise<boolean>;

/** What someone gets with a code: where to register, the same for everyone, and the code to type there. */
export function inviteText(server: string, host: string, code: string): string {
  return `Let’s chat on ${server}. Go to ${server === host ? `${host}/register and` : `${host}, choose Create account, and`} type this code: ${code}`;
}

/**
 * Where a new account takes an invite code: an admin makes some, gives each out, and sees whose account it made. `chatsAs` is the admin's
 * own email once they chat here: whoever comes with a code of theirs is their friend in chat.
 */
export function InviteCodes({ server, host, codes, people, chatsAs, now, busy, change }: {
  server: string; host: string; codes: NonNullable<RemotePeople['codes']>; people: RemotePeople['people']; chatsAs?: string; now: number; busy: boolean; change: Change;
}) {
  const { Avatar, Dialog, RowMenu, openChats } = useRemoteHost();
  const [making, setMaking] = useState(false);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [menu, setMenu] = useState<RemoteRowMenu | null>(null);
  const [usedShown, setUsedShown] = useState(codes.used <= FEW);
  /** The code whose invite was just copied, which shows what to paste until it's clicked away. */
  const [copied, setCopied] = useState<string | null>(null);
  const popup = useRef<HTMLDivElement>(null);
  useEffect(() => { if (copied !== null) popup.current?.showPopover(); }, [copied]);
  const { left, used, newest } = codes;
  const shown = newest.filter(code => usedShown || code.usedBy === undefined);
  const give = ({ code }: RemoteInviteCode, text: string) => navigator.clipboard.writeText(text).then(() => {
    void change({ action: 'copied', code });
    return true;
  }, () => false);
  const more = (code: RemoteInviteCode, anchor: HTMLElement) => setMenu(menu === null ? { label: code.code, anchor, items: [
    { label: 'Copy code', icon: <Copy aria-hidden="true" />, run: () => void give(code, code.code) },
    // One somebody has stops working for them, so that asks first.
    { label: 'Delete code', icon: <Trash2 aria-hidden="true" />, destructive: true,
      run: () => { if (code.copiedAt === undefined) void change({ action: 'delete', code: code.code }); else setDeleting(code.code); } },
  ] } : null);
  const none = left + used === 0;
  const Make = none ? Primary : Outline;
  return <>
    <Section>Invite codes</Section>
    <SettingsCard footer={<Foot>
      <span>{chatsAs === undefined || none ? ONCE : 'Whoever uses a code is your friend in Chats.'}{none ? '' : ` ${left === 0 ? 'None' : left} left${used === 0 ? '' : `, ${used} used`}.`}</span>
      {used > 0 && <Outline onClick={() => setUsedShown(!usedShown)}>{usedShown ? 'Hide used' : 'Show used'}</Outline>}
      <Make disabled={busy} onClick={() => setMaking(true)}>Make codes</Make>
    </Foot>}>
      {shown.length === 0 && <TileRow tile={<Tile><Ticket {...icon} /></Tile>} title={none ? 'No codes yet' : 'No codes left'}
        sub={`Make some${none ? ' now' : ''} and give them to friends whenever you like.`} />}
      {shown.map(code => {
        if (code.usedBy === undefined) {
          const taken = copied === code.code;
          return <TileRow key={code.code} tile={<Tile><Ticket {...icon} /></Tile>} title={<span className="remote-invite-code">{code.code}</span>}
            sub={code.copiedAt === undefined ? 'Nobody has it yet' : `Copied ${ago(code.copiedAt, now)} · not used yet`}>
            <span className="remote-copied">
              <Outline label={taken ? undefined : `Copy invite with ${code.code}`} onClick={() => void give(code, inviteText(server, host, code.code)).then(done => { if (done) setCopied(code.code); })}>
                {taken ? <><Check size={14} aria-hidden="true" />Copied</> : <><Copy size={14} aria-hidden="true" />Copy invite</>}
              </Outline>
              {taken && <div ref={popup} popover="auto" role="status" className="remote-copied__what" onToggle={event => { if (event.newState === 'closed') setCopied(null); }}>
                <p>{inviteText(server, host, '')}<span className="remote-invite-code">{code.code}</span></p>
                <p className="remote-quiet">This is what you paste to your friend. The address is the same for everyone, and the code isn’t in it.</p>
              </div>}
            </span>
            <Button variant="ghost" size="icon-sm" type="button" aria-label={`More for ${code.code}`} aria-haspopup="menu" aria-expanded={menu?.label === code.code}
              onClick={event => more(code, event.currentTarget)}><Ellipsis /></Button>
          </TileRow>;
        }
        const person = people.find(({ email }) => email === code.usedBy);
        const github = person?.github ?? code.friend;
        const waits = person?.devices.length === 0;
        return <TileRow key={code.code} tile={github === undefined ? <Tile tone="good"><UserCheck {...icon} /></Tile> : <Avatar login={github.login} size={32} />}
          title={<s className="remote-invite-code">{code.code}</s>}
          sub={`Used by ${github?.login ?? code.usedBy}${code.usedAt === undefined ? '' : ` · ${day(code.usedAt)}`}${waits ? ' · hasn’t opened Shifting yet' : ''}`}>
          {code.friend !== undefined && !waits && chatsAs !== undefined && code.madeBy === chatsAs && <Outline label={`Message ${code.friend.login}`} onClick={() => openChats(code.friend?.id)}>
            <MessageSquare size={14} aria-hidden="true" />Message</Outline>}
          <Pill>Used</Pill>
        </TileRow>;
      })}
    </SettingsCard>
    <RowMenu menu={menu} onClose={() => setMenu(null)} />
    {making && <MakeCodes busy={busy} onClose={() => setMaking(false)} onMake={count => void change({ action: 'make', count }).then(() => setMaking(false))} />}
    {deleting !== null && <Dialog title="Delete this code?" confirmLabel="Delete code" danger confirmDisabled={busy} onCancel={() => setDeleting(null)}
      onConfirm={() => void change({ action: 'delete', code: deleting }).then(() => setDeleting(null))}>
      <p className="remote-text">Whoever you gave <span className="remote-invite-code">{deleting}</span> can’t make an account with it any more.</p>
    </Dialog>}
  </>;
}

function MakeCodes({ busy, onMake, onClose }: { busy: boolean; onMake: (count: number) => void; onClose: () => void }) {
  const { Dialog } = useRemoteHost();
  const [typed, setTyped] = useState('3');
  const count = Number(typed);
  const fits = Number.isInteger(count) && count >= 1 && count <= MOST_CODES;
  return <Dialog title="Make invite codes" confirmLabel={!fits ? 'Make codes' : count === 1 ? 'Make 1 code' : `Make ${count} codes`} confirmDisabled={busy || !fits}
    onCancel={onClose} onConfirm={() => onMake(count)}>
    <p className="remote-text">{ONCE} A code works until someone uses it or you delete it.</p>
    <div className="remote-many">
      <label htmlFor="remote-many">How many</label>
      <input id="remote-many" type="number" min={1} max={MOST_CODES} value={typed} aria-describedby="remote-many-most" aria-invalid={!fits}
        onChange={event => setTyped(event.target.value)} onKeyDown={event => { if (event.key === 'Enter' && fits && !busy) onMake(count); }} />
      <span id="remote-many-most" className="remote-quiet">{MOST_CODES} at most</span>
    </div>
  </Dialog>;
}
