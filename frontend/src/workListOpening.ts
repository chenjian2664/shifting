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
import { zoomReference, type ZoomedReference } from './githubReference';
import { workspaceAgentTaskRoute, workspaceCherryPickRoute, workspaceLocationFromRoute, workspaceReviewTaskRoute } from './workspaces/model';

/** What can open as the page beside the work list. */
export type PageTarget = ZoomedReference;

/** App's one listener shows the target as the page, whatever is on screen; ZOOM_REFERENCE's goes by Settings. */
export const OPEN_AS_PAGE = 'shifting:open-as-page';

/** The route on screen was opened again: App closes what covers it. */
export const ROUTE_AGAIN = 'shifting:route-again';

/** Opens a route from a page that may stand over it. Setting the address it already has fires no hashchange, and would do nothing. */
export function openRoute(hash: string): void {
  if (window.location.hash === hash) window.dispatchEvent(new Event(ROUTE_AGAIN));
  else window.location.hash = hash;
}

/** The page a task, review or cherry-pick has in its workspace; null for anything else. */
export function taskPageRoute(target: ZoomedReference): string | null {
  switch (target.kind) {
    case 'task': return workspaceAgentTaskRoute(target.workspaceId, target.taskId);
    case 'review': return workspaceReviewTaskRoute(target.workspaceId, target.reviewId);
    case 'cherry-pick': return workspaceCherryPickRoute(target.workspaceId, target.executionId);
    default: return null;
  }
}

/**
 * A work-list row opens its item as the page, over the place you are in, so a row never moves you to another workspace. A task of the
 * workspace already open shows in its Tasks tab. A link, a comment or anything else opens through zoomReference.
 */
export function openFromWorkList(target: ZoomedReference): void {
  const route = taskPageRoute(target);
  const { hash } = window.location;
  if (route !== null && route !== hash && 'workspaceId' in target && workspaceLocationFromRoute(hash)?.workspaceId === target.workspaceId) window.location.hash = route;
  else openInPlace(target, true);
}

/** A pull request's page and its task's stand in for each other, so folding one side open reads as the same page. A card opens a card over it. */
export function openInPlace(target: PageTarget, asPage: boolean): void {
  if (asPage) window.dispatchEvent(new CustomEvent<PageTarget>(OPEN_AS_PAGE, { detail: target }));
  else zoomReference(target);
}
