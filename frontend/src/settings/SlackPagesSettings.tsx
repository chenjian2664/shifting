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
import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Loading } from '@shifting/ui/slate';
import { ChevronRight, EyeOff, Hash, Lock, Radio, RotateCw, Search } from 'lucide-react';
import type { InAppBrowserState, SlackGroupChannelDto, SlackGroupChannelRule, SlackGroupDay, SlackGroupReach, SlackGroupWorkspaceDto } from '../types';
import { relativeTime } from '@shifting/ui/relativeTime';
import { spendKey } from '@shifting/ui/usePopoverDismiss';
import { WorkspaceTile as Tile } from '../BrowserGroup';
import { errorMessage } from '../errorMessage';
import { pageTeam } from '../browserGroups';
import { SaveButton, SaveState, Segmented, useSetting } from './primitives';
import { useBrowserState } from './useBrowserState';
import { useLoaded, type Known } from './saves';
import { Unread } from './Unread';
import '../css/slack-group-settings.css';

const REACH: Record<SlackGroupReach, string> = { EVERY_MESSAGE: 'Every message', MENTIONS: 'Mentions only', CATCH_UP: 'Catch-up', OFF: 'Off' };
const DAYS: [SlackGroupDay, string][] = [['MONDAY', 'Mo'], ['TUESDAY', 'Tu'], ['WEDNESDAY', 'We'], ['THURSDAY', 'Th'], ['FRIDAY', 'Fr'], ['SATURDAY', 'Sa'], ['SUNDAY', 'Su']];
const EVERY = [2, 15, 60, 0];
type Filter = SlackGroupReach | 'ALL';
const OUTSIDE = 'Pages outside groups';
const NO_PAGE = 'Without a page';

/** What a kind of DM brings to Home. */
function ReachSelect({ label, value, onPick, catchUp = false }: { label: string; value: SlackGroupReach; onPick: (value: SlackGroupReach) => unknown; catchUp?: boolean }) {
  const [shown, change] = useSetting(value, onPick);
  return <select className="sgs-select" aria-label={label} value={shown} onChange={event => change(event.target.value as SlackGroupReach)}>
    {(Object.keys(REACH) as SlackGroupReach[]).filter(reach => catchUp || reach !== 'CATCH_UP').map(reach => <option key={reach} value={reach}>{REACH[reach]}</option>)}
  </select>;
}

/** What both kinds of DM bring to Home: one setting, so what is changed quickly one after the other is saved together. */
function DmReach({ workspace, onChange }: { workspace: SlackGroupWorkspaceDto; onChange: (reach: Pick<SlackGroupWorkspaceDto, 'dms' | 'mpims'>) => Promise<unknown> }) {
  const [{ dms, mpims }, change] = useSetting({ dms: workspace.dms, mpims: workspace.mpims }, onChange);
  return <>
    <label className="sgs-row">DMs<ReachSelect label="DMs" value={dms} onPick={next => change({ dms: next, mpims })} /></label>
    <label className="sgs-row">Multi-person DMs<ReachSelect label="Multi-person DMs" value={mpims} onPick={next => change({ dms, mpims: next })} /></label>
  </>;
}

/** What a channel brings to Home, and how often: one setting in the last two cells of its row. */
function ChannelRule({ name, rule, workspace, mark, onChange }: {
  name: string; rule: SlackGroupChannelRule; workspace: SlackGroupWorkspaceDto; mark: ReactNode; onChange: (rule: SlackGroupChannelRule) => Promise<unknown>;
}) {
  const [{ reach, days }, change] = useSetting(rule, onChange);
  return <>
    <span className="sgs-reach" role="cell">{mark}<ReachSelect label={`${name} reaches Home`} value={reach} catchUp
      onPick={next => change({ reach: next, days: next === 'CATCH_UP' ? days.length > 0 ? days : ['MONDAY'] : [] })} /></span>
    <span className="sgs-how" role="cell">
      {reach === 'CATCH_UP'
        ? DAYS.map(([day, short]) => <button key={day} type="button" aria-pressed={days.includes(day)} className={`sgs-day${days.includes(day) ? ' is-on' : ''}`}
          aria-label={`${name} on ${day.toLowerCase()}`} disabled={days.length === 1 && days.includes(day)}
          onClick={() => { spendKey(); change({ reach, days: days.includes(day) ? days.filter(other => other !== day) : [...days, day] }); }}>{short}</button>)
        : reach === 'OFF' ? <span className="sgs-muted sgs-row"><EyeOff size={14} aria-hidden="true" />Not read</span>
          : workspace.live ? <span className="sgs-live"><Radio size={14} aria-hidden="true" />Live</span>
            : <span className="sgs-muted">{workspace.everyMinutes === 0 ? 'Not checked' : `Every ${workspace.everyMinutes} min`}</span>}
    </span>
  </>;
}

