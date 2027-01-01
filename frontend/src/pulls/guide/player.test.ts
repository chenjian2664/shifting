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
import { guideRecall, guideRequest, parseGuideView, type GuideCue, type GuideExchange, type GuideLesson, type GuideScene } from './contracts';
import { answerMoment, materialVersions, placeName } from './pages';
import { guideFrame, guideMoment, guidePlayer, lastOpenIdea, resumeGuide, startScene, type GuidePlayer } from './player';

const cue: GuideCue = {
  id: 'lookup', title: 'Which setting wins', caption: 'Follow both settings.', basis: 'example', sources: ['file'],
  values: [{ node: 'limit', text: '20' }], focus: ['limit'], travel: ['read', 'override'],
  edges: [{ id: 'read', from: 'default', to: 'limit' }, { id: 'override', from: 'custom', to: 'limit' }],
  predict: {
    question: 'If set to 8, what value wins?', expected: 'eight',
    choices: [{ id: 'eight', label: '8', feedback: 'The override wins.' }, { id: 'twenty', label: '20', feedback: 'An explicit setting has priority.' }],
  },
};
const scene: GuideScene = {
  key: 'setting', title: 'Compare settings', layout: 'comparison',
  nodes: [{ id: 'default', role: 'input', label: 'Default' }, { id: 'custom', role: 'input', label: 'Custom' }, { id: 'limit', role: 'output', label: 'Limit' }],
  cues: [cue, { ...cue, id: 'apply', caption: 'An override wins.', predict: undefined, values: [{ node: 'limit', text: '8' }] }],
};
const lesson: GuideLesson = {
  head: 'abc', base: null, question: scene.title, chapters: [{ key: scene.key, title: scene.title }], scenes: [scene],
  evidence: [{ id: 'file', kind: 'code', path: 'config', startLine: 2, endLine: 2, excerpt: 'limit = 20' }],
  gaps: [], exchanges: [], notes: [], recall: '', moment: null, earlier: null,
};

function tick(player: GuidePlayer, elapsedMs: number): GuidePlayer {
  return guidePlayer(player, { type: 'tick', elapsedMs, speed: 1, voice: false });
}

function reply(player: GuidePlayer, id: string, detour?: GuideScene): GuideExchange {
  return {
    id, thread: 'thread', moment: guideMoment(player), question: 'Why?', answer: 'Trace the override.', action: detour ? 'detour' : 'replay',
    sources: ['file'], focus: ['override'], scene: detour ?? null, takeaway: 'Explicit settings win.',
  };
}

const interrupted = guidePlayer(tick(guidePlayer(startScene(scene), { type: 'play' }), 4680), { type: 'select', anchor: { selected: 'override' } });

describe('interactive lesson data', () => {
  it('reads both page versions but sends only the selected version and inputs back', () => {
    const original = { title: 'Choose a limit', html: '<input name="limit">' };
    const revision = { ...original, title: 'Double the limit' };
    const material = { id: 'original', values: { limit: '8' }, html: 'untrusted replacement' };
    const moment = { ...guideMoment(interrupted), material };
    const answer = { ...reply(interrupted, 'revision'), action: 'answer', moment, material: revision };
    const saved = { ...lesson, scenes: [{ ...scene, material: original }], exchanges: [answer] };
    const restored = parseGuideView({ version: 3, lesson: saved }).lesson;
    expect(restored?.scenes[0].material).toEqual(original);
    expect(restored?.exchanges[0].material).toEqual(revision);
    const expected = { id: 'original', values: { limit: '8' } };
    expect(restored?.exchanges[0].moment.material).toEqual(expected);
    const ask = guideRequest({ action: 'ask', requestId: 'next', version: 3, moment, question: 'Why this value?' });
    expect(ask).toMatchObject({ moment: { material: expected } });
    expect(JSON.stringify(ask)).not.toContain('html');
    expect(guideRecall({ version: 3, recall: '', moment, interaction: 'experiment' }).moment?.material).toEqual(expected);
  });

  it('rejects malformed or oversized controls', () => {
    const controls = Object.fromEntries(Array.from({ length: 17 }, (_, i) => ['option' + i, 'a']));
    for (const values of [controls, { x: 'a'.repeat(201) }, { 'bad.name': '1' }, { x: { y: 'z' } }]) {
      const moment = { ...guideMoment(interrupted), material: { id: 'original', values } };
      expect(() => parseGuideView({ version: 3, lesson: { ...lesson, moment } })).toThrow(/material/);
    }
  });
});

