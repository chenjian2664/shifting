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

import type { LucideIcon } from 'lucide-react';
import type { ComponentType, ReactNode, SVGProps } from 'react';

export type ReviewRequestTarget =
  | { kind: 'card'; runId: string; cardId: string }
  | { kind: 'finding'; runId?: string; findingId: string }
  | { kind: 'local'; threadId: string };
export type ReviewCardFocus = { target: ReviewRequestTarget; token: number };

/** Who asked the agent: the user, a rule of theirs, the Assistant for them, another task, or Shifting as the task's next step. */
export type Asker = 'you' | 'rule' | 'assistant' | 'task' | 'shifting';

/** Something the agent was given to read: where it stands, such as a line of a file, and what it says. */
export type InstructionItem = { at?: string; text?: string };
export type InstructionFact = [label: string, text: ReactNode];
export type InstructionLink = { label: string; title?: string; icon?: LucideIcon; onActivate: () => void };

/** What an agent was asked, for one card: every kind says the same four things in the same places. */
export type Instruction = {
  /** The kind of job. */
  icon: LucideIcon | ComponentType<SVGProps<SVGSVGElement>>;
  /** What is asked, as a plain order. Words the user typed stand in quotation marks. */
  title: string;
  from: Asker;
  /** What the asker is called, such as a rule or a task; left out, it is who it is. */
  name?: string;
  /** What it is about, where the title does not say it. */
  about?: string;
  /** Why it was asked now, for the card that is open. */
  because?: string;
  items?: InstructionItem[];
  facts?: InstructionFact[];
  links?: InstructionLink[];
  /** The private card the request discusses, shown when it is open. */
  card?: ReactNode;
};

/** A recognized request, with what finds its message and what it opens in the review. */
export type ReviewRequest = Instruction & {
  generated?: boolean;
  turnId?: string | null;
  messageEventId?: string | null;
  target?: ReviewRequestTarget;
};

/** A time that stays on one line where the text around it wraps. */
export const factTime = (time: string): string => time.replaceAll(' ', '\u00a0');

/** The user's own words as a title: their first line, in quotation marks. */
export const quotedTitle = (words: string): string => `“${words.trim().split('\n', 1)[0]}”`;
