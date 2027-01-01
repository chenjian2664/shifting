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
import type { GuideExchange, GuideLesson, GuideMoment, GuideScene } from './contracts';
import { materialVersions } from './pages';

type Pause = 'user' | 'hidden' | 'drawer' | 'evidence';
type Anchor = Pick<GuideMoment, 'selected' | 'source' | 'line' | 'exerciseStep'>;

export type GuidePlayer = {
  scene: GuideScene;
  index: number;
  revealedThrough: number;
  progress: number;
  anchor: Anchor;
  material?: GuideMoment['material'];
  priorInputs: ReadonlyMap<string, Record<string, string>>;
  choices: ReadonlyMap<string, string>;
  paused: Pause | 'ready' | 'select' | 'ask' | 'answer' | 'step' | 'prediction' | 'feedback' | 'experiment' | 'end' | 'restored' | null;
  waitingFor?: string;
  replay?: { focus: string[]; progress: number };
  reducedMotion: boolean;
  parent?: GuidePlayer;
};

export type GuideEvent =
  | { type: 'play' | 'replay' | 'back' }
  | { type: 'pause'; reason: Pause }
  | { type: 'motion'; reduced: boolean }
  | { type: 'tick'; elapsedMs: number; speed: 0.75 | 1 | 1.25 | 1.5; voice: boolean; waitingOnVoice?: boolean }
  | { type: 'step'; direction: -1 | 1 }
  | { type: 'idea'; index: number; reveal?: boolean }
  | { type: 'predict'; choice: string }
  | { type: 'retry'; index: number }
  | { type: 'select'; anchor: Anchor }
  | { type: 'version'; id: string }
  | { type: 'controls'; scene: string; id: string; values: Record<string, string>; initial: boolean }
  | { type: 'ask'; requestId: string }
  | { type: 'reply'; exchange: GuideExchange };

const REPLAY_MS = 2600;
const TRAVEL_MS = 1000;

function duration(voice: boolean): number {
  return voice ? 5200 : 6500;
}

export function startScene(scene: GuideScene, reducedMotion = false, activity: GuideLesson['activity'] = [], exchanges: GuideExchange[] = []): GuidePlayer {
  const choices = new Map<string, string>();
  const priorInputs = new Map<string, Record<string, string>>();
  let revealedThrough = 0;
  for (const { moment } of exchanges) {
    if (moment.scene === scene.key && moment.material) priorInputs.set(moment.material.id, moment.material.values);
  }
  for (const { kind, moment } of activity) {
    if (moment?.scene !== scene.key) continue;
    if (moment.material) priorInputs.set(moment.material.id, moment.material.values);
    if (kind === 'practice' && moment.choice) choices.set(moment.cue, moment.choice);
    revealedThrough = Math.max(revealedThrough, scene.cues.findIndex(cue => cue.id === moment.cue));
  }
  const id = materialVersions(scene, exchanges).at(-1)?.id;
  const material = id ? { id, values: priorInputs.get(id) ?? {} } : undefined;
  return { scene, index: 0, revealedThrough, progress: 0, anchor: {}, choices, paused: 'ready', reducedMotion, material, priorInputs };
}

/** Detours carry their own source moment, so a saved detour can find the way back even after a restart. */
export function resumeGuide(lesson: GuideLesson, reducedMotion = false): GuidePlayer {
  const { scenes, exchanges } = lesson;
  const moments: { scene: GuideScene; moment: GuideMoment }[] = [];
  let moment = lesson.moment;
  for (let index = exchanges.length - 1; moment && index >= 0; index--) {
    const exchange = exchanges[index];
    if (exchange.scene?.key === moment.scene) {
      moments.push({ scene: exchange.scene, moment });
      moment = exchange.moment;
    }
  }
  const root = scenes.find(scene => scene.key === moment?.scene);
  if (!root || !moment) return startScene(scenes[0], reducedMotion, lesson.activity, exchanges);
  moments.push({ scene: root, moment });
  let player = startScene(root, reducedMotion);
  for (const saved of moments.reverse()) {
    const index = saved.scene.cues.findIndex(cue => cue.id === saved.moment.cue);
    if (index < 0) break;
    const { selected, source, line, exerciseStep, choice, progress, cue } = saved.moment;
    const initial = startScene(saved.scene, reducedMotion, lesson.activity, exchanges);
    player = {
      ...initial, index, revealedThrough: Math.max(index, initial.revealedThrough), progress, anchor: { selected, source, line, exerciseStep }, paused: 'restored',
      // A question can predate the first interactive example. Its original walkthrough stays directly accessible.
      material: saved.moment.material ?? (saved.scene.material ? initial.material : undefined),
      parent: saved.scene === root ? undefined : player, choices: choice ? new Map(initial.choices).set(cue, choice) : initial.choices,
    };
  }
  return player;
}

export function guideMoment({ scene, index, progress, anchor, choices, material }: GuidePlayer): GuideMoment {
  const cue = scene.cues[index].id;
  return { scene: scene.key, cue, progress, ...anchor, choice: choices.get(cue), material };
}

/** Showing an outcome or choosing a later example passes a prediction without recording a guess. */
export function lastOpenIdea({ scene, revealedThrough, choices }: GuidePlayer): number {
  const question = scene.cues.findIndex((cue, index) => index >= revealedThrough && cue.predict && !choices.has(cue.id));
  return question < 0 ? scene.cues.length - 1 : question;
}

