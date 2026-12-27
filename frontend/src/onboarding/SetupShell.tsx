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
import { Check } from 'lucide-react';
import type { ReactNode } from 'react';
import { WindowControls } from '../AppSidebar';
import Said from '../said';
import '../css/settings-window.css';
import './setup.css';

/** The quiet words beside the footer's button, as `setup-text-button` draws those that wait for nothing. */
export const QUIET = 'px-0 text-muted-foreground hover:text-foreground hover:no-underline';

/** The window before Shifting is set up: the steps on the left with `low` under them, and on the right the one at hand, over its `footer`. */
export default function SetupShell({ steps = [], at = 0, done = steps.map((_, position) => position < at), progress = 'Setup progress', low, footer, children }: {
  steps?: readonly string[]; at?: number; /** Which of them get a check mark: those behind, unless one can be passed without doing it. */ done?: readonly boolean[];
  progress?: string; low?: ReactNode; footer?: ReactNode; children: ReactNode;
}) {
  return <div className="setup-shell">
    <aside className="setup-sidebar">
      <WindowControls />
      <div className="setup-brand">Shifting</div>
      {steps.length > 0 && <ol aria-label={progress}>{steps.map((label, position) => <li key={label} aria-current={position === at ? 'step' : undefined}>
        <span>{done[position] && position !== at ? <Check size={14} aria-label="Done" /> : position + 1}</span>{label}
      </li>)}</ol>}
      {low !== undefined && <div className="setup-low">{low}</div>}
    </aside>
    <main className={`setup-main${footer === undefined ? '' : ' has-footer'}`}>
      {children}
      {footer !== undefined && <footer className="setup-footer">{footer}</footer>}
    </main>
    <Said />
  </div>;
}
