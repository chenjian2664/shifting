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
import type { GuideCue, GuideExchange, GuideLesson, GuideMoment, GuideScene } from './contracts';

/** An idea's name in its chapter's list; an older guide's ideas have none, so theirs start as their text does. */
export function ideaTitle(cue: GuideCue): string {
  if (cue.title !== null) return cue.title;
  const sentence = cue.caption.split(/(?<=[.!?。！？])\s/)[0].replace(/[.。]$/, '');
  return sentence.length <= 60 ? sentence : sentence.slice(0, 60).replace(/\s+\S*$/, '') + '…';
}

/** Where the written chapters use a source, in reading order. */
export function usesOf(lesson: GuideLesson, source: string): { chapter: number; idea: number; title: string }[] {
  return lesson.chapters.flatMap(({ key }, chapter) => (lesson.scenes.find(scene => scene.key === key)?.cues ?? [])
    .flatMap((cue, idea) => cue.sources.includes(source) ? [{ chapter, idea, title: ideaTitle(cue) }] : []));
}

/** The question whose closer look a scene is, followed back to the chapter it was asked in. */
export function detourOf(lesson: GuideLesson, scene: string): GuideExchange | undefined {
  return lesson.exchanges.find(exchange => exchange.scene?.key === scene);
}

export function materialVersions(scene: GuideScene, exchanges: GuideExchange[]) {
  const original = scene.material ? [{ id: 'original', ...scene.material }] : [];
  return [...original, ...exchanges.flatMap(exchange => exchange.moment.scene === scene.key && exchange.material
    ? [{ id: exchange.id, ...exchange.material }] : [])];
}

/** The question restores what the reader saw. Its answer opens the new example at its own starting values. */
export function answerMoment(exchange: GuideExchange): GuideMoment {
  if (!exchange.material) return exchange.moment;
  const { scene, cue, progress, choice } = exchange.moment;
  return { scene, cue, progress, choice, material: { id: exchange.id, values: {} } };
}

export function materialNumber(lesson: GuideLesson, moment: GuideMoment) {
  const scene = detourOf(lesson, moment.scene)?.scene ?? lesson.scenes.find(item => item.key === moment.scene);
  return scene && moment.material ? materialVersions(scene, lesson.exchanges).findIndex(item => item.id === moment.material?.id) + 1 : 0;
}

/** Use the learner's labels, never a model's internal node or edge id. */
export function placeName(lesson: GuideLesson, moment: GuideMoment): string {
  const version = materialNumber(lesson, moment);
  if (!version) return locationName(lesson, moment);
  const label = 'Example v' + version;
  if (moment.selected || moment.source) return label + ' · ' + locationName(lesson, moment);
  // The walkthrough can still be on its first case after the learner has changed the live example.
  const controls = Object.entries(moment.material?.values ?? {});
  const inputs = controls.slice(0, 3).map(([key, value]) => key + ' = ' + (value.length > 32 ? value.slice(0, 31) + '…' : value || '“”'));
  if (controls.length > inputs.length) inputs.push('+' + (controls.length - inputs.length) + ' more');
  return [label, ...inputs].join(' · ');
}

function locationName(lesson: GuideLesson, moment: GuideMoment): string {
  const source = lesson.evidence.find(item => item.id === moment.source);
  const scene = detourOf(lesson, moment.scene)?.scene ?? lesson.scenes.find(item => item.key === moment.scene);
  if (source && moment.exerciseStep !== undefined && scene?.workshop) {
    const part = moment.exerciseStep === 0 ? 'Exercise test' : moment.exerciseStep > scene.workshop.steps.length ? 'Verification' : 'Change ' + moment.exerciseStep;
    return part + ' · ' + sourceLabel(source);
  }
  if (source) return moment.line === undefined ? sourceLabel(source) : `line ${moment.line} of ${source.path.split('/').at(-1)}`;
  const cue = scene?.cues.find(item => item.id === moment.cue);
  if (!scene || !cue) return lesson.question;
  const edge = cue.edges.find(item => item.id === moment.selected);
  const label = (id?: string) => scene.nodes.find(item => item.id === id)?.label;
  const part = edge ? edge.label ?? `${label(edge.from)} → ${label(edge.to)}` : label(moment.selected);
  const example = scene.example?.cases.find(item => item.cue === cue.id);
  return [example?.label, part ?? ideaTitle(cue)].filter(Boolean).join(' · ');
}

export function sourceLabel(item: GuideLesson['evidence'][number]) {
  if (['artifact', 'topic', 'discussion', 'conversation', 'task'].includes(item.kind)) return item.path;
  const label = item.kind === 'description' ? 'PR description' : item.path.split('/').at(-1) || item.kind;
  return label + ' · ' + (item.startLine === item.endLine ? item.startLine : item.startLine + '–' + item.endLine);
}

export function practiceChecks(lesson: GuideLesson) {
  const attempts = lesson.activity?.filter(event => event.kind === 'practice') ?? [];
  return lesson.chapters.flatMap(({ key }, index) => {
    const scene = lesson.scenes.find(item => item.key === key);
    return scene?.cues.flatMap(cue => {
      if (!cue.predict) return [];
      const choice = attempts.findLast(event => event.moment?.scene === key && event.moment.cue === cue.id)?.moment?.choice;
      const status = !choice ? 'Try it' : choice === cue.predict.expected ? 'Correct' : 'Revisit';
      return [{ index, title: cue.predict.question, status, moment: { scene: key, cue: cue.id, progress: 1 } }];
    }) ?? [];
  });
}