/** Each workspace under the group whose Slack page shows it, then Slack pages outside groups, then workspaces with no page; in one place without a name until the pages are known. */
function placed(workspaces: SlackGroupWorkspaceDto[], browser: InAppBrowserState | null): { name: string | null; workspaces: SlackGroupWorkspaceDto[] }[] {
  if (browser === null) return [{ name: null, workspaces }];
  const pages = browser.tabs.filter(tab => tab.type === 'slack' && !tab.private);
  const groups = browser.spaces.filter(space => space.group);
  const place = (team: string) => {
    const page = pages.find(tab => pageTeam(tab.url) === team);
    return page === undefined ? NO_PAGE : groups.find(space => space.id === page.spaceId)?.name ?? OUTSIDE;
  };
  return [...new Set([...groups.map(space => space.name), OUTSIDE, NO_PAGE])]
    .map(name => ({ name, workspaces: workspaces.filter(found => place(found.team) === name) }))
    .filter(section => section.workspaces.length > 0);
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

function Heading() {
  return <div className="setw-section">
    <span className="setw-section-title">Slack pages</span>
    <span className="setw-section-note">Every page whose type is Slack. Shifting reads them and brings what needs you to Home.</span>
  </div>;
}

/**
 * Settings → Slack: each signed-in workspace under the group that holds its page, live while a Slack page shows it or
 * checked on its schedule, then the picked workspace's DMs, team mentions and channels, with what each brings to Home.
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
      <p className="sgs-muted">Set a page's type to Slack and sign in there, and its workspace shows here.</p>
    </div>;
  }
  const words = find.trim().toLowerCase();
  const shown = (channels ?? []).filter(channel => (filter === 'ALL' || rule(channel.id).reach === filter) && channel.name.toLowerCase().includes(words));
  const apply = () => change(workspace.team, { channels: Object.fromEntries([...selected].map(id => [id, { reach: bulk, days: bulk === 'CATCH_UP' ? ['MONDAY'] as SlackGroupDay[] : [] }])) })
    .then(() => setSelected(now => new Set([...now].filter(id => !selected.has(id)))));
  const allShown = shown.length > 0 && shown.every(channel => selected.has(channel.id));
  return <div className="sgs">
    <Heading />
    <div className="sgs-body">
      <section className="sgs-workspaces" aria-label="Workspaces">
        <SaveState>{({ failure }) => <div className="sgs-row sgs-wrap"><h2>Workspaces</h2><span className="sgs-muted sgs-grow">{workspaces.length} signed in</span>
          <SaveButton variant="outline" size="sm" unsaved="Not checked." onClick={() => window.bridge.checkSlack().then(read)}><RotateCw size={14} aria-hidden="true" />Check now</SaveButton>{failure}
        </div>}</SaveState>
        <div className="sgs-box">
          {placed(workspaces, browser).map(section => <Fragment key={section.name}>
            {section.name !== null && <div className="sgs-place">{section.name}</div>}
            {section.workspaces.map(found => <SaveState key={found.team}>{({ mark, failure }) => <div className={`sgs-workspace${found.team === workspace.team ? ' is-on' : ''}`}>
              <button type="button" className="sgs-workspace__pick" onClick={() => setPicked(found.team)} aria-current={found.team === workspace.team}>
                <Tile name={found.name} />
                <span className="sgs-workspace__name">{found.name}</span>
                <span className="sgs-muted" title="Last checked">{found.checkedAt === null ? '' : relativeTime(found.checkedAt)}</span>
                <ChevronRight size={14} aria-hidden="true" className="sgs-muted" />
              </button>
              {found.live
                ? <span className="sgs-live"><Radio size={14} aria-hidden="true" />Live<span className="sgs-muted">· has a page</span></span>
                : <span className="sgs-schedule"><Segmented size="sm" label={`Check ${found.name} every`} value={String(found.everyMinutes)}
                  onChange={minutes => change(found.team, { everyMinutes: Number(minutes) })}
                  options={EVERY.map(minutes => ({ value: String(minutes), label: minutes === 0 ? 'Off' : `${minutes} min` }))} />{mark}</span>}
              {failure}
            </div>}</SaveState>)}
          </Fragment>)}
        </div>
        <p className="sgs-muted">A workspace with a Slack page is live. Others are checked on their schedule.</p>
      </section>
      <section className="sgs-detail" aria-label={workspace.name}>
        <div className="sgs-row"><Tile name={workspace.name} /><h2>{workspace.name}</h2>{channels !== null && <span className="sgs-muted">{channels.length} channels</span>}</div>
        <SaveState key={workspace.team}>{({ mark, failure }) => <div className="sgs-row sgs-wrap">
          <DmReach workspace={workspace} onChange={reach => change(workspace.team, reach)} />
          {mark}{failure}
        </div>}</SaveState>
        <div className="sgs-row sgs-wrap">
          <span>Team mentions</span>
          {workspace.mentions.length === 0 ? <span className="sgs-muted">None</span> : workspace.mentions.map(mention => <span key={mention.id} className="sgs-handle">@{mention.handle}</span>)}
          <span className="sgs-muted">From Slack · count as mentions of you</span>
        </div>
        <div className="sgs-row sgs-wrap">
          <label className="sgs-find"><Search size={14} aria-hidden="true" /><input value={find} placeholder="Find a channel" aria-label="Find a channel" onChange={event => setFind(event.target.value)} /></label>
          <div className="sgs-filters" data-tabs="page" data-size="sm" role="group" aria-label="Channels to show">
            {(['ALL', 'MENTIONS', 'EVERY_MESSAGE', 'CATCH_UP', 'OFF'] as Filter[]).map(option => <button key={option} type="button" aria-pressed={filter === option}
              onClick={() => setFilter(option)}>{option === 'ALL' ? 'All' : REACH[option]}{channels !== null && <span>{counts[option]}</span>}</button>)}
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
            <span className="sgs-grow" role="columnheader">Channel</span><span className="sgs-reach" role="columnheader">Reaches Home</span><span className="sgs-how" role="columnheader">How often</span>
          </div>
          {channels === null && (unlisted.error === null ? <div className="sgs-trow"><Loading className="p-0 text-xs">Reading the channels…</Loading></div> : <Unread {...unlisted} what="the channels" line />)}
          {shown.map(channel => <SaveState key={channel.id}>{({ mark, failure }) => <div role="row" className={`sgs-trow${selected.has(channel.id) ? ' is-on' : ''}`}>
            <input type="checkbox" aria-label={`Select ${channel.name}`} checked={selected.has(channel.id)}
              onChange={() => setSelected(set => { const next = new Set(set); if (next.has(channel.id)) next.delete(channel.id); else next.add(channel.id); return next; })} />
            <div className="sgs-grow" role="cell">
              <span className="sgs-row">{channel.private ? <Lock size={13} aria-label="Private" className="sgs-muted" /> : <Hash size={13} aria-hidden="true" className="sgs-muted" />}
                <span className="sgs-cut">{channel.name}</span></span>
              {failure}
            </div>
            <ChannelRule name={channel.name} rule={rule(channel.id)} workspace={workspace} mark={mark} onChange={next => change(workspace.team, { channels: { [channel.id]: next } })} />
          </div>}</SaveState>)}
        </div>
      </section>
    </div>
  </div>;
}
