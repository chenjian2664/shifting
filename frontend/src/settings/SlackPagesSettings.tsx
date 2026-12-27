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
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Loading } from '@shifting/ui/slate';
import { Hash, Lock, RotateCw, Search } from 'lucide-react';
import type { InAppBrowserState, SlackGroupChannelDto, SlackGroupChannelRule, SlackGroupDay, SlackGroupReach } from '../types';
import { relativeTime } from '@shifting/ui/relativeTime';
import { spendKey } from '@shifting/ui/usePopoverDismiss';
import { WorkspaceTile as Tile } from '../BrowserGroup';
import { errorMessage } from '../errorMessage';
import { pageTeam } from '../browserGroups';
import { SlackMark } from '../slack/SlackMark';
import { SaveButton, SaveState, Segmented, SelectPill, SettingsCard, SettingsRow, useSetting } from './primitives';
import { useBrowserState } from './useBrowserState';
import { useLoaded, type Known } from './saves';
import { Unread } from './Unread';
import '../css/slack-group-settings.css';

const REACH: Record<SlackGroupReach, string> = { EVERY_MESSAGE: 'Every message', MENTIONS: 'Mentions only', CATCH_UP: 'Catch-up', OFF: 'Off' };
const DAYS: [SlackGroupDay, string][] = [['MONDAY', 'Mo'], ['TUESDAY', 'Tu'], ['WEDNESDAY', 'We'], ['THURSDAY', 'Th'], ['FRIDAY', 'Fr'], ['SATURDAY', 'Sa'], ['SUNDAY', 'Su']];
const EVERY = [2, 15, 60, 0];
type Filter = SlackGroupReach | 'ALL';

/** What a kind of DM, or a channel, brings to Home. */
function ReachSelect({ label, value, catchUp = false, onPick }: { label: string; value: SlackGroupReach; catchUp?: boolean; onPick: (value: SlackGroupReach) => unknown }) {
  return <SelectPill quiet ariaLabel={label} value={value} label={REACH[value]} onSelect={next => onPick(next as SlackGroupReach)}
    options={(Object.keys(REACH) as SlackGroupReach[]).filter(reach => catchUp || reach !== 'CATCH_UP').map(reach => ({ value: reach, label: REACH[reach] }))} />;
}

/** What a channel brings to Home, and a catch-up on which days: one setting in the last two cells of its row. */
function ChannelRule({ name, rule, mark, onChange }: {
  name: string; rule: SlackGroupChannelRule; mark: ReactNode; onChange: (rule: SlackGroupChannelRule) => Promise<unknown>;
}) {
  const [{ reach, days }, change] = useSetting(rule, onChange);
  return <>
    <span className="sgs-reach" role="cell">{mark}<ReachSelect label={`${name} reaches Home`} value={reach} catchUp
      onPick={next => change({ reach: next, days: next === 'CATCH_UP' ? days.length > 0 ? days : ['MONDAY'] : [] })} /></span>
    <span className="sgs-how" role="cell">
      {reach === 'CATCH_UP' && DAYS.map(([day, short]) => <button key={day} type="button" aria-pressed={days.includes(day)} className={`sgs-day${days.includes(day) ? ' is-on' : ''}`}
        aria-label={`${name} on ${day.toLowerCase()}`} disabled={days.length === 1 && days.includes(day)}
        onClick={() => { spendKey(); change({ reach, days: days.includes(day) ? days.filter(other => other !== day) : [...days, day] }); }}>{short}</button>)}
    </span>
  </>;
}

/** The group whose Slack page shows a workspace, if one does. */
function groupOf(team: string, browser: InAppBrowserState | null): string | undefined {
  const page = browser?.tabs.find(tab => tab.type === 'slack' && !tab.private && pageTeam(tab.url) === team);
  return browser?.spaces.find(space => space.group && space.id === page?.spaceId)?.name;
}

/** A workspace's channels. Another workspace's are never shown for it, nor why those could not be read. */
function useChannels(team: string | undefined): Known<SlackGroupChannelDto[]> {
  const [known, setKnown] = useState<{ team?: string; value: SlackGroupChannelDto[] | null; error: string | null }>({ value: null, error: null });
  const latest = useRef(team);
  latest.current = team;
  const read = useCallback(async () => {
    if (team === undefined) return;
    const next = await window.bridge.listSlackGroupChannels(team).then(value => ({ team, value, error: null }), (cause: unknown) => ({ team, value: null, error: errorMessage(cause) }));
    if (latest.current === team) setKnown(next);
  }, [team]);
  useEffect(() => { void read(); }, [read]);
  return known.team === team ? { ...known, read } : { value: null, error: null, read };
}

