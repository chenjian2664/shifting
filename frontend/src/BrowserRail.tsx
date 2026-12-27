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
import { useEffect, useRef, useState, type DragEvent, type KeyboardEvent, type ReactNode } from 'react';
import { ArrowLeftRight, ChevronDown, ChevronRight, ChevronsLeft, ChevronsRight, EyeOff, Pencil, Pin, Plus, TriangleAlert, Volume2, VolumeX, X } from 'lucide-react';
import { afterMotion } from './afterMotion';
import { useFolds } from './useFolds';
import { useRenameDraft } from './renameDraft';
import type { InAppBrowserState, InAppBrowserTab } from './types';
import { GroupRow, type BrowserGroup } from './BrowserGroup';
import { PageIcon, SpaceTile } from './BrowserTiles';
import type { UsedThing } from './lastUsed';
import { WorkIcon } from './recent/WorkIcon';
import { host } from './webAddress';

type Props = {
  /** The browser, its spaces without the groups. */
  state: InAppBrowserState;
  /** Each group, as one row above the spaces; its pages show in the group, not in the column. */
  groups: BrowserGroup[];
  onOpenGroup: (groupId: string) => void;
  onGroupBeside: (groupId: string) => void;
  onGroupError: (message: string) => void;
  /** Popped out from its foot: the column shows its names over the page beside it, moving nothing. */
  peek: boolean;
  onPeek: (open: boolean) => void;
  error: string | null;
  /** What was used just before what is on screen, or null when there is nothing to go back to. */
  last: UsedThing | null;
  onOpenLast: (thing: UsedThing) => void;
  /** The app's places, above the pages. */
  places: ReactNode;
  /** The app's tools, below the pages. */
  tools: ReactNode;
  /** A new page in the given space, else in the last space used. */
  onNewPage: (spaceId?: string) => void;
  /** Closes every private page, which ends the private session. */
  onClosePrivate: () => void;
  onSelect: (id: string) => void;
  onPageMenu: (id: string) => void;
  onClose: (id: string) => void;
  onRename: (id: string, name: string) => void;
  /** Puts a page before another, or at the end of its group when `before` is null. */
  onMove: (id: string, before: string | null, pinned: boolean) => void;
  /** Moves a page dropped on a group into it, with its sign-in. */
  onMoveToGroup: (id: string, groupId: string) => void;
  onMute: (id: string, muted: boolean) => void;
};

/** The pointer rests on the foot's button this long before the names come. A press in the moment after that wanted them, not to put them away. */
const REST_MS = 150, OPENED_MS = 500;

/** Where a dragged page would land. Pages stay in their space, whose session holds their sign-ins. */
type Drop = { before: string | null; pinned: boolean; spaceId: string };

function PageRow({ tab, space, active, expanded, dropBefore, onSelect, onPageMenu, onClose, onRename, onMute, onKeyMove, drag }: {
  tab: InAppBrowserTab;
  /** The page's space, named in its tooltip when there is more than one. */
  space: string | null;
  active: boolean;
  expanded: boolean;
  dropBefore: boolean;
  onSelect: (id: string) => void;
  onPageMenu: (id: string) => void;
  onClose: (id: string) => void;
  onRename: (id: string, name: string) => void;
  onMute: (id: string, muted: boolean) => void;
  onKeyMove: (event: KeyboardEvent) => void;
  drag: { onDragStart: (event: DragEvent) => void; onDragEnd: () => void; onDragOver: (event: DragEvent) => void; onDrop: (event: DragEvent) => void };
}) {
  const label = tab.name ?? (tab.title || tab.url);
  const rename = useRenameDraft(label, name => onRename(tab.id, name));
  return (
    <div className={`browser-rail__row${active ? ' is-active' : ''}${tab.asleep ? ' is-asleep' : ''}${dropBefore ? ' is-drop-before' : ''}`}
      draggable={!rename.editing && !tab.private} {...drag}>
      {rename.editing
        ? <span className="browser-rail__page"><PageIcon tab={tab} /><input className="browser-rail__rename" {...rename.inputProps} aria-label="Page name" /></span>
        : <>
          <button type="button" className="browser-rail__page" onClick={() => onSelect(tab.id)} onKeyDown={onKeyMove}
            onContextMenu={event => { event.preventDefault(); onPageMenu(tab.id); }}
            data-tip={expanded ? undefined : label} title={`${label}\n${[space, host(tab.url), tab.pinned ? 'pinned' : null, tab.asleep ? 'sleeping' : null].filter(Boolean).join(' · ')}\nDrag or press ⌥↑ ⌥↓ to move`}
            aria-label={`${label}${tab.pinned ? ' (pinned)' : ''}${tab.asleep ? ', sleeping' : ''}`}
            aria-current={active ? 'page' : undefined}>
            <PageIcon tab={tab} />
            {expanded && <span className="browser-rail__label">{label}</span>}
          </button>
          {expanded && <button type="button" className="browser-rail__tool" onClick={rename.start}
            title="Rename this page" aria-label={`Rename ${label}`}><Pencil size={14} /></button>}
          {expanded && (!tab.pinned || active) && <button type="button" className="browser-rail__tool browser-rail__close" data-again="close-page" onClick={() => onClose(tab.id)}
            title={tab.pinned ? 'Minimize page and keep pin' : 'Close page'} aria-label={`${tab.pinned ? 'Minimize' : 'Close'} ${label}`}>
            <X size={14} aria-hidden="true" />
          </button>}
          {/* Last, so it keeps its place at the end of the row when the others come. */}
          {expanded && (tab.audible || tab.muted) && <button type="button" className="browser-rail__tool browser-rail__sound"
            onClick={() => onMute(tab.id, !tab.muted)} aria-pressed={tab.muted}
            title={tab.muted ? 'Unmute this page' : 'Mute this page'} aria-label={`${tab.muted ? 'Unmute' : 'Mute'} ${label}`}>
            {tab.muted ? <VolumeX size={14} /> : <Volume2 size={14} />}
          </button>}
        </>}
    </div>
  );
}

