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
import { useContext, useEffect, useState } from 'react';
import type { PullTicketDto } from '../types';
import { LayerCovered } from '../Zoom';
import { DETAIL_REFRESH_INTERVAL } from './usePullRequestDetail';

const NONE: PullTicketDto[] = [];
/** An answer holds what was saved. What Jira had to add comes a moment later. */
export const READ_BEHIND_MS = 5_000;

/** The Jira tickets behind a pull request with their new comments, asked for as the page opens, when it comes back from under another one, and each minute. */
export function useTicketNews(workspaceId: string | undefined, number: number): PullTicketDto[] {
  // Opening a ticket covers this page, and what the user has read there is no news any more.
  const covered = useContext(LayerCovered);
  const key = `${workspaceId ?? ''}#${number}`;
  const [read, setRead] = useState({ key, tickets: NONE });
  useEffect(() => {
    if (workspaceId === undefined || covered) return;
    let live = true;
    const ask = async (automatic: boolean) => {
      try {
        const tickets = await window.bridge.getPullTicketNews(workspaceId, number, automatic);
        if (live) setRead({ key, tickets });
      }
      catch { /* What was read before stays, and an older host has none. */ }
    };
    const again = () => {
      if (!document.hidden) void ask(true);
      timer = window.setTimeout(again, DETAIL_REFRESH_INTERVAL);
    };
    void ask(false);
    let timer = window.setTimeout(again, READ_BEHIND_MS);
    return () => { live = false; window.clearTimeout(timer); };
  }, [covered, key, number, workspaceId]);
  return read.key === key ? read.tickets : NONE;
}
