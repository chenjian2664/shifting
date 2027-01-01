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
import { useContext, useEffect, useRef, useSyncExternalStore, type RefObject } from 'react';
import { resolveGitHubReference, ZOOM_REFERENCE, type GitHubReference, type GitHubReferencePreview, type ZoomedReference } from '../githubReference';
import { pollVisible } from '../ide/pollVisible';
import { mergePullRequestDetailStatus } from '../pulls/usePullRequestDetail';
import type { DesktopGitHubViewer, PullRequestDetailDto } from '../types';
import { GITHUB_ACCOUNT_CHANGED } from '../teams/useTeams';
import { currentChat, onChatReset } from './chatStore';
import { itemKey } from './links';
import { keptMap } from '../home/keptMap';
import { createListeners } from '../listeners';
import { LayerCovered } from '../Zoom';

/** What a chat links is read again this often, and only while it's on screen. */
const REFRESH_MS = 2 * 60_000;
/** What can't be read, such as a repository you can't see, is asked for again only this often. */
const RETRY_MS = 20 * 60_000;
// ponytail: whole details, the last shown gone first; keep only what a card draws if they ever weigh.
const MOST_HELD = 60;

// Shared, so a card and its row in the side panel read once and always say the same. Null is what can't be read.
const held = new Map<string, GitHubReferencePreview | null>();
const asked = new Map<string, number>();
const { subscribe, notify } = createListeners();
let changes = 0;
let generation = 0;
let viewer: DesktopGitHubViewer | undefined;
let looking: Promise<DesktopGitHubViewer> | undefined;

function resetPreviews(): void {
  generation++;
  viewer = undefined;
  looking = undefined;
  held.clear();
  asked.clear();
  changes++;
  notify();
}

onChatReset(resetPreviews);
globalThis.window?.addEventListener?.(GITHUB_ACCOUNT_CHANGED, resetPreviews);

const currentViewer = () => viewer;
export const usePreviewViewer = () => useSyncExternalStore(subscribe, currentViewer, currentViewer);

async function identify(): Promise<DesktopGitHubViewer | undefined> {
  if (viewer !== undefined) return viewer;
  const session = generation;
  try {
    const account = await (looking ??= window.bridge.getDesktopGitHubViewer());
    if (session === generation) {
      viewer = account;
      return viewer;
    }
  }
  catch { /* Signed out or unavailable. A chat preview never falls back to another account. */ }
  finally { if (session === generation) looking = undefined; }
}

/** Which checks failed as this Mac last saw a pull request's fail, since when, and when all passed after it: GitHub itself only says how they stand now. */
const checksSeen = keptMap('shifting.chat-checks', 60, (value): value is { at: number; checks: string[]; passedAt?: number } =>
  typeof (value as { at?: unknown } | null)?.at === 'number' && Array.isArray((value as { checks?: unknown }).checks));

function checkKey(key: string): string | undefined {
  const { membership } = currentChat();
  if (membership !== undefined && viewer !== undefined) return `${membership} ${viewer.accountId} ${key}`;
}

export function seenChecks(key: string) {
  const scoped = checkKey(key);
  return scoped === undefined ? undefined : checksSeen.get(scoped);
}

function seeChecks(key: string, { checkRuns }: Pick<PullRequestDetailDto, 'checkRuns'>): void {
  const known = checksSeen.get(key);
  const failed = checkRuns.filter(({ category }) => category === 'failing');
  const at = Math.max(0, ...(failed.length > 0 ? failed : checkRuns).map(({ completedAt }) => Date.parse(completedAt ?? '') || 0));
  if (at === 0) return;
  if (failed.length > 0) {
    const checks = [...new Set(failed.flatMap(({ name }) => name ?? []))];
    const goesOn = known !== undefined && known.passedAt === undefined;
    if (!goesOn || known.checks.join('\n') !== checks.join('\n')) checksSeen.set(key, { at: goesOn ? known.at : at, checks });
  }
  else if (known !== undefined && known.passedAt === undefined && at > known.at && checkRuns.every(({ category }) => category !== 'pending' && category !== 'cancelled')) checksSeen.set(key, { ...known, passedAt: at });
}

function hold(key: string, next: GitHubReferencePreview | null): void {
  held.delete(key);
  held.set(key, next);
  const [oldest] = held.keys();
  if (held.size > MOST_HELD) {
    held.delete(oldest);
    asked.delete(oldest);
    asked.delete(`${oldest} comments`);
  }
  const scoped = checkKey(key);
  if (scoped !== undefined) {
    if (next?.kind === 'pull') seeChecks(scoped, next.detail);
    else checksSeen.delete(scoped);
  }
  changes++;
  notify();
}