/** Always in the same spot: a click goes to what was used last, and the next click comes back. */
function LastUsed({ thing, expanded, onOpen }: { thing: UsedThing; expanded: boolean; onOpen: () => void }) {
  const name = thing.kind === 'work' ? thing.row.title : thing.tab.name ?? (thing.tab.title || thing.tab.url);
  return (
    <div className="browser-rail__last">
      <button type="button" className="browser-rail__page" onClick={onOpen} title={`${name}\nUsed last · ⌃Tab`} aria-label={`Switch to ${name}`}>
        {thing.kind === 'work' ? <span className="browser-rail__icon"><WorkIcon row={thing.row} /></span> : <PageIcon tab={thing.tab} />}
        {expanded && <span className="browser-rail__label">{name}</span>}
        <span className="browser-rail__swap"><ArrowLeftRight size={9} strokeWidth={3} aria-hidden="true" /></span>
      </button>
    </div>
  );
}

export default function BrowserRail({ state, groups, onOpenGroup, onGroupBeside, onGroupError, peek, onPeek, error, last, onOpenLast, places, tools, onNewPage, onClosePrivate, onSelect, onPageMenu, onClose, onRename, onMove, onMoveToGroup, onMute }: Props) {
  const [dragging, setDragging] = useState<string | null>(null);
  const rail = useRef<HTMLDivElement>(null);
  // The names are drawn until the column has closed over them.
  const [expanded, setExpanded] = useState(peek);
  if (peek && !expanded) setExpanded(true);
  useEffect(() => peek || !expanded ? undefined : afterMotion(rail.current, () => setExpanded(false)), [peek, expanded]);
  const peekButton = useRef<HTMLButtonElement>(null);
  const resting = useRef<number | undefined>(undefined), openedAt = useRef(-OPENED_MS), closing = useRef<number | undefined>(undefined);
  useEffect(() => () => { window.clearTimeout(resting.current); window.clearTimeout(closing.current); }, []);
  const [folded, fold] = useFolds('shifting.web-spaces-folded');
  const dragged = state.tabs.find(tab => tab.id === dragging);
  const draggedSpace = dragged?.spaceId ?? null;
  const [drop, setDrop] = useState<Drop | null>(null);
  const finish = () => { setDragging(null); setDrop(null); };
  const dropHere = (event: DragEvent, target: Drop) => {
    if (dragging === null || target.spaceId !== draggedSpace) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.type === 'drop') {
      onMove(dragging, target.before, target.pinned);
      finish();
    }
    else setDrop(current => current?.before === target.before && current.pinned === target.pinned && current.spaceId === target.spaceId ? current : target);
  };
  const groupDrop = (isPinned: boolean, spaceId: string) => ({
    onDragOver: (event: DragEvent) => dropHere(event, { before: null, pinned: isPinned, spaceId }),
    onDrop: (event: DragEvent) => dropHere(event, { before: null, pinned: isPinned, spaceId }),
  });
  const row = (tab: InAppBrowserTab, group: InAppBrowserTab[]) => {
    const index = group.indexOf(tab);
    // The lower half of a row drops after it, which is before the next page of its group.
    const target = (event: DragEvent): Drop => {
      const rect = event.currentTarget.getBoundingClientRect();
      const after = event.clientY > rect.top + rect.height / 2;
      return { before: after ? group[index + 1]?.id ?? null : tab.id, pinned: tab.pinned, spaceId: tab.spaceId };
    };
    const keyMove = (event: KeyboardEvent) => {
      if (tab.private || !event.altKey || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')) return;
      event.preventDefault();
      if (event.key === 'ArrowUp' && index > 0) onMove(tab.id, group[index - 1].id, tab.pinned);
      if (event.key === 'ArrowDown' && index < group.length - 1) onMove(tab.id, group[index + 2]?.id ?? null, tab.pinned);
    };
    return (
      <PageRow key={tab.id} tab={tab} space={tab.private ? 'Private' : state.spaces.length < 2 ? null : state.spaces.find(space => space.id === tab.spaceId)?.name ?? null}
        active={state.activeTabId === tab.id} expanded={expanded}
        dropBefore={dragging !== null && drop?.before === tab.id}
        onSelect={onSelect} onPageMenu={onPageMenu} onClose={onClose}
        onRename={onRename} onMute={onMute} onKeyMove={keyMove}
        drag={{
          onDragStart: event => { event.dataTransfer.effectAllowed = 'move'; event.dataTransfer.setData('text/plain', tab.url); setDragging(tab.id); },
          onDragEnd: finish,
          onDragOver: event => dropHere(event, target(event)),
          onDrop: event => dropHere(event, target(event)),
        }} />
    );
  };
  const endMark = (isPinned: boolean, spaceId: string) =>
    dragging !== null && drop?.before === null && drop.pinned === isPinned && drop.spaceId === spaceId ? ' is-drop-end' : '';
  const inGroups = new Set(groups.map(group => group.space.id));
  const shared = state.tabs.filter(tab => !tab.private && !inGroups.has(tab.spaceId));
  const activeGroup = groups.find(group => [...group.pages, ...group.loose].some(tab => tab.id === state.activeTabId))?.space.id ?? null;
  const privately = state.tabs.filter(tab => tab.private);
  const pages = (tabs: InAppBrowserTab[], spaceId: string, label: string) => {
    const pinned = tabs.filter(tab => tab.pinned);
    const unpinned = tabs.filter(tab => !tab.pinned);
    return <>
      {pinned.length > 0 && <div className={`browser-rail__group${endMark(true, spaceId)}`} role="group" aria-label={`${label}Pinned pages`} {...groupDrop(true, spaceId)}>
        {pinned.map(tab => row(tab, pinned))}
      </div>}
      {pinned.length === 0 && draggedSpace === spaceId && <div className={`browser-rail__pin-zone${endMark(true, spaceId)}`} {...groupDrop(true, spaceId)}>
        <Pin size={14} aria-hidden="true" />{expanded && <span>Drop here to pin</span>}
      </div>}
      {pinned.length > 0 && <hr />}
      {unpinned.length > 0 && <div className={`browser-rail__group${endMark(false, spaceId)}`} role="group" aria-label={`${label}Open pages`} {...groupDrop(false, spaceId)}>
        {unpinned.map(tab => row(tab, unpinned))}
      </div>}
    </>;
  };
  return <div id="browser-rail" ref={rail} data-tips="beside" className={`browser-rail${expanded ? ' is-expanded' : ''}${peek ? ' is-peek' : ''}`}
    onPointerEnter={() => window.clearTimeout(closing.current)}
    onPointerLeave={() => { if (peek) closing.current = window.setTimeout(() => onPeek(false), 200); }}
    onBlur={event => { if (peek && !event.currentTarget.contains(event.relatedTarget as Node | null)) onPeek(false); }}
    onKeyDown={event => {
      if (event.key !== 'Escape' || !peek) return;
      event.preventDefault();
      onPeek(false);
      peekButton.current?.focus();
    }}
    // Picking a place or a page while popped out goes there and puts the column back.
    onClickCapture={event => {
      if (peek && (event.target as Element).closest('.app-sidebar__item:not([aria-expanded]), .browser-rail__page:not(.group-row .browser-rail__page), .browser-rail__new')) onPeek(false);
    }}>
    {places}
    {last && <LastUsed thing={last} expanded={expanded} onOpen={() => onOpenLast(last)} />}
    <nav className="browser-rail__pages" aria-label="Web pages">
      {groups.length > 0 && <>
        <div className="browser-rail__group" role="group" aria-label="Groups">
          {groups.map(group => <GroupRow key={group.space.id} group={group} active={activeGroup === group.space.id} expanded={expanded}
            onOpen={() => onOpenGroup(group.space.id)} onBeside={() => onGroupBeside(group.space.id)} onError={onGroupError}
            onDropPage={dragged?.url && !dragged.private ? () => { onMoveToGroup(dragged.id, group.space.id); finish(); } : undefined} />)}
        </div>
        <hr />
      </>}
      {state.spaces.length < 2 ? pages(shared, state.spaces[0]?.id ?? '', '') : state.spaces.map(space => {
        const own = shared.filter(tab => tab.spaceId === space.id);
        const open = !folded.includes(space.id);
        return (
          <section key={space.id} className="browser-rail__space" aria-label={`${space.name} space`}>
            {/* Among the icons alone every tile opens something, so a space has one only where none of its pages shows. */}
            {(expanded || !open || own.length === 0) && <div className="browser-rail__space-head">
              <button type="button" className="browser-rail__space-fold" aria-expanded={open} onClick={() => fold(space.id)}
                title={`${open ? 'Fold' : 'Show'} ${space.name}: its pages share its sign-ins`}>
                <SpaceTile space={space} spaces={state.spaces} />
                {expanded && <span className="browser-rail__space-name">{space.name}</span>}
                {expanded && (open ? <ChevronDown size={12} aria-hidden="true" /> : <ChevronRight size={12} aria-hidden="true" />)}
                {expanded && own.length > 0 && <span className="browser-rail__space-count">{own.length}</span>}
              </button>
              {expanded && <button type="button" className="browser-rail__tool browser-rail__space-new" onClick={() => onNewPage(space.id)}
                title={`Open a new page in ${space.name}`} aria-label={`New page in ${space.name}`}><Plus size={14} /></button>}
            </div>}
            {/* A folded space still shows the page you are on. */}
            {pages(open ? own : own.filter(tab => tab.id === state.activeTabId), space.id, `${space.name}: `)}
          </section>
        );
      })}
      {privately.length > 0 && <section className="browser-rail__space browser-rail__private" aria-label="Private pages">
        <div className="browser-rail__space-head">
          <span className="browser-rail__space-fold" title="Private pages: their sign-ins and site data go when the last one closes">
            <EyeOff size={14} aria-hidden="true" />
            {expanded && <span className="browser-rail__space-name">Private</span>}
            {expanded && <span className="browser-rail__space-count">{privately.length}</span>}
          </span>
          {expanded && <button type="button" className="browser-rail__tool browser-rail__space-new" onClick={onClosePrivate}
            title="Close all private pages" aria-label="Close all private pages"><X size={14} /></button>}
        </div>
        <div className="browser-rail__group" role="group" aria-label="Private pages">{privately.map(tab => row(tab, privately))}</div>
      </section>}
      {expanded && shared.length === 0 && privately.length === 0 && groups.length === 0 && <p className="browser-rail__empty">Open a page, then pin it here.</p>}
    </nav>
    <button type="button" ref={peekButton} className="browser-rail__action browser-rail__peek" aria-label={peek ? 'Hide names' : 'Show names'} aria-expanded={peek}
      onPointerEnter={() => { resting.current = window.setTimeout(() => { openedAt.current = performance.now(); onPeek(true); }, REST_MS); }}
      onPointerLeave={() => window.clearTimeout(resting.current)}
      onClick={() => { window.clearTimeout(resting.current); onPeek(!peek || performance.now() - openedAt.current < OPENED_MS); }}>
      {peek ? <ChevronsLeft size={16} aria-hidden="true" /> : <ChevronsRight size={16} aria-hidden="true" />}
    </button>
    <button type="button" className="browser-rail__action browser-rail__new"
      onClick={() => onNewPage()} title="Open a new web page (⌘T)" aria-label="Open a new web page">
      <span className="browser-rail__icon"><Plus size={12} aria-hidden="true" /></span>{expanded && <span>New page</span>}
    </button>
    {error && <div className="browser-rail__error" role="alert" title={error}><TriangleAlert size={16} />{expanded && <span>{error}</span>}</div>}
    {tools}
  </div>;
}
