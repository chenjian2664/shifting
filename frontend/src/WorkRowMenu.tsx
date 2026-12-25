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
import { useCallback, useRef, type ReactNode } from 'react';
import { ExternalLink, Link } from 'lucide-react';
import { useMenu } from '@shifting/ui/useMenu';
import { copied, say } from './said';
import './css/top-bar.css';
import './css/running-tasks.css';

/** One choice in a work-list row's menu; `disabled` says why it is off. */
export type RowMenuItem = { label: string; icon: ReactNode; run: () => void; disabled?: string; destructive?: boolean } | 'separator';

/** An open row menu: what it is for, its choices, and the element it hangs from: the row's … or the row itself. */
export type OpenRowMenu = { label: string; items: RowMenuItem[]; anchor: HTMLElement };

/** Shows a box in the top layer, where the nav's scrolling list cannot cut it off, held under `anchor`. Lets go of it when the box goes. */
function holdUnder(box: HTMLElement, anchor: HTMLElement): () => void {
  anchor.style.setProperty('anchor-name', '--work-menu');
  box.showPopover();
  return () => {
    // Its picture stays where it stood while it leaves.
    const { offsetTop: top, offsetLeft: left } = box;
    box.style.inset = `${top}px auto auto ${left}px`;
    anchor.style.removeProperty('anchor-name');
  };
}

/** A menu held under `anchor`: a … button, whose own click closes the menu it opened, or the row itself. */
export function useMenuUnder(anchor: HTMLElement, onClose: () => void): (host: HTMLDivElement) => () => void {
  const menu = useMenu<HTMLDivElement>(event => { if (event.type !== 'pointerdown' || !anchor.matches('[aria-haspopup]') || !anchor.contains(event.target as Node)) onClose(); });
  return useCallback(host => {
    const letGo = holdUnder(host, anchor), close = menu(host);
    return () => { letGo(); close(); };
  }, [anchor, menu]);
}

/** A work-list row's menu, opened from its … or by right-click or Shift+F10 on the row. */
export function RowMenu({ menu, onClose }: { menu: OpenRowMenu | null; onClose: () => void }) {
  return menu !== null && <RowChoices key={menu.label} {...menu} onClose={onClose} />;
}

function RowChoices({ label, items, anchor, onClose }: OpenRowMenu & { onClose: () => void }) {
  return <div ref={useMenuUnder(anchor, onClose)} className="work-menu slate-menu" data-soft="menu" role="menu" aria-label={`${label} menu`} popover="manual">
    {items.map((item, index) => item === 'separator' ? <hr key={`separator-${index}`} className="slate-menu__line" />
      : <button key={item.label} type="button" role="menuitem" className={`slate-menu__item${item.destructive ? ' is-danger' : ''}`}
        aria-disabled={item.disabled !== undefined} title={item.disabled}
        onClick={item.disabled !== undefined ? undefined : () => { onClose(); item.run(); }}>{item.icon}{item.label}</button>)}
  </div>;
}

/** A new name, a task's unless `label` says otherwise, in a field over its row, opened from the row's menu. Enter or leaving the field saves; Escape keeps the old name. */
export function RenameField({ title, label = 'Task name', anchor, onRename, onClose }: { title: string; label?: string; anchor: HTMLElement; onRename: (title: string) => void; onClose: () => void }) {
  // Enter saves and closes the field, which blurs it; the flag keeps that from saving twice.
  const done = useRef(false);
  // A hidden field cannot take the focus, so it does once its box is shown.
  const field = useCallback((box: HTMLDivElement) => { const letGo = holdUnder(box, anchor); box.querySelector('input')?.focus(); return letGo; }, [anchor]);
  const finish = (value: string | null) => {
    if (done.current) return;
    done.current = true;
    onClose();
    const next = value?.trim() ?? '';
    if (next !== '' && next !== title) onRename(next);
  };
  return <div ref={field} className="work-rename" popover="manual">
    <input type="text" aria-label={label} defaultValue={title} onBlur={event => finish(event.currentTarget.value)}
      onKeyDown={event => {
        if (event.key !== 'Enter' && event.key !== 'Escape') return;
        event.preventDefault();
        finish(event.key === 'Enter' ? event.currentTarget.value : null);
        anchor.focus();
      }} />
  </div>;
}

/**
 * Open on the host and Copy link for an item whose address may only be known once it is asked for, such as a stored
 * pull request's. Nothing shows when there is no way to find one.
 */
export function linkItems(host: 'GitHub' | 'GitLab' | 'Jira', url: () => Promise<string | null>): RowMenuItem[] {
  const withLink = (use: (link: string) => unknown) => () => { void url().then(found => { if (found === null) say('No link found'); else void use(found); }); };
  return [
    { label: host === 'Jira' ? 'Open in Jira' : `Open on ${host}`, icon: <ExternalLink aria-hidden="true" />,
      run: withLink(link => window.bridge.openInAppBrowser(link, undefined, true)) },
    { label: 'Copy link', icon: <Link aria-hidden="true" />, run: withLink(link => copied(link)) },
  ];
}

/** The host a pull request or issue lives on, named the way its menu says it. */
export function hostOf(url: string | null): 'GitHub' | 'GitLab' {
  return url !== null && /gitlab/i.test(new URL(url).hostname) ? 'GitLab' : 'GitHub';
}

/** A stored pull request's address, read from what Shifting keeps, never from the host. */
export function storedPullUrl(repo: string, number: number, workspaceId?: string): () => Promise<string | null> {
  return () => window.bridge.findStoredPullRequest(repo, number, workspaceId).then(pr => pr?.htmlUrl ?? null, () => null);
}