/** Reads what Shifting has stored, then what changed on GitHub since; `comments` also brings review comments up to date. */
async function read(reference: GitHubReference, comments: boolean): Promise<void> {
  const key = itemKey(reference);
  const ask = comments ? `${key} comments` : key;
  const last = asked.get(ask);
  if (last !== undefined && Date.now() - last < (held.get(key) === null ? RETRY_MS : REFRESH_MS)) return;
  // The card, the panel and the log can all ask before the first read returns.
  const session = generation;
  asked.set(ask, Date.now());
  if (comments) asked.set(key, Date.now());
  const account = await identify();
  if (session !== generation) return;
  if (account === undefined) return hold(key, null);
  const route = { accountId: account.accountId };
  const stored = await resolveGitHubReference(reference, route);
  if (session !== generation) return;
  hold(key, stored);
  if (stored?.kind === 'pull') await refresh(reference, false, comments, account, session);
}

/** Reads a pull request from GitHub now, as after a merge; with `checksOnly`, just how far its checks are. */
export async function readNow(reference: GitHubReference, checksOnly = false): Promise<void> {
  const session = generation;
  const account = await identify();
  if (session === generation && account !== undefined) await refresh(reference, checksOnly, false, account, session);
}

async function refresh(reference: GitHubReference, checksOnly: boolean, comments: boolean, { accountId }: DesktopGitHubViewer, session: number): Promise<void> {
  const key = itemKey(reference);
  const { full, detail, status } = await window.bridge.refreshPullRequestDetailByRef(`${reference.owner}/${reference.repo}`, reference.number, checksOnly, comments, { accountId }, true)
    .catch((error: unknown) => {
      if (session === generation) hold(key, null);
      throw error;
    });
  if (session !== generation) return;
  if (!checksOnly) asked.set(key, Date.now());
  const known = held.get(key);
  if (full) hold(key, { kind: 'pull', detail });
  else if (known?.kind === 'pull') hold(key, { kind: 'pull', detail: mergePullRequestDetailStatus(known.detail, status) });
}

/** Keeps what's linked up to date while `element` is on screen. */
export function useReads(references: GitHubReference[], element: RefObject<HTMLElement | null>, comments = false): void {
  const session = useSyncExternalStore(subscribe, () => generation, () => generation);
  const latest = useRef(references);
  latest.current = references;
  const keys = references.map(itemKey).join(' ');
  useEffect(() => element.current === null || keys === '' ? undefined
    : pollVisible(async () => { await Promise.all(latest.current.map(reference => read(reference, comments).catch(() => undefined))); }, REFRESH_MS / 4, element.current),
  [keys, comments, element, session]);
}

/** A pull request opened over this page can be approved, resolved or merged there, so it's read again as that closes: first what Shifting has of it by then. */
export function useReadBack(): void {
  const covered = useContext(LayerCovered);
  const opened = useRef<GitHubReference | null>(null);
  useEffect(() => {
    if (covered) return undefined;
    const back = opened.current;
    opened.current = null;
    if (back !== null) {
      asked.delete(`${itemKey(back)} comments`);
      void read(back, true).catch(() => undefined);
    }
    const keep = (event: Event) => {
      const { detail: to } = event as CustomEvent<ZoomedReference>;
      if (to.kind !== 'pull') return;
      const [owner, repo] = to.repo.split('/');
      opened.current = { kind: 'pull', owner, repo, number: to.number, href: '' };
    };
    window.addEventListener(ZOOM_REFERENCE, keep);
    return () => window.removeEventListener(ZOOM_REFERENCE, keep);
  }, [covered]);
}

/** A linked pull request or issue, read while `element` is on screen: undefined until then, and null where it can't be. */
export function usePreview(reference: GitHubReference, element: RefObject<HTMLElement | null>, comments = false): GitHubReferencePreview | null | undefined {
  useReads([reference], element, comments);
  const get = () => held.get(itemKey(reference));
  return useSyncExternalStore(subscribe, get, get);
}

/** Draws again as any of them is read, for what depends on several. */
export function usePreviews(): (reference: GitHubReference) => GitHubReferencePreview | null | undefined {
  const get = () => changes;
  useSyncExternalStore(subscribe, get, get);
  return reference => held.get(itemKey(reference));
}
