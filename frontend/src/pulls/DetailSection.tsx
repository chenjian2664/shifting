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
import { Button } from '@shifting/ui/slate';
import { Check, Lock, X, type LucideIcon } from 'lucide-react';
import type { ComponentProps, ReactNode } from 'react';
import { providerName, useHostingPresentation } from './PullRequestWorkspace';

/**
 * One part of the details beside a pull request: what it is called, how much it holds, and what can be added to it. One that holds nothing is
 * that line alone, with `none` in it, also while its first entry is added under it, so nothing moves under the hand. Such parts stand together as
 * rows do, and a picker around one takes `is-empty` too.
 */
export function DetailSection({ title, count, tools, onlyYou = false, none, children }: {
  title: string; count?: string; tools?: ReactNode; /** None of it is on the pull request's own site. */ onlyYou?: boolean;
  /** Says that it holds nothing, such as "None". */ none?: ReactNode; children?: ReactNode;
}) {
  return <section className={`pull-details__section${none ? ' is-empty' : ''}`} aria-label={title}>
    <header><h3>{title}</h3>{onlyYou && <OnlyYou />}{count !== undefined && <span className="work-count">{count}</span>}{none && <span className="pull-details__none">{none}</span>}{tools && <span className="pull-details__tools">{tools}</span>}</header>
    {children}
  </section>;
}

function OnlyYou() {
  const { server } = useHostingPresentation();
  return <span className="pull-details__only" title={`Only you see this. Nothing of it is on ${providerName(server)}.`}><Lock size={12} aria-label="Only you see this" /></span>;
}

export function DetailTool({ label, icon: Icon, ...button }: { label: string; icon: LucideIcon } & Omit<ComponentProps<typeof Button>, 'children'>) {
  return <Button variant="ghost" size="icon-sm" type="button" aria-label={label} title={label} {...button}><Icon aria-hidden="true" /></Button>;
}

export function Verdict({ passed, label }: { passed: boolean; label: string }) {
  return <span className={`pull-details__mark ${passed ? 'is-passed' : 'is-failed'}`} role="img" aria-label={label} title={label}>{passed ? <Check aria-hidden="true" /> : <X aria-hidden="true" />}</span>;
}
