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

import { EpicIcon } from '@shifting/ui/slate';
import { ChevronDown } from 'lucide-react';
import type { ReactNode } from 'react';

// What an issue, a ticket and local work say in the line under their title, each in the same words: a gray name, then the value.

export const EpicFact = (): React.JSX.Element => <span className="work-fact"><EpicIcon size={14} />Epic</span>;

/** What the work is a part of, which opens it, and how far that is where it is known. */
export function ParentFact({ mark = <EpicIcon size={14} className="work-fact__mark" />, title, tip = title, progress = null, onOpen }: {
  /** An Epic's bars, or the state of what is no Epic. */
  mark?: ReactNode;
  title: string;
  tip?: string;
  progress?: string | null;
  onOpen: () => void;
}): React.JSX.Element {
  return <span className="work-fact work-fact--parent">Parent <button type="button" className="work-fact__link" title={tip} onClick={onOpen}>{mark}<span>{title}</span>{progress !== null && <small>{progress}</small>}</button></span>;
}

/** Something that is chosen right there, from the native list that lies in it. */
export function ChoiceFact({ name, children }: { name: string; children: ReactNode }): React.JSX.Element {
  return <label className="work-fact work-fact--choice">{name} {children}<ChevronDown aria-hidden="true" /></label>;
}