function Heading({ children }: { children?: ReactNode }) {
  return <div className="setw-section">
    <span className="setw-section-title">Slack pages</span><span className="setw-section-note">What needs you comes to Home</span>
    {children}
  </div>;
}

/**
 * Settings → Slack: each signed-in workspace, live while a Slack page shows it or checked on its schedule, then the picked workspace's DMs,
 * team mentions and channels, with what each brings to Home.
 */
export default function SlackPagesSettings() {
  const { value: browser } = useBrowserState();
  const { value: workspaces, keep, error: unread, read } = useLoaded(() => window.bridge.getSlackGroupSettings());
  const [picked, setPicked] = useState<string | null>(null);
  const [find, setFind] = useState('');
  const [filter, setFilter] = useState<Filter>('ALL');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [bulk, setBulk] = useState<SlackGroupReach>('MENTIONS');
  const workspace = workspaces?.find(found => found.team === picked) ?? workspaces?.[0] ?? null;
  const { value: channels, ...unlisted } = useChannels(workspace?.team);
  useEffect(() => setSelected(new Set()), [workspace?.team]);
  const change = (team: string, next: Parameters<typeof window.bridge.updateSlackGroupSettings>[1]) =>
    keep(() => window.bridge.updateSlackGroupSettings(team, next).then(() => window.bridge.getSlackGroupSettings()));
  const rule = (channel: string): SlackGroupChannelRule => workspace?.channels[channel] ?? { reach: 'MENTIONS', days: [] };
  const counts = useMemo(() => {
    const all = channels ?? [];
    const by = (reach: SlackGroupReach) => all.filter(channel => (workspace?.channels[channel.id]?.reach ?? 'MENTIONS') === reach).length;
    return { ALL: all.length, MENTIONS: by('MENTIONS'), EVERY_MESSAGE: by('EVERY_MESSAGE'), CATCH_UP: by('CATCH_UP'), OFF: by('OFF') };
  }, [channels, workspace]);
  if (workspaces === null) return <div className="sgs"><Heading /><Unread what="your Slack pages" error={unread} read={read} line /></div>;
  if (workspace === null) {
    return <div className="sgs"><Heading />
      <SettingsCard><SettingsRow icon={<span className="setw-tile"><SlackMark size={16} /></span>} title="No Slack page yet" subtitle="Open Slack as a web page and sign in there. What needs you then comes to Home.">
        <SaveButton className="setw-btn-primary" unsaved="Not opened." onClick={() => window.bridge.openInAppBrowser('https://app.slack.com/client')}>Open Slack</SaveButton>
      </SettingsRow></SettingsCard>
    </div>;
  }
  const words = find.trim().toLowerCase();
  const shown = (channels ?? []).filter(channel => (filter === 'ALL' || rule(channel.id).reach === filter) && channel.name.toLowerCase().includes(words));
  const apply = () => change(workspace.team, { channels: Object.fromEntries([...selected].map(id => [id, { reach: bulk, days: bulk === 'CATCH_UP' ? ['MONDAY'] as SlackGroupDay[] : [] }])) })
    .then(() => setSelected(now => new Set([...now].filter(id => !selected.has(id)))));
  const allShown = shown.length > 0 && shown.every(channel => selected.has(channel.id));
  return <div className="sgs">
    <SaveState>{({ failure }) => <>
      <Heading><SaveButton variant="outline" size="sm" unsaved="Not checked." onClick={() => window.bridge.checkSlack().then(read)}><RotateCw size={14} aria-hidden="true" />Check now</SaveButton></Heading>
      {failure}
    </>}</SaveState>
    <SettingsCard>{workspaces.map(found => {
      const on = found.team === workspace.team, group = groupOf(found.team, browser);
      return <SaveState key={found.team}>{({ mark, failure }) => <div className={`setw-row sgs-pick${on ? ' is-on' : ''}`}>
        <Tile name={found.name} />
        <div className="setw-row-main">
          <div className="setw-row-title"><button type="button" className="sgs-pick__name" aria-current={on} onClick={() => setPicked(found.team)}>{found.name}</button></div>
          <div className="setw-row-sub">{found.live ? `Live${group === undefined ? '' : ` · in the group ${group}`}` : `No page open${found.checkedAt === null ? '' : ` · checked ${relativeTime(found.checkedAt)}`}`}</div>
          {failure}
        </div>
        {!found.live && <div className="setw-row-controls">{mark}
          <Segmented size="sm" label={`Check ${found.name} every`} value={String(found.everyMinutes)} onChange={minutes => change(found.team, { everyMinutes: Number(minutes) })}
            options={EVERY.map(minutes => ({ value: String(minutes), label: minutes === 0 ? 'Off' : `${minutes} min` }))} />
        </div>}
      </div>}</SaveState>;
    })}</SettingsCard>
    <div className="setw-section"><span className="setw-section-title">{workspace.name}</span><span className="setw-section-note">What of it reaches Home</span></div>
    <SettingsCard key={workspace.team}>
      <SettingsRow title="Direct messages"><ReachSelect label="Direct messages" value={workspace.dms} onPick={dms => change(workspace.team, { dms })} /></SettingsRow>
      <SettingsRow title="Multi-person DMs"><ReachSelect label="Multi-person DMs" value={workspace.mpims} onPick={mpims => change(workspace.team, { mpims })} /></SettingsRow>
      <SettingsRow title="Team mentions" subtitle="They count as mentions of you. Slack says which teams are yours.">
        {workspace.mentions.length === 0 ? <span className="setw-row-value">None</span> : workspace.mentions.map(mention => <span key={mention.id} className="sgs-handle">@{mention.handle}</span>)}
      </SettingsRow>
    </SettingsCard>
    <section className="sgs-detail" aria-label={`Channels of ${workspace.name}`}>
      <div className="sgs-row sgs-wrap">
        <label className="sgs-find"><Search size={14} aria-hidden="true" /><input value={find} placeholder="Find a channel" aria-label="Find a channel" onChange={event => setFind(event.target.value)} /></label>
        <div className="sgs-filters" data-tabs="page" data-size="sm" role="group" aria-label="Channels to show">
          {(['ALL', 'MENTIONS', 'EVERY_MESSAGE', 'CATCH_UP', 'OFF'] as Filter[]).map(option => <button key={option} type="button" aria-pressed={filter === option}
            onClick={() => setFilter(option)}>{option === 'ALL' ? 'All' : REACH[option]}{counts[option] > 0 && <span>{counts[option]}</span>}</button>)}
        </div>
      </div>
      <div className="sgs-box sgs-table" role="table" aria-label="Channels">
        {selected.size > 0 && <SaveState>{({ failure }) => <div className="sgs-trow is-head sgs-wrap">
          <input type="checkbox" aria-label="Select all shown" checked={allShown} onChange={() => setSelected(allShown ? new Set() : new Set(shown.map(channel => channel.id)))} />
          <span className="sgs-grow">{selected.size} selected</span>
          <span className="sgs-muted">Set to</span>
          <Segmented size="sm" label="Set to" value={bulk} onChange={setBulk}
            options={(Object.keys(REACH) as SlackGroupReach[]).map(reach => ({ value: reach, label: REACH[reach] }))} />
          <SaveButton size="sm" onClick={apply}>Apply to {selected.size}</SaveButton>
          {failure}
        </div>}</SaveState>}
        <div className="sgs-trow is-head" role="row">
          {selected.size === 0 && <input type="checkbox" aria-label="Select all shown" checked={false} onChange={() => setSelected(new Set(shown.map(channel => channel.id)))} />}
          <span className="sgs-grow" role="columnheader">Channel</span><span className="sgs-reach" role="columnheader">Reaches Home</span><span className="sgs-how" role="columnheader">Catch-up on</span>
        </div>
        {channels === null && (unlisted.error === null ? <div className="sgs-trow"><Loading className="p-0 text-xs">Reading the channels…</Loading></div> : <Unread {...unlisted} what="the channels" line />)}
        {channels !== null && shown.length === 0 && <div className="sgs-trow sgs-muted">{channels.length === 0 ? 'No channels yet' : 'No channel matches'}</div>}
        {shown.map(channel => <SaveState key={channel.id}>{({ mark, failure }) => <div role="row" className={`sgs-trow${selected.has(channel.id) ? ' is-on' : ''}`}>
          <input type="checkbox" aria-label={`Select ${channel.name}`} checked={selected.has(channel.id)}
            onChange={() => setSelected(set => { const next = new Set(set); if (next.has(channel.id)) next.delete(channel.id); else next.add(channel.id); return next; })} />
          <div className="sgs-grow" role="cell">
            <span className="sgs-row">{channel.private ? <Lock size={13} aria-label="Private" className="sgs-muted" /> : <Hash size={13} aria-hidden="true" className="sgs-muted" />}
              <span className="sgs-cut">{channel.name}</span></span>
            {failure}
          </div>
          <ChannelRule name={channel.name} rule={rule(channel.id)} mark={mark} onChange={next => change(workspace.team, { channels: { [channel.id]: next } })} />
        </div>}</SaveState>)}
      </div>
    </section>
  </div>;
}
