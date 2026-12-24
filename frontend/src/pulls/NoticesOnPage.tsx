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
import { useState, type ReactNode } from 'react';
import { FileDiff } from 'lucide-react';
import { Timeline as EventRail } from '@shifting/ui/slate';
import { ActionRow, RuleAsk, useAnswer } from '../assistant/Cards';
import { useReviewAnswers } from '../assistant/ReviewAnswers';
import { HeldDone, useNoticeHold } from '../assistant/SmallCard';
import { WaitingItem, withPeople } from '../home/HomeCard';
import { HoldContext, holdState, useHoldScope } from '../home/hold';
import { ANSWERS_NOTICE, type AppNotice } from '../notices/contracts';
import { useNotices } from '../notices/useNotices';
import { ruleCase } from '../rules/ruleWords';
import { useNow } from '../useNow';
import '../css/upfront.css';

type Box = (props: { notice: AppNotice }) => ReactNode;

/** The answers to its reviewers, in the box Home shows. */
const AnswersBox: Box = ({ notice }) => {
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
};

/** What Shifting asks about a rule right where the user did its job. */
const RuleBox: Box = ({ notice }) =>
  <section className="answers-page is-request"><RuleAsk notice={notice} onClear={() => void window.bridge.removeAppNotice(notice.id, true)} /></section>;

/** The box, or for a moment what its click did, since its notice is gone right after. */
function Held({ notice, waits, box: Box }: { notice: AppNotice; waits: boolean; box: Box }) {
  const { held, scope } = useNoticeHold(notice);
  const now = useNow(held?.phase === 'done');
  if (held?.phase === 'done') return holdState(held, now) === 'gone' ? null : <div className="answers-page"><HeldDone held={held} /></div>;
  return waits || scope.acting !== undefined ? <HoldContext.Provider value={scope}><Box notice={notice} /></HoldContext.Provider> : null;
}

/** The notice that waits, or the last one that did. */
function OnPage({ waiting, box }: { waiting: AppNotice | undefined; box: Box }) {
  const [last, setLast] = useState(waiting);
  if (waiting !== undefined && waiting !== last) setLast(waiting);
  const notice = waiting ?? last;
  return notice === undefined ? null : <Held key={notice.id} notice={notice} waits={waiting !== undefined} box={box} />;
}

/** What the user did here changes the pull request at once, so a question about a rule belongs on its page this long; after that it waits on Home. */
const JUST_MS = 60 * 60_000;

/** On a pull request's own page: the answers to its reviewers that wait for the user, and the question about a rule whose job they just did here. */
export function NoticesOnPage({ repo, number, updatedAt }: { repo: string; number: number; updatedAt: string | null }) {
  const key = `${repo}#${number}`.toLowerCase();
  const notices = useNotices();
  const moved = updatedAt !== null && Date.now() - Date.parse(updatedAt) < JUST_MS;
  return <>
    <OnPage waiting={notices.find(({ id, pullRequest }) => id.startsWith(ANSWERS_NOTICE) && pullRequest?.toLowerCase() === key)} box={AnswersBox} />
    <OnPage waiting={moved ? notices.find(notice => ruleCase(notice, key) !== undefined) : undefined} box={RuleBox} />
  </>;
}
