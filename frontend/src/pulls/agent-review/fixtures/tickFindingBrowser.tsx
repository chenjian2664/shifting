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
import { flushSync } from 'react-dom';
import { assert, element, settle } from '../../../fixtures/harness';
import { createFixtureRoot } from '../../../fixtures/reactFixture';
import type { AgentReviewDto, ReviewFindingDto } from '../contracts';
import ReviewFindingCard, { type FindingActions } from '../ReviewFindingCard';
import { reviewDraftFixture, reviewFixture } from './review';
import '../../../css/base.css';
import '../../../css/tailwind.css';
import '../../../css/review-summary.css';

const NOTHING = async () => {};
let ticks = 0;
let host: HTMLElement;
let saved = Promise.resolve();

/** A comment that can join the user's review. Its tick box answers as soon as the draft does. */
function Card({ review, finding, busy }: { review: AgentReviewDto; finding: ReviewFindingDto; busy: boolean }) {
  const [mine, setMine] = useState(false), [working, setWorking] = useState(false);
  const draft = reviewDraftFixture({ repo: review.repo, items: !mine ? [] : [{ id: 'item', source: 'AGENT_FINDING', findingId: finding.id, findingRevision: finding.revision, commitId: finding.validatedHeadSha,
    path: finding.path ?? '', side: 'RIGHT', line: 2, startLine: null, body: finding.body, included: true, published: false, publication: null }] });
  const actions: FindingActions = { onAsk: NOTHING, onResolve: NOTHING, onReopen: NOTHING, onPostNow: NOTHING, onEditDraft: NOTHING,
    onAddToReview: async () => { ticks++; setWorking(true); await saved; setMine(true); setWorking(false); }, onRemoveFromReview: async () => { ticks++; setMine(false); } };
  return <ReviewFindingCard review={{ ...review, draft }} finding={finding} viewerLogin="jordan" viewerAvatarUrl={null} actions={actions} busy={busy || working} />;
}

export async function open(busy = false): Promise<{ x: number; y: number }> {
  ticks = 0;
  const finding = { ...reviewFixture().findings[0], path: 'src/Example.java', startLine: 2, endLine: 2, range: 'R2', excerpt: ['new code'] };
  const review = reviewFixture({ findings: [finding], messages: [] });
  const page = createFixtureRoot();
  document.body.replaceChildren(page.host);
  host = page.host;
  host.style.cssText = 'width: 640px; padding: 40px';
  flushSync(() => page.root.render(<Card review={review} finding={finding} busy={busy} />));
  await settle();
  const box = element('.fc__pick', host).getBoundingClientRect();
  assert(box.width === 16 && box.height === 16, `The drawn box must stay 16 px: ${box.width} × ${box.height}`);
  return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
}

/** Ticks it with the keyboard, and once more while the draft is slow to answer: whether the box keeps the keyboard meanwhile and after. */
export async function byKeyboard(): Promise<object> {
  await open();
  const answer = Promise.withResolvers<void>(), box = element<HTMLInputElement>('.fc__pick', host);
  saved = answer.promise;
  box.focus(); box.click(); await settle();
  const meanwhile = document.activeElement === box;
  box.click(); await settle();
  answer.resolve(); await settle();
  return { meanwhile, after: document.activeElement === box, ticks, ticked: box.checked };
}

export const state = () => {
  const box = element<HTMLInputElement>('.fc__pick', host), check = getComputedStyle(box, '::before');
  return { ticked: box.checked, ticks, open: element<HTMLDetailsElement>('.fc > details', host).open, over: box.matches(':hover'), height: element('.fc', host).offsetHeight,
    // Slate draws the check inside the box, over its line of text.
    checked: check.content === '""' && check.position === 'absolute' && check.width === '10px' && check.clipPath !== 'none' };
};
