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
import { Bookmark, Check, Clock, Columns2, Copy, Download, ExternalLink, EyeOff, FileText, Minus, PanelsTopLeft, Plus, Printer, RotateCcw, ScanLine, Search, Settings } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { useMenu } from '@shifting/ui/useMenu';
import { SpaceTile } from './BrowserTiles';
import { fitsType, PAGE_TYPES } from './browserGroups';
import type { BrowserSpace, InAppBrowserTab, PageType } from './types';
import { markdownLink } from './markdownLink';
import { copied } from './said';
import { zoomLabel } from './zoomSteps';

/** One row of a page or group menu; a disabled one can say why in its detail. */
export function MenuItem({ icon, label, detail, keys, disabled, onSelect }: { icon: ReactNode; label: ReactNode; detail?: string; keys?: string; disabled?: boolean; onSelect: () => void }) {
  return <button type="button" role="menuitem" className="slate-menu__item" disabled={disabled} onClick={onSelect}>
    <span className="slate-menu__icon" aria-hidden="true">{icon}</span>
    <span className="slate-menu__label">{label}{detail !== undefined && <span className="page-menu__detail">{detail}</span>}</span>
    {keys && <span className="slate-menu__note">{keys}</span>}
  </button>;
}

/** A page's type as menu rows, the current one checked; Slack only for a Slack address. */
export function TypeItems({ tab, run, onDone }: { tab: InAppBrowserTab; run: (action: Promise<void>) => void; onDone: () => void }) {
  const slack = fitsType('slack', tab.url);
  const pick = (type: PageType) => {
    onDone();
    if (type !== tab.type) run(window.bridge.setInAppPageType(tab.id, type));
  };
  return <>{(['plain', 'slack'] as const).map(type => <MenuItem key={type} label={PAGE_TYPES[type].label}
    icon={<Check size={14} style={{ visibility: tab.type === type ? 'visible' : 'hidden' }} />}
    detail={type === 'plain' ? 'Shown only' : slack ? 'Read for Home; never sleeps' : 'Only for a slack.com address'}
    disabled={type === 'slack' && !slack} onSelect={() => pick(type)} />)}</>;
}

/** The part of a page's menu that asks for its type. Only a Slack page has one to choose. */
export function TypeSection(props: Parameters<typeof TypeItems>[0]) {
  if (props.tab.type !== 'slack' && !fitsType('slack', props.tab.url)) return null;
  return <>
    <div className="slate-menu__heading" role="presentation">Type</div>
    <TypeItems {...props} />
    <hr className="slate-menu__line" />
  </>;
}

