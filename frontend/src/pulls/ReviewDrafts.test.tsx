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
import { describe, expect, it, vi } from 'vitest';
import { changeTo, draftStorage, findingKey, ReviewDraftStorage, settleChange, unsentWords, useReviewDraft, wordsOf } from './ReviewDrafts';

function Words({ initial }: { initial: string | null }) {
  const [words] = useReviewDraft<string | null>('words', initial);
  return <>{words ?? 'none'}</>;
}

describe('drafts', () => {
  it('keeps each pull request’s own words', () => {
    wordsOf({ id: 3, number: 7 }).write('words', 'Half written');

    expect(wordsOf({ id: 3, number: 7 }).read('words')).toBe('Half written');
    // The one with its number on another server, and the one that gets the id of its row once that is deleted.
    expect(wordsOf({ id: 4, number: 7 }).read('words')).toBeUndefined();
    expect(wordsOf({ id: 3, number: 8 }).read('words')).toBeUndefined();
  });

  it('lets go of a change that was settled elsewhere, but not of what was written since', () => {
    const waits = { id: 'waits', findingId: 'finding', body: 'As it waits' }, words = unsentWords('card', 'finding');
    words.write(findingKey('finding', 'edit'), { from: 'As it waits', version: 1 });
    words.write(findingKey('finding', 'text'), 'In other words');

    settleChange(waits, 'In better words');
    expect(changeTo(waits)).toBe('In other words');
    settleChange(waits, 'In other words');
    expect(changeTo(waits)).toBeNull();
  });

  it('tells every part that shows them', () => {
    const drafts = draftStorage();
    const hear = vi.fn();
    const stop = drafts.listen(hear);
    drafts.write('words', 'One');
    stop();
    drafts.write('words', 'Two');

    expect(hear).toHaveBeenCalledTimes(1);
  });

  it('reads a saved draft once, so it stays the same one, and saves each change', () => {
    const saved = new Map<string, string>([['words', '{"body":"Saved"}']]);
    const read = vi.fn((key: string): unknown => { const value = saved.get(key); return value === undefined ? undefined : JSON.parse(value); });
    const drafts = draftStorage({ read, write: (key, value) => { if (value === undefined) saved.delete(key); else saved.set(key, JSON.stringify(value)); } });

    expect(drafts.read('words')).toBe(drafts.read('words'));
    drafts.write('words', undefined);
    expect(drafts.read('words')).toBeUndefined();
    expect(read).toHaveBeenCalledTimes(1);
    expect(saved.size).toBe(0);
  });

  it('starts from what is kept, also when that is nothing at all', () => {
    const drafts = draftStorage();
    const drawn = (initial: string | null) => renderToStaticMarkup(<ReviewDraftStorage value={drafts}><Words initial={initial} /></ReviewDraftStorage>);

    expect(drawn('Start here')).toBe('Start here');
    drafts.write('words', null);
    expect(drawn('Start here')).toBe('none');
    drafts.write('words', 'Half written');
    expect(drawn(null)).toBe('Half written');
  });
});
