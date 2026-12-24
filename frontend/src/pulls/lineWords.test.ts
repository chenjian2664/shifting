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
import { describe, expect, it } from 'vitest';
import { movedSelection } from './lineWords';

/** A patch of one part, from line 10 on both sides. */
const patch = (...lines: string[]) => [`@@ -10,${lines.filter(line => line[0] !== '+').length} +10,${lines.filter(line => line[0] !== '-').length} @@`, ...lines].join('\n');
const right = (start: number, end = start) => ({ side: 'RIGHT' as const, start, end });

describe('movedSelection', () => {
  const before = patch(' {', '+  one();', '+  two();', '-  old();', ' }');

  it('goes along with its lines, on either side', () => {
    const after = patch(' {', '+  zero();', '+  one();', '+  two();', '-  older();', '-  old();', ' }');

    expect(movedSelection(before, after, right(11, 12))).toEqual(right(12, 13));
    expect(movedSelection(before, after, { side: 'LEFT', start: 11, end: 11 })).toEqual({ side: 'LEFT', start: 12, end: 12 });
  });

  it('is lost once a line changed, went away, or something came between', () => {
    expect(movedSelection(before, patch(' {', '+  one(1);', '+  two();', ' }'), right(11))).toBeNull();
    expect(movedSelection(before, patch(' {', '+  one();', '+  middle();', '+  two();', ' }'), right(11, 12))).toBeNull();
    expect(movedSelection(before, null, right(11))).toBeNull();
  });

  it('says so too for a line that these files do not have', () => {
    expect(movedSelection(before, patch(' {', ' }'), right(99))).toBeNull();
    expect(movedSelection(before, before, right(99))).toEqual(right(99));
  });

  it('is not taken for its twin in a block that came in above it', () => {
    const test = (name: string) => ['+  @Test', `+  void ${name}() {}`, '+'];
    const after = patch(' {', ...test('first'), ...test('added'), ...test('second'), ' }');

    expect(movedSelection(patch(' {', ...test('first'), ...test('second'), ' }'), after, right(14))).toEqual(right(17));
  });

  it('still moves past a change too large to compare', () => {
    const many = (name: string) => Array.from({ length: 1_600 }, (_, index) => `+  ${name}${index};`);
    const last = 10 + 1_601;

    expect(movedSelection(patch(' {', ...many('a'), '+  end();'), patch(' {', '+  extra();', ...many('b'), '+  end();'), right(last))).toEqual(right(last + 1));
  });
});
