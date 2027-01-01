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
import type { CaptionTranslation } from '../../dictation/contracts';
import { count, list, object, oneOf, optionalCount, optionalText, text } from '../wireParse';

export type GuideSubject = { workspaceId: string; lessonId?: string } & (
  | { repo: string; number: number; head: string; revision?: string }
  | { taskId: string }
  | { artifactId: string; pageId: string }
  | { topicId: string }
);

export type GuideLibraryEntry = { subject: GuideSubject; title: string; head: string; questions: number; updatedAt: string };

export type GuideMaterial = { title: string; html: string };
export type GuideMaterialState = { id: string; values: Record<string, string> };

/** Scene and cue identify a particular diagram. A question can further identify an object or line in one of its sources. */
export type GuideMoment = {
  scene: string;
  cue: string;
  progress: number;
  selected?: string;
  source?: string;
  line?: number;
  /** Zero identifies the test, then each change in order, then verification. */
  exerciseStep?: number;
  choice?: string;
  material?: GuideMaterialState;
};

export type GuideRequest = { requestId: string; version: number } & (
  | { action: 'open'; question?: string; context?: string }
  | { action: 'teach'; chapter: string }
  | { action: 'ask'; question: string; thread?: string; moment: GuideMoment }
);
export type GuideNote = { text: string; moment: GuideMoment };
export type GuideInteraction = 'viewed' | 'practice' | 'experiment' | 'source' | 'helpful' | 'unclear' | 'error' | 'complete';
export type GuideRecall = { version: number; recall: string; moment?: GuideMoment; notes?: GuideNote[]; interaction?: GuideInteraction };
export type GuideActivity = { at: string; kind: string; text: string; moment?: GuideMoment; requestId?: string; thread?: string };

export type GuideBridge = {
  translateGuideCaptions: (from: string, to: string, captions: string[]) => Promise<CaptionTranslation>;
  downloadGuideTranslation: (from: string, to: string) => Promise<void>;
  listGuides: (workspaceId: string) => Promise<GuideLibraryEntry[]>;
  getGuide: (subject: GuideSubject) => Promise<GuideView>;
  /** Starts a job, a question with the files added to it. Read again while running holds the request ID. */
  startGuide: (subject: GuideSubject, request: GuideRequest, files?: { id: string; title: string }[]) => Promise<GuideView>;
  stopGuide: (subject: GuideSubject, requestId: string) => Promise<GuideView>;
  saveGuideRecall: (subject: GuideSubject, memory: GuideRecall) => Promise<GuideView>;
};

export type GuideView = {
  version: number;
  lesson: GuideLesson | null;
  running: string | null;
  failure: string | null;
};

export type GuideChapter = { key: string; title: string; stage?: 'learn' | 'trace' | 'build' | 'review' };

export type GuideLesson = {
  head: string;
  base: string | null;
  question: string;
  chapters: GuideChapter[];
  scenes: GuideScene[];
  evidence: { id: string; kind: string; path: string; startLine: number; endLine: number; excerpt: string }[];
  gaps: string[];
  exchanges: GuideExchange[];
  notes: GuideNote[];
  activity?: GuideActivity[];
  changedPaths?: string[];
  recall: string;
  moment: GuideMoment | null;
  /** What the user kept in the guide of an earlier revision, until they take it up here. */
  earlier: { head: string; recall: string; notes: string[] } | null;
};

export type GuideExample = { input: string; cases: { label: string; input?: string; result: string; why: string; cue: string }[] };

export type GuideWorkshop = {
  task: string;
  testSource: string;
  test: string;
  before: string;
  steps: { source: string; change: string; code: string }[];
  verify: string;
};

export type GuideScene = {
  key: string;
  title: string;
  layout: 'flow' | 'comparison' | 'sequence';
  nodes: { id: string; role: 'input' | 'step' | 'decision' | 'output' | 'check'; label: string }[];
  cues: GuideCue[];
  example?: GuideExample;
  workshop?: GuideWorkshop;
  takeaway?: string;
  material?: GuideMaterial;
};

export type GuideCue = {
  id: string;
  /** A few words that name the idea; null in a guide written before ideas had one. */
  title: string | null;
  caption: string;
  basis: 'author' | 'code' | 'test-source' | 'example' | 'counterfactual' | 'opinion';
  sources: string[];
  values: { node: string; text: string }[];
  edges: { id: string; from: string; to: string; label?: string }[];
  focus: string[];
  travel: string[];
  predict?: { question: string; choices: { id: string; label: string; feedback: string }[]; expected: string };
};

