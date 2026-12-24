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
import { ChevronDown, ChevronUp, CircleQuestionMark } from 'lucide-react';
import { eventTime, MoveUp } from '../home/HomeCard';
import { repoShort } from '../reviews/model';
import type { AgentRuleAskDto } from '../types';
import { ruleJob, type RuleWords } from './ruleWords';
import '../css/rule-question.css';

/** As many of the times it asks on as show at once. */
const SHOWN = 5;

/** What Shifting asks about a rule, in a plain box since nothing waits for the answer: the question, what a yes changes, the times it asks on, if any, and the answers. */
export default function RuleQuestion({ ask: { rule, cases }, words, children }: { ask: AgentRuleAskDto; words: RuleWords; children: ReactNode }) {
  const [seen, setSeen] = useState(false);
  const [all, setAll] = useState(false);
  const { icon: Icon } = ruleJob(rule);
  const Chevron = seen ? ChevronUp : ChevronDown;
  return (
    <section className="rule-ask" aria-label="A question about a rule">
      <p className="rule-ask__question"><CircleQuestionMark size={16} aria-hidden="true" />{words.question}</p>
      {words.change !== undefined && <MoveUp now={words.change.now} yes="From now on" then={words.change.then} />}
      {cases.length > 0 && <button type="button" className="rule-ask__did" aria-expanded={seen} onClick={() => setSeen(!seen)}>{words.did}<Chevron size={14} aria-hidden="true" /></button>}
      {seen && <ul className="rule-ask__cases" aria-label="The times it asks on">
        {cases.slice(0, all ? undefined : SHOWN).map(each => <li key={`${each.subject} ${each.occurredAt}`}>
          <Icon size={14} aria-hidden="true" />
          <span title={each.title}>{each.title} <small>{repoShort(each.subject).replace('#', ' #')}</small></span>
          <time dateTime={each.occurredAt}>{eventTime(each.occurredAt)}</time>
        </li>)}
        {!all && cases.length > SHOWN && <li><button type="button" onClick={() => setAll(true)}>{cases.length - SHOWN} more</button></li>}
      </ul>}
      {children}
    </section>
  );
}
