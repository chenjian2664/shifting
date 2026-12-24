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
import { useState } from 'react';
import { FileDiff } from 'lucide-react';
import { Timeline as EventRail } from '@shifting/ui/slate';
import { ActionRow, useAnswer } from '../assistant/Cards';
import { useReviewAnswers } from '../assistant/ReviewAnswers';
import { HeldDone, useNoticeHold } from '../assistant/SmallCard';
import { WaitingItem, withPeople } from '../home/HomeCard';
import { HoldContext, holdState, useHoldScope } from '../home/hold';
import { ANSWERS_NOTICE, type AppNotice } from '../notices/contracts';
import { useNotices } from '../notices/useNotices';
import { useNow } from '../useNow';
import '../css/upfront.css';

function Box({ notice }: { notice: AppNotice }) {
  const now = useNow(true);
  const answer = useAnswer(notice.id);
  const failed = useHoldScope()?.failed;
  const asked = useReviewAnswers(notice, { onOpen: () => void window.bridge.openAppNotice(notice.id), onClear: () => void window.bridge.removeAppNotice(notice.id, true) });
  const Icon = asked.icon;
  return (
    <section className="answers-page is-request" aria-label="Answers to your reviewers">
      <p className="decision-card__ask"><FileDiff size={16} className="decision-card__ask-icon is-needs" aria-hidden="true" /><span className="decision-card__ask-words">{withPeople(asked.said, asked.people)}</span></p>
      <EventRail className="decision-timeline">
        <WaitingItem icon={<Icon />} action={asked.question} since={asked.since} now={now}>
          <div className="request-body">{asked.body}
            {failed !== undefined && <p className="assistant-card__fail" role="alert">{failed}</p>}
            <div ref={answer.ref} className="decision-answer"><ActionRow {...asked.actions} /></div>
          </div>
        </WaitingItem>
      </EventRail>
    </section>
  );
}

/** The box, or for a moment what its click did, since its notice is gone right after. */
function Answers({ notice, waits }: { notice: AppNotice; waits: boolean }) {
  const { held, scope } = useNoticeHold(notice);
  const now = useNow(held?.phase === 'done');
  if (held?.phase === 'done') return holdState(held, now) === 'gone' ? null : <div className="answers-page"><HeldDone held={held} /></div>;
  return waits || scope.acting !== undefined ? <HoldContext.Provider value={scope}><Box notice={notice} /></HoldContext.Provider> : null;
}

/** On a pull request's own page: the answers to its reviewers that wait for the user, in the box Home shows. */
export function AnswersOnPage({ repo, number }: { repo: string; number: number }) {
  const key = `${repo}#${number}`.toLowerCase();
  const waiting = useNotices().find(notice => notice.id.startsWith(ANSWERS_NOTICE) && notice.pullRequest?.toLowerCase() === key);
  const [last, setLast] = useState(waiting);
  if (waiting !== undefined && waiting !== last) setLast(waiting);
  const notice = waiting ?? last;
  return notice === undefined ? null : <Answers key={notice.id} notice={notice} waits={waiting !== undefined} />;
}
