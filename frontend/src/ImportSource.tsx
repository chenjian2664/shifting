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
import { Failure, Loading } from '@shifting/ui/slate';
import type { ReactNode } from 'react';
import type { Known } from './settings/saves';

/** Above the browsers an import picker offers: their heading, that they are being looked for, or why they could not be. */
export function BrowsersHead({ value: browsers, error, read }: Known<unknown[]>) {
  if (browsers !== null) return browsers.length > 0 && <div className="pwimp-group">Browsers on this Mac</div>;
  return error === null ? <Loading className="px-3.5 py-2 text-xs">Looking for browsers on this Mac…</Loading>
    : <Failure line title="Couldn’t look for browsers on this Mac" why={error} onRetry={read} />;
}

/** One choice in an import picker, for passwords or bookmarks: a radio row with the source's tile, its name and where it comes from. */
export function ImportSource({ id, chosen, icon, name, detail, onChoose }: {
  id: string;
  chosen: string | null;
  icon: ReactNode;
  name: string;
  detail: string;
  onChoose: (id: string) => void;
}) {
  return <button type="button" role="radio" aria-checked={chosen === id} className={`pwimp-source${chosen === id ? ' is-on' : ''}`} onClick={() => onChoose(id)}>
    <span className="pwimp-radio" aria-hidden="true" />
    <span className="pwimp-tile" aria-hidden="true">{icon}</span>
    <span className="pwimp-text"><span>{name}</span><span className="pwimp-detail">{detail}</span></span>
  </button>;
}