describe('PR Guide playback', () => {
  it('keeps versions and input snapshots inside one topic, across questions, sources, bookmarks and detours', () => {
    const material = { title: 'Set a limit', html: '<input name="limit" type="number">' };
    const topic = { ...scene, material };
    const edit = { type: 'controls', scene: scene.key, id: 'original', values: { limit: '8' }, initial: false } as const;
    const changed = guidePlayer(startScene(topic), edit);
    expect(changed.paused).toBe('experiment');
    const source = guidePlayer(changed, { type: 'select', anchor: { source: 'file', line: 2 } });
    const exchange: GuideExchange = { ...reply(source, 'new'), action: 'answer', material: { ...material, title: 'Compare two limits' } };
    const ask = guidePlayer(source, { type: 'ask', requestId: exchange.id });
    const updated = guidePlayer(ask, { type: 'reply', exchange });
    expect(guideMoment(updated)).toEqual(answerMoment(exchange));
    expect(updated.material).toEqual({ id: 'new', values: {} });
    expect(guidePlayer(updated, edit)).toBe(updated);
    const prior = guidePlayer(updated, { type: 'version', id: 'original' });
    expect(prior.material).toEqual({ id: 'original', values: { limit: '8' } });
    expect(guidePlayer(prior, { ...edit, scene: 'another' })).toBe(prior);

    const follow = guidePlayer(updated, { ...edit, id: 'new', values: { limit: '9' } });
    const detour = reply(follow, 'why', { ...topic, key: 'detail' });
    const saved = { ...lesson, scenes: [topic], exchanges: [exchange, detour] };
    const restored = resumeGuide({ ...saved, moment: { scene: 'detail', cue: cue.id, progress: 0 } });
    expect(restored.material).toEqual({ id: 'original', values: {} });
    expect(guideMoment(guidePlayer(restored, { type: 'back' }))).toEqual(detour.moment);
    expect(guideMoment(resumeGuide({ ...saved, moment: exchange.moment }))).toEqual(exchange.moment);
    expect(materialVersions(topic, saved.exchanges).map(item => item.id)).toEqual(['original', 'new']);
    expect(placeName(saved, exchange.moment)).toBe('Example v1 · line 2 of config');
    expect(placeName(saved, detour.moment)).toBe('Example v2 · limit = 9');
    expect(placeName(saved, { ...detour.moment, material: { id: 'new', values: { limit: '3', inclusive: 'true' } } }))
      .toBe('Example v2 · limit = 3 · inclusive = true');
  });

  it('does not let initial inputs interrupt a question, or a late revision overwrite newer edits', () => {
    const material = { title: 'Set a limit', html: '<input name="limit" type="number">' };
    const ask = guidePlayer(startScene({ ...scene, material }), { type: 'ask', requestId: 'first' });
    const event = { type: 'controls', scene: scene.key, id: 'original', values: { limit: '20' }, initial: true } as const;
    const loaded = guidePlayer(ask, event);
    expect(loaded.paused).toBe('ask');
    const exchange: GuideExchange = { ...reply(ask, 'first'), action: 'answer', material };
    expect(guidePlayer(loaded, { type: 'reply', exchange }).material?.id).toBe('first');
    const moved = guidePlayer(loaded, { ...event, initial: false, values: { limit: '10' } });
    expect(guidePlayer(moved, { type: 'reply', exchange })).toBe(moved);
  });

  it('holds an exact frame during a question and replays just the requested edge', () => {
    const original = guideMoment(interrupted);
    expect(original).toEqual({ scene: 'setting', cue: 'lookup', progress: 0.72, selected: 'override' });
    const ask = guidePlayer(interrupted, { type: 'ask', requestId: 'first' });
    expect(tick(ask, 10000)).toBe(ask);
    const replay = guidePlayer(ask, { type: 'reply', exchange: reply(ask, 'first') });
    expect(guideFrame(tick(replay, 500), false)).toMatchObject({ focus: ['override'], travel: ['override'], motion: 0.5 });
    expect(tick(replay, 2599).replay).toBeDefined();
    const finished = tick(replay, 2600);
    expect(finished.replay).toBeUndefined();
    expect(finished.paused).toBe('answer');
    expect(guideMoment(finished)).toEqual(original);
  });

  it('returns from nested questions after reopening, preserving diagram and code anchors', () => {
    const first = reply(interrupted, 'first', { ...scene, key: 'alternative' });
    const detour = guidePlayer(guidePlayer(interrupted, { type: 'ask', requestId: first.id }), { type: 'reply', exchange: first });
    expect(detour.scene.key).toBe('alternative');
    const point = guidePlayer(detour, { type: 'select', anchor: { source: 'file', line: 2 } });
    const replay = guidePlayer(guidePlayer(point, { type: 'ask', requestId: 'why' }), { type: 'reply', exchange: reply(point, 'why') });
    expect(guideMoment(guidePlayer(replay, { type: 'back' }))).toEqual(guideMoment(point));
    const second = reply(point, 'second', { ...scene, key: 'detail' });
    const inner = guidePlayer(guidePlayer(point, { type: 'ask', requestId: second.id }), { type: 'reply', exchange: second });
    const saved = { ...lesson, exchanges: [first, second], moment: guideMoment(inner) };
    const view = parseGuideView({ version: 2, lesson: saved, running: null, failure: null });
    if (!view.lesson) throw new Error('Missing guide');
    expect(view.lesson).toEqual(saved);
    for (const active of [inner, resumeGuide(view.lesson)]) {
      expect(active.scene.key).toBe('detail');
      const prior = guidePlayer(active, { type: 'back' });
      expect(guideMoment(prior)).toEqual(second.moment);
      const restored = guidePlayer(prior, { type: 'back' });
      expect(guideMoment(restored)).toEqual(first.moment);
      expect(tick(restored, 9000)).toBe(restored);
    }
  });

  it('does not let a late reply or timer interrupt another question or a hidden tab', () => {
    const first = guidePlayer(interrupted, { type: 'ask', requestId: 'a' });
    const second = guidePlayer(first, { type: 'ask', requestId: 'b' });
    expect(guidePlayer(second, { type: 'reply', exchange: reply(first, 'a') })).toBe(second);
    const hidden = guidePlayer(second, { type: 'pause', reason: 'hidden' });
    expect(guidePlayer(hidden, { type: 'reply', exchange: reply(second, 'b') })).toBe(hidden);
    expect(tick(hidden, 9000)).toBe(hidden);
    expect(guidePlayer(hidden, { type: 'play' }).progress).toBe(0.72);
  });

  it('waits at the prediction even on a long tick or Next, shows feedback and keeps the choice when stepping back', () => {
    const playing = guidePlayer(startScene(scene), { type: 'play' });
    const gate = guidePlayer(playing, { type: 'tick', speed: 1.25, elapsedMs: 4160, voice: true });
    expect(guideFrame(gate, true).prediction).toEqual(cue.predict);
    expect(guidePlayer(gate, { type: 'step', direction: 1 }).index).toBe(0);
    expect(guidePlayer(gate, { type: 'predict', choice: 'absent' })).toBe(gate);
    const feedback = guidePlayer(gate, { type: 'predict', choice: 'twenty' });
    expect(guideFrame(feedback, true).feedback).toBe('An explicit setting has priority.');
    expect(guideMoment(resumeGuide({ ...lesson, moment: guideMoment(feedback) })).choice).toBe('twenty');
    const next = guidePlayer(feedback, { type: 'play' });
    expect(guideFrame(next, true).previous).toEqual(cue);
    const end = tick(next, 9000);
    expect(guideFrame(end, false).end).toBe(true);
    expect(end.paused).toBe('end');
    expect(guideMoment(guidePlayer(end, { type: 'step', direction: -1 })).choice).toBe('twenty');
  });

  it('goes to any idea but none behind an unanswered prediction', () => {
    const player = startScene(scene);
    expect(lastOpenIdea(player)).toBe(0);
    expect(guidePlayer(player, { type: 'idea', index: 1 })).toMatchObject({ index: 0, progress: 1, paused: 'step' });
    const answered = guidePlayer(guidePlayer(player, { type: 'idea', index: 0 }), { type: 'predict', choice: 'eight' });
    expect(lastOpenIdea(answered)).toBe(1);
    expect(guidePlayer(answered, { type: 'idea', index: 9 }).index).toBe(1);
    expect(guidePlayer(answered, { type: 'idea', index: -1 }).index).toBe(0);
    // A guide resumed after its prediction has no record of the answer, and still shows what came after it.
    const resumed = resumeGuide({ ...lesson, moment: { scene: 'setting', cue: 'apply', progress: 1 } });
    expect(lastOpenIdea(resumed)).toBe(1);
  });

  it('shows the rest of a worked example up to the next prediction, even after revisiting a skipped step', () => {
    const result = scene.cues[1];
    const topic = { ...scene, cues: [cue, result, { ...result, id: 'why' }, { ...cue, id: 'second' }, { ...result, id: 'second-result' }] };
    const shown = guidePlayer(startScene(topic), { type: 'idea', index: 1, reveal: true });
    expect(lastOpenIdea(shown)).toBe(3);
    expect(shown.choices.size).toBe(0);
    const back = guidePlayer(shown, { type: 'idea', index: 0 });
    expect(guideFrame(back, false).prediction).toBeUndefined();
    expect(guidePlayer(back, { type: 'step', direction: 1 }).index).toBe(1);
    const next = guidePlayer(back, { type: 'idea', index: 4 });
    expect(next.index).toBe(3);
    expect(guideFrame(next, false).prediction).toEqual(cue.predict);
    const resumed = resumeGuide({ ...lesson, scenes: [topic], moment: guideMoment(shown) });
    expect(lastOpenIdea(resumed)).toBe(3);
    expect(lastOpenIdea(guidePlayer(next, { type: 'predict', choice: 'eight' }))).toBe(4);
  });

  it('recovers only the practice choices and revealed results of this topic when coming back to a source', () => {
    const second = { ...scene, key: 'other' };
    const moment = { scene: scene.key, cue: cue.id, progress: 1, source: 'file' };
    const entry = { kind: 'practice', at: '', text: '' };
    const activity = [
      { ...entry, moment: { ...moment, choice: 'eight' } },
      { ...entry, moment: { ...moment, scene: second.key, choice: 'twenty' } },
    ];
    const resumed = resumeGuide({ ...lesson, scenes: [scene, second], moment, activity });
    expect(guideMoment(resumed)).toEqual({ ...moment, choice: 'eight' });
    expect(lastOpenIdea(resumed)).toBe(1);
    expect(guideMoment(startScene(second, false, activity)).choice).toBe('twenty');
    const previous = resumeGuide({ ...lesson, activity, moment: { ...moment, choice: 'twenty' } });
    expect(guideMoment(previous).choice).toBe('twenty');
    const viewed = { ...entry, kind: 'viewed', moment: { ...moment, cue: 'apply' } };
    const skipped = startScene(scene, false, [viewed]);
    expect(lastOpenIdea(skipped)).toBe(1);
    expect(skipped.choices.size).toBe(0);
  });

  it('reads complete inputs per case and keeps lessons where the input is shared', () => {
    const shared = { cue: 'lookup', label: 'Default', result: '20', why: 'No override.' };
    const parse = (input?: unknown) => {
      const example = { input: 'resolveLimit()', cases: [shared, { cue: 'apply', input, label: 'Override', result: '8', why: 'The explicit value wins.' }] };
      return parseGuideView({ version: 1, lesson: { ...lesson, scenes: [{ ...scene, example }] } }).lesson?.scenes[0].example;
    };
    expect(parse()?.cases[1].input).toBeUndefined();
    expect(parse(null)?.input).toBe('resolveLimit()');
    expect(parse('resolveLimit(8)')?.cases[1].input).toBe('resolveLimit(8)');
    expect(parse('a'.repeat(1200))?.cases[1].input).toHaveLength(1200);
    for (const bad of [42, '   ', 'a'.repeat(1201)]) expect(() => parse(bad)).toThrow('Malformed case input');
  });

  it('reads an optional exercise and teaching stage, including lessons saved before either existed', () => {
    const step = { source: 'file', change: 'Lower the limit.', code: 'limit = 8' };
    const workshop = { task: 'Allow eight', testSource: 'test', test: 'check(8)', before: 'The limit is 20.', steps: [step], verify: 'Run the check.' };
    const parse = (stage?: unknown, exercise?: unknown) => parseGuideView({
      version: 1, lesson: { ...lesson, chapters: [{ ...lesson.chapters[0], stage }], scenes: [{ ...scene, workshop: exercise }],
        evidence: [...lesson.evidence, { ...lesson.evidence[0], id: 'test', kind: 'test-source' }] },
    }).lesson;
    expect(parse()?.scenes).toEqual(lesson.scenes);
    expect(parse(null, null)?.chapters).toEqual(lesson.chapters);
    expect(parse('build', workshop)?.scenes[0].workshop).toEqual(workshop);
    expect(() => parse('other')).toThrow('Malformed chapter stage');
    for (const steps of [[], Array(5).fill(step), [{ ...step, code: 8 }]]) {
      expect(() => parse('build', { ...workshop, steps })).toThrow('Malformed');
    }
  });

  it('retains an exercise location on the wire and in a bookmark without confusing it with a code line', () => {
    const base = { scene: scene.key, cue: cue.id, progress: 1 };
    for (const exerciseStep of [0, 1, 2, 5]) {
      const moment = { ...base, source: 'file', exerciseStep };
      const request = { action: 'ask', requestId: 'id', version: 2, question: 'Why?', moment } as const;
      expect(guideRequest(request)).toEqual(request);
      expect(guideRecall({ version: 3, recall: '', moment }).moment).toEqual(moment);
      expect(guideMoment(resumeGuide({ ...lesson, moment }))).toEqual(moment);
    }
    const selected = { ...base, source: 'file', exerciseStep: 1 };
    for (const moment of [{ ...base, exerciseStep: 1 }, { ...selected, line: 2 }, { ...selected, selected: 'limit' },
      ...[-1, 6, 1.5].map(exerciseStep => ({ ...selected, exerciseStep }))]) {
      expect(() => guideRecall({ version: 3, recall: '', moment })).toThrow('Malformed exercise step');
    }
  });

  it('steps through complete frames with reduced motion and no timer', () => {
    const player = startScene(scene, true);
    expect(guideFrame(player, false)).toMatchObject({ motion: 1, prediction: cue.predict });
    expect(tick(guidePlayer(player, { type: 'play' }), 13000)).toBe(player);
    const feedback = guidePlayer(player, { type: 'predict', choice: 'eight' });
    const next = guidePlayer(feedback, { type: 'step', direction: 1 });
    expect(guideFrame(next, false)).toMatchObject({ motion: 1, end: true, cue: { id: 'apply' } });
  });

  it('rejects malformed scenes, unsupported claims and invalid return points', () => {
    const parse = (scenes: unknown[], moment: unknown = null) => parseGuideView({ version: 1, lesson: { ...lesson, scenes, moment } });
    expect(() => parse([])).toThrow('Empty guide lesson');
    expect(() => parse([{ ...scene, cues: [] }])).toThrow('Empty guide scene');
    expect(() => parse([{ ...scene, cues: [{ ...cue, basis: 'observed' }] }])).toThrow('Malformed cue basis');
    expect(() => parse([scene], { ...guideMoment(interrupted), progress: 2 })).toThrow('Malformed guide progress');
  });
});
