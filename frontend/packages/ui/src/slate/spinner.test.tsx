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
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { Spinner } from './spinner';

it('speaks only where no words beside it do', () => {
  expect(renderToStaticMarkup(<Spinner />)).toMatch(/^<span class="slate-spinner" aria-hidden="true"><span><svg/);
  expect(renderToStaticMarkup(<Spinner size={12} label="Running" className="is-info" />)).toMatch(/^<span class="slate-spinner is-info" role="img" aria-label="Running"><span style="width:12px;height:12px"><svg[^>]* width="12"/);
});

it('turns once a second, and stands still for a reader who asked for less motion', () => {
  const css = readFileSync(resolve('packages/ui/src/slate/spinner.css'), 'utf8');
  expect(css).toContain('.slate-spinner > span { display: grid; animation: slate-spin 1s linear infinite; }');
  expect(css).toContain('@media (prefers-reduced-motion: reduce) { .slate-spinner > span { animation: none; } }');
});
