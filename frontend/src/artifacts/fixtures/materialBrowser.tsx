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
import { createRoot } from 'react-dom/client';
import MaterialFrame from '../../pulls/guide/MaterialFrame';
import '../../pulls/guide/guide.css';

const dialog = document.createElement('dialog');
const cover = document.createElement('dialog');
document.body.append(dialog, cover);
const root = createRoot(dialog);
export const changes: { initial: boolean; values: Record<string, string> }[] = [];

export function render(id: string, html: string, values: Record<string, string>): void {
  if (!dialog.open) dialog.showModal();
  root.render(<div style={{ width: 640, height: 360 }} className="pg-scroll">
    <MaterialFrame id={id} html={html} values={values} onChange={(values, initial) => changes.push({ initial, values })} />
    <div style={{ height: 500 }} />
  </div>);
}

export function scroll(top: number): void { dialog.querySelector('.pg-scroll')?.scrollTo(0, top); }
export function hide(): void { cover.showModal(); }
export function show(): void { cover.close(); }
export function close(): void { root.unmount(); }
