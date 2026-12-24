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
import { CloudOff, type LucideIcon } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { cn } from 'cn';
import { Button } from './button';
import './failure.css';

/** A read that failed: what could not be read, why, and one way on. Its button waits while it tries again. */
export function Failure({ title, why, onRetry, line = false, className, children }: {
  /** What could not be read, such as "Couldn’t load your work". */
  title: string;
  /** What the server said, in its own words. */
  why?: string | null;
  onRetry: () => unknown;
  /** One line, for a part of a page that has other things to show. */
  line?: boolean;
  className?: string;
  /** Quieter ways on, such as Copy details. */
  children?: ReactNode;
}) {
  const [trying, setTrying] = useState(false);
  const again = async () => { setTrying(true); try { await onRetry(); } catch { /* The next failure says so itself. */ } finally { setTrying(false); } };
  return <div className={cn('slate-state', line && 'is-line', className)} role="alert">
    <span className="slate-state__icon is-failed"><CloudOff size={line ? 14 : 16} aria-hidden="true" /></span>
    <div className="slate-state__words"><p className="slate-state__title">{title}</p>{why != null && why !== '' && <p className="slate-state__why">{why}</p>}</div>
    <div className="slate-state__do"><Button type="button" variant="outline" size="sm" pending={trying} onClick={() => { void again(); }}>Try again</Button>{children}</div>
  </div>;
}

/** Nothing here, said only once that is known: what will be here, and one way to make it so when there is one. */
export function Empty({ icon: Icon, title, why, className, children }: { icon: LucideIcon; title: string; why?: string; className?: string; children?: ReactNode }) {
  return <div className={cn('slate-state', className)} role="status">
    <span className="slate-state__icon"><Icon size={16} aria-hidden="true" /></span>
    <p className="slate-state__title">{title}</p>
    {why !== undefined && <p className="slate-state__why">{why}</p>}
    {children !== undefined && <div className="slate-state__do">{children}</div>}
  </div>;
}

/** The one line while a page, or a part of it, is read for the first time. Its words are as large as those around it. */
export function Loading({ className, children }: { className?: string; children: ReactNode }) {
  return <span className={cn('slate-loading', className)} role="status">{children}</span>;
}