export type GuideExchange = {
  id: string;
  thread: string;
  moment: GuideMoment;
  question: string;
  answer: string;
  action: 'answer' | 'replay' | 'detour';
  sources: string[];
  focus: string[];
  scene: GuideScene | null;
  takeaway: string;
  material?: GuideMaterial;
};

function strings(value: unknown, what: string): string[] {
  return list(value, what, entry => text(entry, what));
}

/** Only subject identifiers belong in a URL. In particular, a free topic goes in the opening request body. */
export function guideQuery(subject: GuideSubject, requestId?: string): URLSearchParams {
  const query = new URLSearchParams();
  if ('repo' in subject) {
    query.set('repo', subject.repo);
    query.set('number', String(subject.number));
    query.set('head', subject.head);
    if (subject.revision !== undefined) query.set('revision', subject.revision);
  }
  else if ('taskId' in subject) query.set('taskId', subject.taskId);
  else if ('artifactId' in subject) {
    query.set('artifactId', subject.artifactId);
    query.set('pageId', subject.pageId);
  }
  else query.set('topicId', subject.topicId);
  if (subject.lessonId !== undefined) query.set('lessonId', subject.lessonId);
  if (requestId !== undefined) query.set('requestId', requestId);
  return query;
}

function parseSubject(value: unknown, workspaceId: string): GuideSubject {
  const item = object(value, 'guide subject');
  if (item.workspaceId !== workspaceId || [item.repo, item.taskId, item.artifactId, item.topicId].filter(value => value != null).length !== 1) {
    throw new Error('Malformed guide subject');
  }
  const lessonId = optionalText(item.lessonId, 'lesson ID') ?? undefined;
  if (item.repo != null) {
    return { workspaceId, lessonId, repo: text(item.repo, 'guide repository'), number: count(item.number, 'guide pull request'), head: text(item.head, 'guide head'),
      revision: optionalText(item.revision, 'guide revision') ?? undefined };
  }
  if (item.taskId != null) return { workspaceId, lessonId, taskId: text(item.taskId, 'guide task') };
  if (item.artifactId != null) return { workspaceId, lessonId, artifactId: text(item.artifactId, 'guide artifact'), pageId: text(item.pageId, 'guide page') };
  return { workspaceId, topicId: text(item.topicId, 'guide topic') };
}

export function parseGuideLibrary(value: unknown, workspaceId: string): GuideLibraryEntry[] {
  return list(value, 'guide library', entry => {
    const item = object(entry, 'guide library entry');
    return { subject: parseSubject(item.subject, workspaceId), title: text(item.title, 'guide title'), head: text(item.head, 'guide head'),
      questions: count(item.questions, 'guide questions'), updatedAt: text(item.updatedAt, 'guide time') };
  });
}

function parseMaterial(value: unknown): GuideMaterial {
  const page = object(value, 'interactive material');
  return { title: text(page.title, 'material title'), html: text(page.html, 'material page') };
}

function parseMaterialState(value: unknown): GuideMaterialState {
  const state = object(value, 'material version');
  const id = text(state.id, 'material id');
  const entries = Object.entries(object(state.values, 'material controls'));
  if (!id || id.length > 36 || entries.length > 16) throw new Error('Invalid material state');
  const values: Record<string, string> = {};
  for (const [key, value] of entries) {
    if (!/^[a-zA-Z][a-zA-Z0-9_-]{0,39}$/.test(key) || typeof value !== 'string' || value.length > 200) throw new Error('Invalid material control');
    values[key] = value;
  }
  return { id, values };
}

function parseMoment(value: unknown): GuideMoment {
  const moment = object(value, 'guide moment');
  const progress = count(moment.progress, 'guide progress');
  if (progress < 0 || progress > 1) throw new Error('Malformed guide progress');
  const exerciseStep = optionalCount(moment.exerciseStep, 'exercise step') ?? undefined;
  if (exerciseStep !== undefined && (!Number.isInteger(exerciseStep) || exerciseStep < 0 || exerciseStep > 5
    || moment.source == null || moment.line != null || moment.selected != null)) throw new Error('Malformed exercise step');
  return {
    scene: text(moment.scene, 'guide scene'), cue: text(moment.cue, 'guide cue'), progress,
    selected: optionalText(moment.selected, 'guide selection') ?? undefined, source: optionalText(moment.source, 'guide source') ?? undefined,
    line: optionalCount(moment.line, 'guide line') ?? undefined, exerciseStep, choice: optionalText(moment.choice, 'guide choice') ?? undefined,
    material: moment.material == null ? undefined : parseMaterialState(moment.material),
  };
}

