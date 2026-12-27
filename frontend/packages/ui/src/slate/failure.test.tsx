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
import { NothingFound, wordsAlone, type WayOn } from './failure';

it('tries each word of a search alone, but not one that was looked for alone', () => {
  expect(['retry memory', 'a retry', 'retry retry', 'retry', '#12 of', ''].map(wordsAlone)).toEqual([['retry', 'memory'], ['retry'], ['retry'], [], ['#12'], []]);
});

it('offers the three ways that bring the most, with their counts, and Clear last', () => {
  const way = (label: string, count: number): WayOn => ({ label, count, run: () => {} });
  const buttons = (ways: (WayOn | false)[]) => [...renderToStaticMarkup(<NothingFound title="Nothing matches “retry”" ways={ways} field={{ current: null }} onClear={() => {}} />)
    .matchAll(/<button.*?<\/button>/g)].map(([button]) => button.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim());
  expect(buttons([way('Any time', 1), false, way('Any status', 0), way('“retry”', 7), way('All repositories', 3), way('“memory”', 2)])).toEqual(['“retry” 7', 'All repositories 3', '“memory” 2', 'Clear']);
  expect(buttons([way('Any time', 0)])).toEqual(['Clear']);
});
