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
import { expect, it } from 'vitest';
import type { ZoomedReference } from './githubReference';
import { covers, nextStep, sameScreen, stepUnder } from './screenHistory';

const pull = (number: number) => ({ kind: 'pull', repo: 'owner/repo', number }) as const;
const at = (page: number | null, cards: number[] = [], web: string | null = null, hash = '#/recent') =>
  ({ page: page === null ? null : pull(page), cards: cards.map((number): ZoomedReference => pull(number)), web, hash });

it('tells closing something from opening something else', () => {
  expect(covers(at(7, [8]), at(7))).toBe(true);
  expect(covers(at(7, [], 'docs'), at(7))).toBe(true);
  expect(covers(at(7, [8, 9], 'docs'), at(7, [8]))).toBe(true);
  expect(covers(at(7), at(7))).toBe(false);
  expect(covers(at(7), at(null))).toBe(false);
  expect(covers(at(7, [8]), at(9))).toBe(false);
  expect(covers(at(7, [8]), at(7, [], 'docs'))).toBe(false);
  expect(covers(at(7, [8, 9]), at(7, [9]))).toBe(false);
  expect(covers(at(7, [8], null, '#/home'), at(7))).toBe(false);
});

it('closes back to the step under it, past others that stood over the same one', () => {
  expect(stepUnder([at(7), at(7, [], 'docs'), at(7, [], 'mail')], 2, at(7))).toBe(0);
  expect(stepUnder([at(7), at(7, [8]), at(7, [8, 9])], 2, at(7, [8]))).toBe(1);
  // The same page further back is another visit to it.
  expect(stepUnder([at(7), at(8), at(7, [], 'docs')], 2, at(7))).toBe(null);
  expect(stepUnder([at(7, [], 'docs')], 0, at(7))).toBe(null);
});

it('steps over what shows the same', () => {
  const steps = [at(null), at(7), at(7), at(8)];
  expect(nextStep(steps, 3, -1)).toBe(2);
  expect(nextStep(steps, 2, -1)).toBe(0);
  expect(nextStep(steps, 1, 1)).toBe(3);
  expect(nextStep(steps, 3, 1)).toBe(null);
  expect(sameScreen(at(7, [8]), at(7, [8]))).toBe(true);
});