/** The renderer can interpolate paths and values directly, including after a seek. The replay never advances the lesson clock. */
export function guideFrame(player: GuidePlayer, voice: boolean) {
  const { scene, index, progress, replay, reducedMotion, choices } = player;
  const cue = scene.cues[index];
  const choice = choices.get(cue.id);
  const elapsed = replay ? replay.progress * REPLAY_MS : progress * duration(voice);
  return {
    cue, previous: index > 0 ? scene.cues[index - 1] : undefined,
    motion: reducedMotion ? 1 : Math.min(1, elapsed / TRAVEL_MS),
    focus: replay?.focus ?? cue.focus,
    travel: replay ? cue.edges.filter(edge => replay.focus.includes(edge.id)).map(edge => edge.id) : cue.travel,
    prediction: index >= player.revealedThrough && choice === undefined && (progress === 1 || reducedMotion) ? cue.predict : undefined,
    feedback: cue.predict?.choices.find(option => option.id === choice)?.feedback,
    end: index === scene.cues.length - 1 && (progress === 1 || reducedMotion) && (!cue.predict || choice !== undefined),
  };
}

function paused(player: GuidePlayer, reason: GuidePlayer['paused']): GuidePlayer {
  return { ...player, paused: reason, replay: undefined, waitingFor: undefined };
}

function switchMaterial(player: GuidePlayer, id: string): GuidePlayer {
  const priorInputs = new Map(player.priorInputs);
  if (player.material) priorInputs.set(player.material.id, player.material.values);
  return { ...player, anchor: {}, priorInputs, material: { id, values: priorInputs.get(id) ?? {} } };
}

function advance(player: GuidePlayer, direction: -1 | 1, automatic: boolean): GuidePlayer {
  const { scene, index, choices } = player;
  const cue = scene.cues[index];
  if (direction === 1 && index >= player.revealedThrough && cue.predict && !choices.has(cue.id)) return { ...paused(player, 'prediction'), progress: 1 };
  const next = index + direction;
  if (next < 0) return player;
  if (next === scene.cues.length) return { ...paused(player, 'end'), progress: 1 };
  return { ...paused(player, automatic ? null : 'step'), index: next, progress: automatic ? 0 : 1, anchor: {} };
}

/**
 * Feed elapsed time only while playing or replaying. Dispatch pause(hidden) when the host hides the mounted
 * Summary or loses focus. A response arriving after the user moved away stays in the lesson's question history.
 */
export function guidePlayer(player: GuidePlayer, event: GuideEvent): GuidePlayer {
  const { scene, index, replay, choices, reducedMotion } = player;
  const cue = scene.cues[index];
  switch (event.type) {
    case 'play':
      if (reducedMotion) return player;
      if (player.progress === 1) return advance(player, 1, true);
      return paused(player, null);
    case 'pause':
      return paused(player, event.reason);
    case 'motion':
      return { ...paused(player, 'user'), reducedMotion: event.reduced };
    case 'tick': {
      if (reducedMotion || !Number.isFinite(event.elapsedMs) || event.elapsedMs <= 0) return player;
      const elapsed = event.elapsedMs * event.speed;
      if (replay) {
        const progress = replay.progress + elapsed / REPLAY_MS;
        return { ...player, replay: progress >= 1 ? undefined : { ...replay, progress } };
      }
      if (player.paused !== null) return player;
      const progress = player.progress + elapsed / duration(event.voice);
      // A long caption can outlast the nominal cue. Keep the picture in place until its last word.
      if (event.waitingOnVoice && progress >= 1) return player;
      return progress >= 1 ? advance(player, 1, true) : { ...player, progress };
    }
    case 'step':
      return advance(player, event.direction, false);
    case 'idea': {
      const target = Math.max(0, Math.min(event.index, event.reveal ? scene.cues.length - 1 : lastOpenIdea(player)));
      return { ...paused(player, 'step'), index: target, revealedThrough: Math.max(target, player.revealedThrough), progress: 1, anchor: {} };
    }
    case 'predict':
      if ((!reducedMotion && player.progress !== 1) || !cue.predict?.choices.some(option => option.id === event.choice) || choices.has(cue.id)) return player;
      return { ...paused(player, 'feedback'), choices: new Map(choices).set(cue.id, event.choice) };
    case 'retry': {
      const step = scene.cues[event.index];
      if (!step?.predict || !choices.has(step.id)) return player;
      const retry = new Map(choices);
      retry.delete(step.id);
      return { ...paused(player, 'prediction'), index: event.index, progress: 1, revealedThrough: event.index, anchor: {}, choices: retry };
    }
    case 'replay':
      return { ...paused(player, reducedMotion ? 'step' : null), progress: 0 };
    case 'select':
      return { ...paused(player, 'select'), anchor: event.anchor };
    case 'version':
      return switchMaterial(paused(player, 'select'), event.id);
    case 'controls': {
      const { id, values, initial } = event;
      if (event.scene !== scene.key || id !== player.material?.id || JSON.stringify(values) === JSON.stringify(player.material.values)) return player;
      const material = { id, values };
      return initial ? { ...player, material } : { ...paused(player, 'experiment'), anchor: {}, material };
    }
    case 'ask':
      return { ...paused(player, 'ask'), waitingFor: event.requestId };
    case 'reply': {
      const { id, moment, action, scene: detour, focus } = event.exchange;
      if (player.waitingFor !== id || moment.scene !== scene.key || moment.cue !== cue.id) return player;
      const held = paused(player, 'answer');
      if (action === 'detour' && detour) return { ...startScene(detour, reducedMotion), parent: held };
      if (action === 'replay') return { ...held, replay: { focus, progress: 0 } };
      if (event.exchange.material) return switchMaterial(held, id);
      return held;
    }
    case 'back': {
      // A question within a detour first closes its own answer, leaving that detour on screen.
      const closeQuestion = player.paused === 'ask' || player.paused === 'answer';
      return { ...paused(closeQuestion ? player : player.parent ?? player, 'restored'), reducedMotion };
    }
  }
}
