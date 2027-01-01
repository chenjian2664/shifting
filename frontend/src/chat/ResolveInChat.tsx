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
import { useEffect, useRef, useState } from 'react';
import { CircleAlert } from 'lucide-react';
import { pressedAway } from '@shifting/ui/usePopoverDismiss';
import { errorMessage } from '../errorMessage';
import type { GitHubReference } from '../githubReference';
import { threadRootId } from '../pulls/diffComments';
import { usePullRequestBridge } from '../pulls/PullRequestWorkspace';
import { ResolveButton } from '../pulls/ReviewThreadCard';
import { say } from '../said';
import type { PullRequestDetailDto, PullTimelinePayloadDto } from '../types';
import { useAsyncAction } from '../useAsyncAction';
import { readNow } from './previews';
import { isOpen, same, useYou } from './StartInChat';

/** Resolves a review thread for everyone, or takes that back. The repository goes by the name it has now, whatever a link calls it. */
export function useResolveThread() {
  const bridge = usePullRequestBridge();
  return async ({ repo, number }: PullRequestDetailDto, payload: PullTimelinePayloadDto, resolved: boolean): Promise<void> => {
    const root = threadRootId({ payload });
    if (root === null) throw new Error('GitHub doesn’t have this comment any more.');
    await bridge.setReviewThreadResolved(repo, number, root, resolved);
  };
}

/** How a comment's thread stands, and changing it. It says so once GitHub took it, and stays so until the pull request is read again. */
export function useResolve(reference: GitHubReference, detail: PullRequestDetailDto, payload: PullTimelinePayloadDto) {
  const resolveThread = useResolveThread();
  const { busy, error, run } = useAsyncAction();
  const [wanted, setWanted] = useState(false);
  const [took, setTook] = useState<{ payload: PullTimelinePayloadDto; resolved: boolean } | null>(null);
  const resolved = took?.payload === payload ? took.resolved : payload.resolved;
  const here = useRef(false);
  useEffect(() => {
    here.current = true;
    return () => { here.current = false; };
  }, []);
  const change = () => {
    // The button then means the other way, which the second press of a double click never asks for.
    pressedAway();
    setWanted(!resolved);
    void run(async () => {
      try { await resolveThread(detail, payload, !resolved); }
      catch (failure) {
        if (!here.current) say(`Couldn’t ${resolved ? 'unresolve' : 'resolve'} the comment on #${detail.number}. ${errorMessage(failure)}`);
        throw failure;
      }
      setTook({ payload, resolved: !resolved });
      // What it means for the merge, only GitHub knows.
      void readNow(reference).catch(() => undefined);
    });
  };
  return { resolved, busy, why: error === null || resolved === wanted ? null : `${resolved ? 'Still resolved' : 'Not resolved'}. ${error}`, change };
}

/** The button for it at the card's end, for whoever GitHub lets: who opened the pull request, and who can push there. Taking it back is rare, so that comes with the pointer or the keyboard. */
export function ResolveInChat({ detail, conversation, resolved, busy, why, change }: ReturnType<typeof useResolve> & { detail: PullRequestDetailDto; conversation: string }) {
  const you = useYou(conversation);
  if (!isOpen(detail) || !detail.viewerCanWrite && !same(you, detail.author)) return null;
  return <><ResolveButton resolved={resolved} variant="ghost" className="chat-resolve font-normal" pending={busy} onClick={change} />
    {why !== null && <span className="lrc__error chat-resolve__why" role="alert"><CircleAlert size={14} aria-hidden="true" />{why}</span>}</>;
}
