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
import { Check, ChevronDown, Clock, Globe, Lock, Plus, TriangleAlert } from 'lucide-react';
import { useRef, useState, type ReactNode } from 'react';
import { Button, Failure, SegmentedControl, Textarea, WaitButton, WorkStatus } from '@shifting/ui/slate';
import { plural } from '@shifting/ui/displayText';
import { pressedAway } from '@shifting/ui/usePopoverDismiss';
import { zoomReference } from '../githubReference';
import type { BackportChainViewDto } from '../types';
import { useAsyncAction } from '../useAsyncAction';
import { usePolled } from '../usePolled';
import { DetailSection, DetailTool } from './DetailSection';
import type { BackportAsk, BackportCause, BackportQuestion, EarlyBackportDto, EarlyBackportOffer, EarlyBackportPage } from './earlyBackports';
import { leftOnTab, pullName } from './leftOnTab';
import { PullRequestStateIcon } from './PullRequestStateIcon';
import '../css/early-backport.css';

const NOTHING: EarlyBackportPage & { chains: BackportChainViewDto[] } = { backports: [], destinations: [], chains: [] };
const short = (repository: string) => repository.slice(repository.lastIndexOf('/') + 1);

/** The backports a pull request is part of, before its merge and after it. */
export function useBackports(workspaceId: string | undefined, number: number | undefined) {
  return usePolled(`${workspaceId ?? ''} ${number ?? ''} backports`, async () => {
    if (workspaceId === undefined || number === undefined) return NOTHING;
    const page = await window.bridge.getEarlyBackports(workspaceId, number);
    // Only a repository that another one is a fork of has chains to look for.
    const chains = page.destinations.length === 0 ? [] : await window.bridge.getBackportChains(workspaceId);
    return { ...page, chains: chains.filter(({ chain }) => chain.source.workspaceId === workspaceId && chain.sourcePullRequest?.number === number && chain.state !== 'STOPPED') };
  });
}

/** The forms that a task put in its conversation. */
export function useBackportOffers(workspaceId: string | undefined, taskId: string | undefined): EarlyBackportOffer[] {
  return usePolled(`${taskId ?? ''} backport offers`, async () => workspaceId === undefined || taskId === undefined ? [] : window.bridge.getEarlyBackportOffers(workspaceId, taskId)).value ?? [];
}

/** The one that copies another pull request into this one. */
export const copyOf = (page: EarlyBackportPage | null): EarlyBackportDto | null => page?.backports.find(each => !each.source) ?? null;

type Line = { icon: ReactNode; says: string; needs?: boolean };
const running = <WorkStatus status="running" />, needs = <TriangleAlert className="is-needed" aria-hidden="true" />, waits = <Clock aria-hidden="true" />;

/** How the copy stands, as the copied pull request's own page tells it. */
function sourceLine(backport: EarlyBackportDto): Line {
  const { state, reason, work, open, merged, draft, pullRequest } = backport;
  const pull = pullRequest === null ? waits : <PullRequestStateIcon pullRequest={{ state: 'open', draft: draft ?? false }} size={16} />;
  if (state === 'STOPPED') return { icon: pull, says: reason ?? 'Stopped' };
  if (work === 'NEEDS_YOU') return { icon: needs, says: 'Needs you', needs: true };
  if (reason !== null) return { icon: needs, says: reason, needs: true };
  if (work === 'CHECKING') return { icon: running, says: merged ? 'Copying the merged commits' : 'Copying it and checking what it breaks' };
  if (open > 0) return { icon: needs, says: `${plural(open, 'change')} to ask for here`, needs: true };
  if (work === 'WORKING') return { icon: running, says: 'Fixing what broke there' };
  if (backport.waitsForAnswer) return { icon: waits, says: 'Waits for new commits here' };
  if (pullRequest === null) return { icon: waits, says: 'No pull request yet' };
  return { icon: pull, says: draft === true ? merged ? 'Draft · has the merged commits' : 'Draft until this one merges' : 'Ready for review' };
}