// A composer can hold private notes and unfinished drafts. Serialize only the fields of the chosen operation.
export function guideRequest(request: GuideRequest): GuideRequest {
  const { requestId, version, action } = request;
  switch (action) {
    case 'open': return { requestId, version, action, question: request.question, ...(request.context && { context: request.context }) };
    case 'teach': return { requestId, version, action, chapter: request.chapter };
    case 'ask': return { requestId, version, action, question: request.question, thread: request.thread, moment: parseMoment(request.moment) };
    default: throw new Error('Unknown guide action');
  }
}

function parseNote(value: unknown): GuideNote {
  const note = object(value, 'guide note');
  return { text: text(note.text, 'private note'), moment: parseMoment(note.moment) };
}

export function guideRecall({ version, recall, moment, notes, interaction }: GuideRecall): GuideRecall {
  return { version, recall, moment: moment == null ? undefined : parseMoment(moment), notes: notes?.map(parseNote), interaction };
}

function parseCue(value: unknown): GuideCue {
  const cue = object(value, 'guide cue');
  const gate = cue.predict == null ? null : object(cue.predict, 'prediction');
  return {
    id: text(cue.id, 'cue id'), title: optionalText(cue.title, 'cue title'), caption: text(cue.caption, 'cue caption'),
    basis: oneOf(cue.basis, ['author', 'code', 'test-source', 'example', 'counterfactual', 'opinion'] as const, 'cue basis'),
    sources: strings(cue.sources, 'cue sources'), focus: strings(cue.focus, 'cue focus'), travel: strings(cue.travel, 'cue motion'),
    values: list(cue.values, 'cue values', entry => {
      const item = object(entry, 'cue value');
      return { node: text(item.node, 'value node'), text: text(item.text, 'value text') };
    }),
    edges: list(cue.edges, 'cue edges', entry => {
      const edge = object(entry, 'cue edge');
      return { id: text(edge.id, 'edge id'), from: text(edge.from, 'edge start'), to: text(edge.to, 'edge end'), label: optionalText(edge.label, 'edge label') ?? undefined };
    }),
    predict: gate === null ? undefined : {
      question: text(gate.question, 'prediction question'), expected: text(gate.expected, 'expected answer'),
      choices: list(gate.choices, 'prediction choices', entry => {
        const item = object(entry, 'prediction choice');
        return { id: text(item.id, 'choice id'), label: text(item.label, 'choice label'), feedback: text(item.feedback, 'choice feedback') };
      }),
    },
  };
}

function parseExample(value: unknown, cues: GuideCue[]): GuideExample {
  const example = object(value, 'guide example');
  const cases = list(example.cases, 'guide cases', entry => {
    const item = object(entry, 'guide case');
    const cue = text(item.cue, 'case cue');
    if (!cues.some(step => step.id === cue)) throw new Error('Unknown case cue');
    const input = optionalText(item.input, 'case input') ?? undefined;
    if (input !== undefined && (!input.trim() || input.length > 1200)) throw new Error('Malformed case input');
    return { cue, input, label: text(item.label, 'case label'), result: text(item.result, 'case result'), why: text(item.why, 'case reason') };
  });
  if (cases.length < 2 || cases.length > 4 || new Set(cases.map(item => item.cue)).size !== cases.length) throw new Error('Malformed guide cases');
  return { input: text(example.input, 'example input'), cases };
}

function parseWorkshop(value: unknown): GuideWorkshop {
  const workshop = object(value, 'coding exercise');
  const steps = list(workshop.steps, 'implementation steps', entry => {
    const item = object(entry, 'implementation step');
    return { source: text(item.source, 'step source'), change: text(item.change, 'step change'), code: text(item.code, 'step code') };
  });
  if (!steps.length || steps.length > 4) throw new Error('Malformed implementation steps');
  return {
    task: text(workshop.task, 'coding task'), testSource: text(workshop.testSource, 'test source'), test: text(workshop.test, 'exercise test'),
    before: text(workshop.before, 'expected failure'), steps, verify: text(workshop.verify, 'verification steps'),
  };
}

