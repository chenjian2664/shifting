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
import type { ReactNode } from 'react';
import { SERVICE_ADDS, SERVICE_NEEDS, type SignInGuide } from '@shifting/remote/renderer';
import { Button, WaitButton } from '@shifting/ui/slate';
import './css/cloud-card.css';

/** What the service adds and what it takes, over `children`: the way to turn it on. */
export function CloudAdds({ children }: { children: ReactNode }) {
  return <>
    <ul className="cloud-adds">{SERVICE_ADDS.map(({ Icon, title, sub }) => <li key={sub}><Icon size={16} aria-hidden="true" />
      <div><span className="cloud-adds__title">{title}</span><span className="cloud-card__small">{sub}</span></div></li>)}</ul>
    <p className="cloud-card__small">{SERVICE_NEEDS}</p>
    <div className="cloud-card__act">{children}</div>
  </>;
}

export function Waiting({ text, children }: { text: string; children?: ReactNode }) {
  return <div className="cloud-waiting"><span role="status">{text}</span>{children}</div>;
}

/** Turning the service on, drawn by `card` around what it takes next: the button, with why it's needed again, or the wait for the browser. `started` hears of a click. */
export function turnOnGuide(card: (next: ReactNode) => ReactNode, busy: boolean, started: () => void = () => undefined, variant: 'default' | 'outline' = 'default'): SignInGuide {
  return {
    start: (signIn, happened) => card(<>
      {happened !== null && <p className="cloud-card__small" role="status">{happened}</p>}
      <WaitButton variant={variant} busy={busy} onClick={() => { started(); return signIn(); }}>{happened === null ? 'Turn it on' : 'Sign in again'}</WaitButton>
    </>),
    waiting: (openAgain, cancel) => card(<Waiting text="Waiting for your browser…">
      <WaitButton variant="outline" size="sm" onClick={openAgain}>Open again</WaitButton><Button type="button" variant="ghost" size="sm" onClick={cancel}>Cancel</Button>
    </Waiting>),
  };
}