/** What the copied pull request breaks here, on one line however much that is. */
function targetLine(backport: EarlyBackportDto): Line & { name: string } {
  const { number, work, check, open, asked, waitsForAnswer, reason } = backport, causes = check?.causes ?? [], files = new Set(causes.flatMap(cause => cause.files)).size;
  const counted = `${plural(causes.length, 'change')} ${causes.length === 1 ? 'breaks' : 'break'} ${plural(files, 'file')}`;
  if (work === 'NEEDS_YOU') return { icon: needs, name: 'Its task needs you', says: 'Open the task to answer', needs: true };
  if (reason !== null && backport.state === 'ACTIVE') return { icon: needs, name: `Couldn’t follow #${number}`, says: reason, needs: true };
  if (check === null || !check.current) return { icon: work === 'RESTING' ? waits : running, name: `Checking what #${number} breaks`, says: work === 'RESTING' ? 'Not checked yet' : 'Every use, before anything is asked' };
  if (causes.length === 0) return { icon: <Check aria-hidden="true" />, name: asked.length > 0 ? `#${number} has the changes now` : `#${number} breaks nothing here`, says: 'Every use was checked' };
  if (open > 0) return { icon: needs, name: counted, says: `${open} to ask #${number} for`, needs: true };
  return { icon: waitsForAnswer ? waits : work === 'WORKING' ? running : <Check aria-hidden="true" />, name: counted, says: waitsForAnswer ? `Asked #${number} for ${plural(asked.length, 'change')}` : 'Fixed here' };
}

function Row({ icon, name, says, needs: wanted, onOpen }: Line & { name: string; onOpen: () => void }) {
  return <button type="button" className="pull-details__row is-tall" title={says} onClick={onOpen}><span className="pull-details__state">{icon}</span>
    <span className="pull-details__name">{name}<small className={wanted ? 'is-needed' : undefined}>{says}</small></span></button>;
}

/**
 * The pull request's backports, in its details. Only the user sees them. `onOpenList` shows what breaks on the page itself; without it the pull
 * request opens on its own page there.
 */
