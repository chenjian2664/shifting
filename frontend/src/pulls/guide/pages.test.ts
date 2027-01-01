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
import type { GuideCue, GuideLesson, GuideScene } from './contracts';
import { ideaTitle, placeName, practiceChecks, sourceLabel, usesOf } from './pages';

const cue: GuideCue = { id: 'one', title: 'Read the value', caption: 'Read it.', basis: 'code', sources: ['limit'], values: [], focus: ['value'], travel: [],
  edges: [{ id: 'route', from: 'value', to: 'check', label: 'Compare' }] };
const scene: GuideScene = { key: 'first', title: 'Trace it', layout: 'flow', cues: [cue, { ...cue, id: 'two', sources: ['limit', 'test'] }],
  nodes: [{ id: 'value', role: 'input', label: 'Value' }, { id: 'check', role: 'decision', label: 'Limit' }] };
const closer: GuideScene = { ...scene, key: 'detour-1', title: 'Smaller' };
const lesson: GuideLesson = {
  head: 'a', base: null, question: 'Which pass?', chapters: [{ key: 'first', title: 'First?' }, { key: 'second', title: 'Second?' }], scenes: [scene], gaps: [], notes: [], recall: '',
  moment: null, earlier: null,
  evidence: [{ id: 'pr', kind: 'description', path: 'PR', startLine: 1, endLine: 1, excerpt: 'Why' }, { id: 'limit', kind: 'code', path: 'src/limit.ts', startLine: 7, endLine: 8, excerpt: 'a\nb' },
    { id: 'test', kind: 'test-source', path: 'src/limit.test.ts', startLine: 1, endLine: 1, excerpt: 'c' }, { id: 'unused', kind: 'code', path: 'src/other.ts', startLine: 1, endLine: 1, excerpt: 'd' }],
  exchanges: [{ id: 'q', thread: 'q', moment: { scene: 'first', cue: 'two', progress: 1, selected: 'route' }, question: 'Why?', answer: 'So.', action: 'detour', sources: ['limit'], focus: [],
    scene: closer, takeaway: 'Compare.' }],
};

describe('Lesson anchors', () => {
  it('distinguishes sections of the PR description in citations', () => {
    expect(sourceLabel({ ...lesson.evidence[0], startLine: 42, endLine: 59 })).toBe('PR description · 42–59');
  });

  it('uses only the latest attempt for each question, including after revisiting an example', () => {
    const question = { ...cue, predict: { question: 'Which side?', expected: 'right', choices: [] } };
    const topic = { ...lesson, scenes: [{ ...scene, cues: [question] }] };
    const event = { kind: 'practice', at: '', text: '', moment: { scene: 'first', cue: 'one', progress: 1, choice: 'left' } };
    expect(practiceChecks(topic)[0].status).toBe('Try it');
    expect(practiceChecks({ ...topic, activity: [event] })[0].status).toBe('Revisit');
    const again = { ...event, moment: { ...event.moment, choice: 'right' } };
    expect(practiceChecks({ ...topic, activity: [event, again, { ...event, kind: 'viewed' }] })[0].status).toBe('Correct');
  });

  it('names an idea from its text when its guide is older than idea titles', () => {
    expect(ideaTitle(cue)).toBe('Read the value');
    expect(ideaTitle({ ...cue, title: null, caption: 'Compare with four. Then stop.' })).toBe('Compare with four');
    expect(ideaTitle({ ...cue, title: null, caption: 'A very long caption that keeps going without any stop for much more than one line' })).toBe('A very long caption that keeps going without any stop for…');
  });

  it('says where something was asked, also inside a closer look, and where a source is used', () => {
    const name = (moment: Parameters<typeof placeName>[1]) => placeName(lesson, moment);
    expect(name({ scene: 'first', cue: 'two', progress: 1 })).toBe('Read the value');
    expect(name({ scene: 'first', cue: 'one', progress: 0, selected: 'check' })).toBe('Limit');
    expect(name({ scene: 'first', cue: 'one', progress: 0, selected: 'route' })).toBe('Compare');
    expect(name({ scene: 'first', cue: 'one', progress: 0, source: 'limit', line: 8 })).toBe('line 8 of limit.ts');
    expect(name({ scene: 'detour-1', cue: 'one', progress: 0 })).toBe('Read the value');
    expect(usesOf(lesson, 'test')).toEqual([{ chapter: 0, idea: 1, title: 'Read the value' }]);
  });
});