function parseScene(value: unknown): GuideScene {
  const scene = object(value, 'guide scene');
  const cues = list(scene.cues, 'scene cues', parseCue);
  if (cues.length === 0) throw new Error('Empty guide scene');
  return {
    key: text(scene.key, 'scene key'), title: text(scene.title, 'scene title'), cues,
    example: scene.example == null ? undefined : parseExample(scene.example, cues), takeaway: optionalText(scene.takeaway, 'scene takeaway') ?? undefined,
    workshop: scene.workshop == null ? undefined : parseWorkshop(scene.workshop),
    material: scene.material == null ? undefined : parseMaterial(scene.material),
    layout: oneOf(scene.layout, ['flow', 'comparison', 'sequence'] as const, 'scene layout'),
    nodes: list(scene.nodes, 'scene nodes', entry => {
      const node = object(entry, 'scene node');
      return { id: text(node.id, 'node id'), label: text(node.label, 'node label'), role: oneOf(node.role, ['input', 'step', 'decision', 'output', 'check'] as const, 'node role') };
    }),
  };
}

function parseExchange(value: unknown): GuideExchange {
  const exchange = object(value, 'guide exchange');
  const action = oneOf(exchange.action, ['answer', 'replay', 'detour'] as const, 'guide reply action');
  return {
    id: text(exchange.id, 'guide request'), thread: text(exchange.thread, 'guide thread'), moment: parseMoment(exchange.moment), action,
    question: text(exchange.question, 'guide question'), answer: text(exchange.answer, 'guide answer'), takeaway: text(exchange.takeaway, 'guide takeaway'),
    sources: strings(exchange.sources, 'answer sources'), focus: strings(exchange.focus, 'answer focus'),
    scene: action === 'detour' ? parseScene(exchange.scene) : null,
    material: exchange.material == null ? undefined : parseMaterial(exchange.material),
  };
}

function parseLesson(value: unknown): GuideLesson {
  const lesson = object(value, 'guide lesson');
  const earlier = lesson.earlier == null ? null : object(lesson.earlier, 'earlier guide');
  const scenes = list(lesson.scenes, 'guide scenes', parseScene);
  if (scenes.length === 0) throw new Error('Empty guide lesson');
  return {
    head: text(lesson.head, 'guide head'), base: optionalText(lesson.base, 'guide base'), question: text(lesson.question, 'guide question'),
    chapters: list(lesson.chapters, 'guide chapters', entry => {
      const chapter = object(entry, 'guide chapter');
      const stage = chapter.stage == null ? undefined : oneOf(chapter.stage, ['learn', 'trace', 'build', 'review'] as const, 'chapter stage');
      return { key: text(chapter.key, 'chapter key'), title: text(chapter.title, 'chapter title'), stage };
    }),
    scenes,
    evidence: list(lesson.evidence, 'guide evidence', entry => {
      const item = object(entry, 'guide source');
      return {
        id: text(item.id, 'source id'), kind: text(item.kind, 'source kind'), path: text(item.path, 'source path'),
        startLine: count(item.startLine, 'source start'), endLine: count(item.endLine, 'source end'), excerpt: text(item.excerpt, 'source excerpt'),
      };
    }),
    changedPaths: lesson.changedPaths == null ? undefined : strings(lesson.changedPaths, 'changed paths'),
    gaps: strings(lesson.gaps, 'guide gaps'), exchanges: list(lesson.exchanges, 'guide exchanges', parseExchange),
    notes: list(lesson.notes, 'guide notes', parseNote),
    activity: lesson.activity == null ? undefined : list(lesson.activity, 'guide activity', entry => {
      const item = object(entry, 'guide event');
      return { at: text(item.at, 'event time'), kind: text(item.kind, 'event kind'), text: text(item.text, 'event text'),
        moment: item.moment == null ? undefined : parseMoment(item.moment), requestId: optionalText(item.requestId, 'event request') ?? undefined,
        thread: optionalText(item.thread, 'event thread') ?? undefined };
    }),
    recall: text(lesson.recall, 'guide recall'), moment: lesson.moment == null ? null : parseMoment(lesson.moment),
    earlier: earlier === null ? null : {
      head: text(earlier.head, 'earlier head'), recall: text(earlier.recall, 'earlier recall'), notes: strings(earlier.notes, 'earlier notes'),
    },
  };
}

export function parseGuideView(value: unknown): GuideView {
  const view = object(value, 'guide');
  return {
    version: count(view.version, 'guide version'), lesson: view.lesson == null ? null : parseLesson(view.lesson),
    running: optionalText(view.running, 'running guide request'), failure: optionalText(view.failure, 'guide failure'),
  };
}