export function PullBackport({ repo, number, open, workspaceId, onOpenList }: { repo: string; number: number; open: boolean; workspaceId: string; onOpenList?: () => void }) {
  const { value, changed } = useBackports(workspaceId, number);
  const [starting, setStarting] = useState(false);
  const { error, run } = useAsyncAction();
  const page = value ?? NOTHING, copy = copyOf(page), going = page.backports.filter(each => each.source);
  const canStart = open && page.destinations.length > 0;
  if (copy === null && going.length === 0 && page.chains.length === 0 && !canStart) return null;
  const stop = copy ?? going.find(each => each.state === 'ACTIVE');
  const none = copy === null && going.length === 0 && page.chains.length === 0 && !starting;
  const showList = () => {
    if (onOpenList !== undefined) return onOpenList();
    leftOnTab.set(pullName(repo, number), 'backport');
    zoomReference({ kind: 'pull', repo, number, workspaceId });
  };
  return <DetailSection title="Backport" onlyYou none={none && 'None'} tools={<>
    {stop?.state === 'ACTIVE' && !starting && <WaitButton variant="ghost" size="sm" className="pull-backport__stop" title="Stop following. The branch and its pull request stay."
      onClick={() => run(async () => { await window.bridge.stopEarlyBackport(workspaceId, stop.id); await changed(); })}>Stop</WaitButton>}
    {copy === null && canStart && <DetailTool label="Backport this pull request" icon={Plus} aria-expanded={starting} onClick={() => setStarting(value => !value)} />}
  </>}>
    {going.map(each => <Row key={each.id} {...sourceLine(each)} name={`${short(each.targetRepository)}${each.pullRequest === null ? '' : ` #${each.pullRequest}`}`}
      onOpen={() => {
        if (each.pullRequest === null) return zoomReference({ kind: 'task', workspaceId: each.targetWorkspaceId, taskId: each.targetTaskId });
        if (each.open > 0) leftOnTab.set(pullName(each.targetRepository, each.pullRequest), 'backport');
        zoomReference({ kind: 'pull', repo: each.targetRepository, number: each.pullRequest, workspaceId: each.targetWorkspaceId });
      }} />)}
    {page.chains.flatMap(({ chain }) => chain.hops.map(hop => ({ hop, merged: chain.sourceMerged }))).map(({ hop, merged }) => <Row key={hop.route.workspaceId}
      icon={hop.pullRequest === null ? waits : <PullRequestStateIcon pullRequest={{ state: hop.completed ? 'merged' : 'open', draft: false }} size={16} />}
      name={`${hop.route.repository.repo}${hop.pullRequest === null ? '' : ` #${hop.pullRequest.number}`}`} says={hop.completed ? 'Done' : hop.pullRequest !== null ? 'Open' : merged ? 'Copying' : `Starts when #${number} merges`}
      onOpen={() => hop.pullRequest === null ? undefined : zoomReference({ kind: 'pull', repo: `${hop.pullRequest.owner}/${hop.pullRequest.repo}`, number: hop.pullRequest.number, workspaceId: hop.route.workspaceId })} />)}
    {copy !== null && <><Row icon={<PullRequestStateIcon pullRequest={{ state: copy.merged ? 'merged' : 'open', draft: false }} size={16} />} name={`${short(copy.sourceRepository)} #${copy.number}`}
      says={copy.merged ? 'Merged' : copy.state === 'STOPPED' ? copy.reason ?? 'Not followed any more' : 'Open · this stays a draft until it merges'}
      onOpen={() => zoomReference({ kind: 'pull', repo: copy.sourceRepository, number: copy.number, workspaceId: copy.sourceWorkspaceId })} />
      <Row {...targetLine(copy)} onOpen={() => copy.work === 'NEEDS_YOU' ? zoomReference({ kind: 'task', workspaceId: copy.targetWorkspaceId, taskId: copy.targetTaskId }) : showList()} /></>}
    {starting && <BackportForm workspaceId={workspaceId} number={number} destinations={page.destinations} onClose={() => { pressedAway(); setStarting(false); }} onStarted={changed} />}
    {error !== null && <div className="pull-details__error" role="alert">{error}</div>}
  </DetailSection>;
}

/** Where a backport goes and when it starts. Nothing starts before Start. */
export function BackportForm({ workspaceId, number, destinations, first, onClose, onStarted }: {
  workspaceId: string; number: number; destinations: EarlyBackportPage['destinations'];
  /** The repository the user named. */ first?: string | null;
  onClose?: () => void; onStarted: () => Promise<unknown>;
}) {
  const [into, setInto] = useState(first ?? destinations[0]?.workspaceId ?? '');
  const [when, setWhen] = useState<'now' | 'merged'>('now');
  const { busy, error, run } = useAsyncAction();
  const start = () => run(async () => {
    if (when === 'now') await window.bridge.startEarlyBackport(workspaceId, number, into);
    else await window.bridge.startBackportChain(workspaceId, { sourceWorkspaceId: workspaceId, number, destinations: [into], sourceHops: [-1] });
    await onStarted();
    onClose?.();
  });
  return <form className="pull-step__form" aria-label="Backport" onSubmit={event => { event.preventDefault(); if (!busy) void start(); }}
    onKeyDown={event => { if (event.key === 'Escape' && onClose !== undefined && !busy) { event.stopPropagation(); onClose(); } }}>
    <label className="pull-step__field"><span>Into</span><select value={into} disabled={busy} onChange={event => setInto(event.target.value)}>
      {destinations.map(each => <option key={each.workspaceId} value={each.workspaceId}>{each.repository}</option>)}</select></label>
    <div className="pull-step__field"><span>When</span>
      <SegmentedControl aria-label="When" className="pull-step__when" value={when} onValueChange={setWhen}
        options={[{ value: 'now', label: 'Now', disabled: busy }, { value: 'merged', label: 'After the merge', disabled: busy }]} />
      <span>{when === 'now' ? 'Opens a draft there with the commits as they are, so its CI runs beside this one. Copies again when they change, and once more after the merge.'
        : 'Waits, then copies what was merged.'}</span></div>
    {error !== null && <div className="pull-details__error" role="alert">{error}</div>}
    <footer><Button size="sm" type="submit" pending={busy} disabled={into === ''}>Start</Button>
      {onClose !== undefined && <Button variant="ghost" size="sm" type="button" disabled={busy} onClick={onClose}>Cancel</Button>}</footer>
  </form>;
}

type Pick = BackportAsk | 'OWN' | 'HERE';
/** What the user chose for a list and has not sent, until it is or the list is another one. */
const unsent = new Map<string, { picks: Record<string, Pick>; words: string }>();

/** Everything the copied pull request breaks here, by the public change that causes it, and the one message that can go there. */
export function BackportList({ backport, onChanged }: { backport: EarlyBackportDto; onChanged: () => Promise<unknown> }) {
  const { number, check, work } = backport, key = `${backport.id} ${check?.head ?? ''}`;
  const [, draw] = useState(0);
  const kept = unsent.get(key) ?? { picks: {}, words: '' };
  const keep = (next: Partial<typeof kept>) => { unsent.set(key, { ...kept, ...next }); draw(count => count + 1); };
  const { error, run } = useAsyncAction();
  const words = useRef<HTMLTextAreaElement>(null);
  if (check === null || !check.current) {
    return <div className="backport-list">{work === 'RESTING' || work === 'NEEDS_YOU' ? <p className="backport-list__note">The task has not told yet what #{number} breaks here.</p>
      : <div className="backport-list__wait"><WorkStatus status="running" />Checking every use of what #{number} changed</div>}</div>;
  }
  if (check.causes.length === 0) {
    return <div className="backport-list"><h2>{backport.asked.length > 0 ? `#${number} has the changes now` : `#${number} breaks nothing here`}</h2>
      <p className="backport-list__note">Every use was checked and everything was compiled.{check.own > 0 && ` ${plural(check.own, 'fix', 'fixes')} touch only what the public code does not have, and stay here.`}</p></div>;
  }
  const pickOf = (cause: BackportCause): Pick => kept.picks[cause.id] ?? (cause.suggested ? cause.ask : 'HERE');
  const files = new Set(check.causes.flatMap(cause => cause.files)).size;
  const chosen = check.causes.flatMap(cause => {
    const pick = pickOf(cause);
    return pick === 'HERE' || pick === 'OWN' ? [] : [{ cause: cause.id, ask: pick, sentence: cause.choices.find(each => each.ask === pick)?.sentence ?? '' }];
  });
  const own = check.causes.some(cause => pickOf(cause) === 'OWN');
  const decided = backport.waitsForAnswer || (backport.open === 0 && check.causes.some(cause => cause.suggested));
  const send = (question: BackportQuestion) => run(async () => {
    await window.bridge.askEarlyBackport(backport.targetWorkspaceId, backport.id, question);
    unsent.delete(key);
    await onChanged();
  });
  const nothing = chosen.length === 0 && !(own && kept.words.trim() !== '');
  return <div className="backport-list">
    <h2>{plural(check.causes.length, 'change')} in #{number} {check.causes.length === 1 ? 'breaks' : 'break'} {plural(files, 'file')} here</h2>
    <p className="backport-list__note">Every use was checked and everything was compiled before this list. What the tests find later is added.</p>
    <ul className="backport-list__causes">{check.causes.map(cause => <Cause key={cause.id} cause={cause} number={number} pick={pickOf(cause)} fixed={decided || backport.merged || backport.state === 'STOPPED'}
      onPick={pick => { keep({ picks: { ...kept.picks, [cause.id]: pick } }); if (pick === 'OWN') requestAnimationFrame(() => words.current?.focus()); }} />)}
      {check.own > 0 && <li className="backport-cause is-own"><Lock aria-hidden="true" /><span>{plural(check.own, 'other fix', 'other fixes')} {check.own === 1 ? 'stays' : 'stay'} here
        <small>They touch only what the public code does not have.</small></span></li>}</ul>
    {backport.waitsForAnswer ? <div className="backport-send"><small>#{number}’s task has this from you</small><ul>{backport.asked.map(line => <li key={line}>{line}</li>)}</ul>
      <small>Its new commits are copied here. Then every use is checked again, and fixes that are not needed any more are taken out.</small></div>
      : decided || backport.merged || backport.state === 'STOPPED' ? <p className="backport-list__note">Everything is fixed here. #{number} hears nothing.</p>
        : <div className="backport-send"><small>All that #{number}’s task gets</small>
          {nothing && !own ? <p>Nothing. Everything is fixed here.</p> : <ul>{chosen.map(each => <li key={each.cause}>{each.sentence}</li>)}</ul>}
          {own && <Textarea ref={words} rows={3} maxLength={2000} aria-label={`Your words for #${number}`} placeholder="In your own words, without a name from this repository" value={kept.words} onChange={event => keep({ words: event.target.value })} />}
          {!nothing && <small className="backport-send__check">{own ? 'Your words are checked before they go: a name that is not in the public code stops them.' : <><Check aria-hidden="true" />Every name in it is in #{number}’s public code</>}</small>}
          {error !== null && <div className="pull-details__error" role="alert">{error}</div>}
          <footer>{nothing ? <WaitButton variant="outline" size="sm" disabled={own} onClick={() => send({ head: check.head, picks: [], words: null })}>Ask nothing</WaitButton>
            : <WaitButton size="sm" onClick={() => send({ head: check.head, picks: chosen.map(({ cause, ask }) => ({ cause, ask })), words: own ? kept.words.trim() : null })}>Send to #{number}</WaitButton>}
            {!nothing && <small>One message. The rest is fixed here by itself.</small>}</footer></div>}
  </div>;
}

function Cause({ cause, number, pick, fixed, onPick }: { cause: BackportCause; number: number; pick: Pick; /** Decided already. */ fixed: boolean; onPick: (pick: Pick) => void }) {
  const [open, setOpen] = useState(false);
  return <li className="backport-cause">
    <Globe aria-hidden="true" />
    <span><code>{cause.name}</code><small>{cause.what}</small>
      <button type="button" className="backport-cause__files" aria-expanded={open} onClick={() => setOpen(value => !value)}><Lock aria-hidden="true" />Used in {plural(cause.files.length, 'file')} here<ChevronDown aria-hidden="true" /></button>
      {open && <ul>{cause.files.map(file => <li key={file} title={file}>{file}</li>)}</ul>}
      {!fixed && pick !== 'HERE' && <select aria-label={`What to ask for ${cause.name}`} value={pick} onChange={event => onPick(event.target.value as Pick)}>
        {cause.choices.map(each => <option key={each.ask} value={each.ask}>{each.sentence}</option>)}<option value="OWN">In my own words…</option></select>}</span>
    {!fixed && <SegmentedControl size="sm" aria-label={`Where to change ${cause.name}`} value={pick === 'HERE' ? 'here' : 'ask'} onValueChange={value => onPick(value === 'here' ? 'HERE' : cause.ask)}
      options={[{ value: 'ask', label: `Ask #${number}` }, { value: 'here', label: 'Fix here' }]} />}
  </li>;
}

/** The form that the pull request's own task put in its conversation, until its backport is there. */
export function OfferedBackport({ workspaceId, number, first }: { workspaceId: string; number: number; first: string | null }) {
  const { value, error, reload, changed } = useBackports(workspaceId, number);
  if (value === null) return error === null ? null : <Failure line title="Couldn’t load the backport form" why={error} onRetry={reload} />;
  const started = value.backports.some(each => each.source && each.state === 'ACTIVE') || value.chains.length > 0;
  return <section className="backport-offer" aria-label={`Backport #${number}`}><h3>Backport #{number}</h3>
    {started ? <p>It is under way. The pull request’s details show how it goes.</p>
      : value.destinations.length === 0 ? <p>No repository is linked as a Fork of this one any more.</p>
        : <BackportForm workspaceId={workspaceId} number={number} destinations={value.destinations} first={first} onStarted={changed} />}</section>;
}
