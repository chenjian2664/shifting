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
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { LineageChip, LineageIcon, LineageRow, type WorkLineageNode } from './work';

const words = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
const noop = () => {};
const row = (props: Partial<Parameters<typeof LineageRow>[0]>) => renderToStaticMarkup(
  <LineageRow aria-label="Where it came from" fold={{ title: 'Show the rest' }} open={false} onOpenChange={noop} {...props}>The rest</LineageRow>);

it('gives a chip a link, a button, or neither, by what opens it', () => {
  const chip = (node: WorkLineageNode) => renderToStaticMarkup(<LineageChip node={node} />);
  expect(chip({ kind: 'page', label: 'Upload limits', href: 'https://wiki.demo.example/' })).toMatch(/^<a href="https:\/\/wiki\.demo\.example\/" class="slate-lin-chip">/);
  expect(chip({ kind: 'epic', label: 'Uploads', onOpen: noop })).toMatch(/^<button type="button" class="slate-lin-chip">/);
  expect(chip({ kind: 'slack', label: '#support' })).toMatch(/^<span class="slate-lin-chip">/);
  // A name that is cut keeps its number whole.
  expect(chip({ kind: 'pr', label: 'service#12345', onOpen: noop })).toContain('<span class="slate-lin-name"><span>service</span>#12345</span>');
});

it('shows a state only once it is known', () => {
  const tone = (node: Parameters<typeof LineageIcon>[0]['node']) => /data-tone="(\w+)"/.exec(renderToStaticMarkup(<LineageIcon node={node} />))?.[1];
  expect([tone({ kind: 'pr' }), tone({ kind: 'pr', state: 'merged' }), tone({ kind: 'issue' }), tone({ kind: 'issue', state: 'open' }), tone({ kind: 'issue', state: 'closed' }), tone({ kind: 'page' })])
    .toEqual([undefined, 'merged', undefined, 'success', 'merged', undefined]);
});

it('keeps the label with the first chip and each arrow with what it leads from', () => {
  const chips: WorkLineageNode[] = [{ kind: 'page', label: 'Upload limits' }, { kind: 'jira', label: 'DEMO-7' }];
  const html = row({ label: 'From', chips, steps: ['Codex', 'merged'], more: { count: 2, title: '2 more' }, warning: { text: 'DEMO-9 not read', title: 'Jira sign-in ended' } });
  expect(words(html)).toBe('From Upload limits DEMO-7 +2 Codex merged DEMO-9 not read');
  const items = html.split('<span class="slate-lin-row-item">').slice(1);
  // Each arrow ends what stands before it, so a line that wraps never begins with one.
  expect(items.map(item => [item.includes('slate-lin-label'), item.includes('slate-lin-row-arrow')])).toEqual([[true, false], [false, false], [false, true], [false, true], [false, false]]);
  expect(items.some(item => item.startsWith('<svg'))).toBe(false);
  // The last chip takes it where no more are counted after it.
  expect(row({ chips, steps: ['Codex'] }).split('<span class="slate-lin-row-item">').slice(1).map(item => item.includes('slate-lin-row-arrow'))).toEqual([false, true, false]);
  // Nothing led to the first step, so no arrow does; a label without chips still names the row.
  expect(row({ steps: ['Codex', 'open'] }).split('slate-lin-row-arrow')).toHaveLength(2);
  expect(words(row({ label: 'Context' }))).toBe('Context');
});

it('draws its body only while it is open, and names a fold without words by its tooltip', () => {
  expect(row({})).toContain('title="Show the rest" aria-label="Show the rest" aria-expanded="false">');
  expect(words(row({}))).toBe('');
  const open = row({ open: true, fold: { label: 'History', title: 'Only you see this.' } });
  expect(words(open)).toBe('History The rest');
  expect(open).toMatch(/title="Only you see this\." aria-expanded="true" aria-controls="([^"]+)"><span>History<\/span>.*<div id="\1" class="slate-lin-row-body">/);
});