/** The page menu (⋯): actions for the page that don't need a toolbar button of their own. */
export default function PageMenu({ tab, spaces, run, onFind, onDownloads, onSettings, beside, besideFits, onBeside, attachTo, attachBlocked, onAttachPicture, onAttachText, onClose }: {
  tab: InAppBrowserTab;
  /** The task an attached page goes to, as the menu names it; null with no workspace to start one in. */
  attachTo: string | null;
  attachBlocked: string;
  onAttachPicture: () => void;
  onAttachText: () => void;
  spaces: BrowserSpace[];
  run: (action: Promise<void>) => void;
  onFind: () => void;
  onDownloads: () => void;
  onSettings: () => void;
  beside: boolean;
  besideFits: boolean;
  onBeside: (beside: boolean) => void;
  onClose: () => void;
}) {
  const web = tab.url !== '';
  // Each action closes the menu first, so the live page is back before it acts.
  const pick = (action: () => Promise<void> | void) => () => {
    onClose();
    run(Promise.resolve().then(action));
  };
  const others = spaces.length > 1 ? spaces.filter(space => tab.private || space.id !== tab.spaceId) : [];
  const [browsers, setBrowsers] = useState<{ name: string; path: string }[] | null>(null);
  useEffect(() => {
    let current = true;
    window.bridge.listOtherBrowsers().catch(() => []).then(found => { if (current) setBrowsers(found); });
    return () => { current = false; };
  }, []);
  return <div ref={useMenu(onClose, true)} className="page-menu slate-menu" data-soft="menu" role="menu" aria-label="Page menu">
    <MenuItem icon={<Copy size={14} />} label="Copy link" keys="⇧⌘C" disabled={!web} onSelect={pick(() => void copied(tab.url))} />
    <MenuItem icon={<FileText size={14} />} label="Copy as Markdown link" disabled={!web}
      onSelect={pick(() => void copied(markdownLink(tab.name ?? tab.title, tab.url), 'Markdown link copied'))} />
    <hr className="slate-menu__line" />
    <div className="page-menu__zoom" role="group" aria-label="Zoom">
      <span className="slate-menu__label">Zoom</span>
      <button type="button" role="menuitem" className="page-menu__step" aria-label="Zoom out" title="Zoom out (⌘−)" disabled={!web}
        onClick={() => run(window.bridge.zoomInAppPage(tab.id, 'out'))}><Minus size={14} /></button>
      <span className="page-menu__level" aria-live="polite">{zoomLabel(tab.zoom)}</span>
      <button type="button" role="menuitem" className="page-menu__step" aria-label="Zoom in" title="Zoom in (⌘+)" disabled={!web}
        onClick={() => run(window.bridge.zoomInAppPage(tab.id, 'in'))}><Plus size={14} /></button>
    </div>
    <MenuItem icon={<Search size={14} />} label="Find in page" keys="⌘F" disabled={!web} onSelect={() => { onClose(); onFind(); }} />
    <MenuItem icon={<Printer size={14} />} label="Print…" keys="⌘P" disabled={!web} onSelect={pick(() => window.bridge.printInAppPage(tab.id))} />
    <hr className="slate-menu__line" />
    {web && !tab.private && <TypeSection tab={tab} run={run} onDone={onClose} />}
    <MenuItem icon={<ScanLine size={14} />} label="Attach picture to a task…" detail={attachTo === null ? attachBlocked : `To ${attachTo}`}
      disabled={!web || attachTo === null} onSelect={() => { onClose(); onAttachPicture(); }} />
    <MenuItem icon={<FileText size={14} />} label="Attach page text to a task" detail={attachTo === null ? attachBlocked : `To ${attachTo}`}
      disabled={!web || attachTo === null} onSelect={() => { onClose(); onAttachText(); }} />
    <MenuItem icon={<PanelsTopLeft size={14} />} label="Pop out" disabled={!web || tab.private} onSelect={pick(() => window.bridge.inAppPopOut(tab.id))} />
    <MenuItem icon={<Columns2 size={14} />} label={beside ? 'Show over the app' : 'Show beside the app'} disabled={!beside && !besideFits}
      onSelect={pick(() => onBeside(!beside))} />
    {others.map(space => <MenuItem key={space.id} icon={<SpaceTile space={space} spaces={spaces} />} label={`Open in ${space.name}`} disabled={!web}
      onSelect={pick(() => window.bridge.openInAppBrowser(tab.url, space.id, true))} />)}
    {browsers !== null && browsers.length > 0 && <div className="slate-menu__heading" role="presentation">Open in another browser</div>}
    {browsers?.map(browser => <MenuItem key={browser.path} icon={<ExternalLink size={14} />} label={browser.name} disabled={!web}
      onSelect={pick(() => window.bridge.openInOtherBrowser(tab.url, browser.path))} />)}
    {browsers?.length === 0 && <MenuItem icon={<ExternalLink size={14} />} label="Open in default browser" disabled={!web}
      onSelect={pick(() => window.bridge.openExternal(tab.url))} />}
    <hr className="slate-menu__line" />
    <MenuItem icon={<EyeOff size={14} />} label="New private page" keys="⇧⌘P" onSelect={pick(() => window.bridge.newPrivateInAppBrowserPage())} />
    <MenuItem icon={<RotateCcw size={14} />} label="Reopen closed page" keys="⇧⌘T" onSelect={pick(() => window.bridge.reopenClosedInAppPage())} />
    <MenuItem icon={<Clock size={14} />} label="History" keys="⌘Y" onSelect={pick(() => window.bridge.openInAppHistory())} />
    <MenuItem icon={<Bookmark size={14} />} label="Bookmarks" keys="⌥⌘B" onSelect={pick(() => window.bridge.openInAppBookmarks())} />
    <MenuItem icon={<Download size={14} />} label="Downloads" onSelect={() => { onClose(); onDownloads(); }} />
    <MenuItem icon={<Settings size={14} />} label="Browser settings" onSelect={() => { onClose(); onSettings(); }} />
  </div>;
}
