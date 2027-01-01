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
import { flushSync } from 'react-dom';
import type { MaterialState } from '../../artifacts/contracts';
import { assert, changeInput, element, runScenarios, settle, until } from '../../fixtures/harness';
import { createFixtureRoot } from '../../fixtures/reactFixture';
import type { Bridge } from '../../types';
import { workspaceFixture } from '../../workspaces/fixtures/workspace';
import { parseGuideView, type GuideCue, type GuideLesson, type GuideRecall, type GuideRequest, type GuideScene, type GuideSubject, type GuideView } from '../guide/contracts';
import { useComposerLesson } from '../guide/useComposerLesson';
import PullBrief from '../PullBrief';
import { prDetail } from './pullRequest';
import '../../css/confirm-dialog.css';
import '../../css/base.css';
import '../../css/pulls.css';
import '../../css/home-cards.css';
import '../../css/review-summary.css';
import '../../css/tailwind.css';

const cue: GuideCue = {
  id: 'read', title: 'Read the value', caption: 'Compare the submitted value with the limit.', basis: 'code', sources: ['source'],
  values: [{ node: 'value', text: '4' }], edges: [{ id: 'route', from: 'value', to: 'check', label: 'Compare' }],
  focus: ['value'], travel: ['route'],
};
const scene: GuideScene = {
  key: 'bounds', title: 'Trace the boundary', layout: 'flow',
  nodes: [{ id: 'value', role: 'input', label: 'Value' }, { id: 'check', role: 'decision', label: 'Limit' }],
  cues: [cue, {
    ...cue, id: 'compare', title: 'Compare it with four', caption: 'The limit is four.', focus: ['check'],
    predict: { question: 'Will four pass?', choices: [
      { id: 'yes', label: 'Yes', feedback: 'Equality fails a strict comparison.' },
      { id: 'no', label: 'No', feedback: 'Only lower values pass.' },
    ], expected: 'no' },
  }, { ...cue, id: 'result', title: null, caption: 'The handler rejects the value.' }],
};
const detour: GuideScene = {
  ...scene, key: 'equality', title: 'Try equality', layout: 'comparison',
  cues: [{ ...cue, id: 'example', title: 'Three and four', caption: 'Three passes. Four fails.', basis: 'example' }],
};
const checks: GuideScene = { ...scene, key: 'checks', title: 'Review the tests', cues: [cue] };
const original = { title: 'Try the boundary', html: '<label>Value<input name="value" type="number" value="4"></label>' };
const updated = { title: 'Compare inclusive and exclusive boundaries', html: original.html + '<label>Inclusive<input name="inclusive" type="checkbox"></label>' };
const lesson: GuideLesson = {
  head: 'a'.repeat(40), base: 'b'.repeat(40), question: 'Which inputs pass?',
  chapters: [scene, checks].map(({ key, title }) => ({ key, title })), scenes: [scene],
  evidence: [{ id: 'source', path: 'src/limit.ts', kind: 'code', startLine: 7, endLine: 8, excerpt: 'const limit = 4;\nreturn value < limit;' }],
  gaps: ['Only a part of the patch was read.'], exchanges: [], notes: [], recall: 'The limit is exclusive.', moment: null, earlier: null,
};
const HEAD = lesson.head;
const NEXT_HEAD = 'c'.repeat(40);
const workshop = {
  task: 'Accept a value at the boundary with an explicit option.', testSource: 'test', test: 'expect(accepts(4, true)).toBe(true);',
  before: 'The current implementation rejects equality.',
  steps: [
    { source: 'flags', change: 'Keep existing callers on the strict comparison.', code: 'function accepts(value: number, inclusive = false) {' },
    { source: 'source', change: 'Enable equality only when requested.', code: '  return inclusive ? value <= limit : value < limit;\n}' },
  ],
  verify: 'Run the new test and check that accepts(4) still returns false.',
};
const build: GuideLesson = {
  ...lesson, chapters: [
    { key: 'intro', title: 'Meet the limit', stage: 'learn' },
    { key: 'parse', title: 'Read the inputs', stage: 'trace' },
    { key: 'evaluate', title: 'Evaluate the predicate', stage: 'trace' },
    { key: scene.key, title: scene.title, stage: 'build' },
    { key: checks.key, title: checks.title, stage: 'review' },
  ],
  scenes: [{ ...scene, workshop }],
  evidence: [...lesson.evidence,
    { id: 'test', path: 'src/limit.test.ts', kind: 'test-source', startLine: 23, endLine: 23, excerpt: 'expect(accepts(4)).toBe(false);' },
    { id: 'flags', path: 'src/option.ts', kind: 'code', startLine: 15, endLine: 15, excerpt: 'function accepts(value: number) {' }],
  changedPaths: ['src/limit.ts', 'src/limit.test.ts', 'src/option.ts', 'docs/limit.md'],
};

export async function run() {
  const { host, root, dispose } = createFixtureRoot();
  const previous = window.bridge;
  const requests: GuideRequest[] = [];
  const sources: GuideSubject[] = [];
  const sentFiles: { id: string; title: string }[][] = [];
  const saved: GuideRecall[] = [];
  let frame: MaterialState & { html: string } | undefined;
  let controls: ((state: MaterialState) => void) | undefined;
  const edit = (values: Record<string, string>) => {
    assert(frame && controls, 'No live example');
    const state = { id: frame.id, values };
    flushSync(() => controls?.(state));
  };
  const example = () => frame;
  let view: GuideView;
  let number = 0;
  let head = HEAD;
  /** Keeps a request running until `finish`, as a real answer does; the default answers at once. */
  let hold = false;
  let finish: (failure?: string) => void = () => {};
  const answer = (request: GuideRequest, subjectHead: string): GuideLesson => {
    const now = view.version > 0 && view.lesson ? view.lesson : lesson;
    if (request.action === 'open') {
      const last = view.lesson;
      const evidence = [...lesson.evidence];
      if (request.context) evidence.push({ id: 'conversation', kind: 'conversation', path: 'Conversation at lesson start', startLine: 1, endLine: 1, excerpt: request.context });
      return { ...lesson, evidence, head: subjectHead, recall: '', notes: [], exchanges: [], earlier: last && { head: last.head, recall: last.recall, notes: last.notes.map(note => note.text) } };
    }
    if (request.action === 'teach') {
      assert(request.chapter === checks.key, 'Wrong chapter');
      return { ...now, scenes: [...now.scenes, checks] };
    }
    const branch = request.moment.selected === 'check';
    return { ...now, moment: request.moment, exchanges: [...now.exchanges, {
      id: request.requestId, moment: request.moment, thread: request.thread ?? request.requestId, question: request.question,
      answer: 'Equality is rejected.', takeaway: 'Check equal inputs.', action: branch ? 'detour' : 'answer',
      scene: branch ? detour : null, focus: ['check'], sources: ['source'],
      material: request.question.includes('interactive') ? updated : undefined,
    }] };
  };
  const bridge = {
    showLessonMaterial: async target => {
      if ('html' in target) frame = target;
      else if (target.action === 'close' && frame?.id === target.id) frame = undefined;
    },
    onLessonMaterialChange: listener => {
      controls = listener;
      return () => { controls = undefined; };
    },
    getWorkspace: async () => workspaceFixture({ id: 'example' }),
    fetchPullRequestDetailByRef: async (repo, number, route, preview) => {
      assert(route === 'example' && preview && repo === 'contributor/project', 'Expected a read of the workspace PR');
      return prDetail({ repo, number, headSha: HEAD });
    },
    getBrief: async () => ({ artifactId: null, writingSince: null, failure: null, pages: [] }),
    getBriefRules: async () => ({ everywhere: '', repository: '', builtIn: [] }),
    getModelSettings: workspaceId => {
      assert(workspaceId === 'example', 'The box should show the model of this repository');
      return new Promise<never>(() => {});
    },
    fetchPrDiffFiles: async () => [
      { filename: 'src/limit.ts', status: 'modified', additions: 9, deletions: 3, patch: null },
      { filename: 'docs/limit.md', status: 'modified', additions: 2, deletions: 0, patch: null },
    ],
    pickAgentDraftAttachments: async () => ({ images: [{ id: 'picture', name: 'plan.png', mediaType: 'image/png' as const, bytes: new Uint8Array([1]) }], text: '', pageIds: [] }),
    discardAgentDraftAttachments: async () => {},
    getGuide: async subject => {
      if (subject.lessonId && !requests.length) view = { version: 0, lesson: null, running: null, failure: null };
      return parseGuideView(view);
    },
    startGuide: async (subject, request, files) => {
      assert('head' in subject && subject.head === head && subject.number === number, 'Wrong pull request or head');
      assert(request.version === view.version, 'Stale lesson request');
      requests.push(request);
      sources.push(subject);
      sentFiles.push(files ?? []);
      const prior = view;
      const done = (failure?: string) => {
        view = failure === undefined ? { version: prior.version + 1, lesson: answer(request, subject.head), failure: null, running: null } : { ...prior, failure, running: null };
      };
      view = { ...prior, failure: null, running: request.requestId };
      if (hold) finish = done;
      else done();
      // A fresh guide crosses the same running-job poll as a real one.
      return parseGuideView(hold || request.action === 'open' ? { ...prior, failure: null, running: request.requestId } : view);
    },
    stopGuide: async () => {
      view = { ...view, running: null };
      return parseGuideView(view);
    },
    saveGuideRecall: async (_subject, memory) => {
      assert(view.lesson && memory.version === view.version && view.version > 0, 'Saved against the wrong version');
      saved.push(memory);
      const { notes, moment } = view.lesson;
      view = { ...view, version: view.version + 1, lesson: { ...view.lesson, recall: memory.recall, notes: memory.notes ?? notes, moment: memory.moment ?? moment } };
      return parseGuideView(view);
    },
  } satisfies Partial<Bridge>;
  Object.defineProperty(window, 'bridge', { configurable: true, value: bridge });
  Object.defineProperty(window, 'speechSynthesis', { configurable: true, value: undefined });
  const button = (label: string) => {
    const found = [...host.querySelectorAll<HTMLButtonElement>('button')]
      .find(item => !item.closest('[inert]') && (item.getAttribute('aria-label') ?? item.textContent?.trim()) === label);
    assert(found, `Missing button: ${label}`);
    return found;
  };
  const click = (label: string) => {
    const target = button(label);
    assert(!target.disabled, `${label} is off`);
    flushSync(() => target.click());
  };
  const inView = <T extends Element = HTMLElement>(selector: string) => {
    const found = [...host.querySelectorAll<T>(selector)].find(item => !item.closest('[inert]'));
    assert(found, `Missing ${selector} in view`);
    return found;
  };
  const shown = () => host.querySelector('.pg')?.textContent ?? '';
  const topic = () => host.querySelector('.guide-diagram')?.ariaLabel;
  const press = (key: string) => {
    flushSync(() => element('.pg-reader', host).dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })));
  };
  const type = (label: string, text: string) => flushSync(() => changeInput(inView<HTMLTextAreaElement>(`textarea[aria-label="${label}"]`), text));
  const visit = async (tab: string) => {
    click(tab);
    await settle();
  };
  const render = () => flushSync(() => root.render(
    <PullBrief workspaceId="example" accountId={2} repo="owner/repo" number={number} title="Reject values at the limit" author="Riley" headSha={head} active>
      {brief => <section className="sm-col sm-review">{brief?.guide?.(false)}</section>}
    </PullBrief>));
  const mount = async (state: 'new' | 'ready' | 'stale' = 'ready', content = lesson) => {
    flushSync(() => root.render(null));
    head = state === 'stale' ? NEXT_HEAD : HEAD;
    hold = false;
    view = { version: state === 'ready' ? 1 : 0, lesson: state === 'new' ? null : content, failure: null, running: null };
    number++;
    requests.length = 0;
    sentFiles.length = 0;
    saved.length = 0;
    host.style.cssText = 'display:flex;flex-direction:column;width:1100px;height:740px';
    render();
    await settle();
    assert(!requests.length && !host.querySelector('.pg'), 'Opening Summary should not write a guide');
    click(state === 'new' ? 'Open' : state === 'ready' ? 'Resume guide' : 'Revisit guide');
    await until(() => !!host.querySelector('.pg-welcome, .guide-diagram'), 'No reader after opening');
    await settle();
  };
  const read = async (content = lesson) => {
    await mount('ready', content);
    await until(() => !!topic(), 'No lesson after opening');
  };
  let accepted = 0;
  function FromConversation({ text, context }: { text: string; context: string }) {
    const learn = useComposerLesson({ subject: { workspaceId: 'example', topicId: '' }, title: 'Workspace', context: () => context });
    const file = { id: 'plan', title: 'Plan', draft: 'do not send' };
    return <><button type="button" onClick={() => learn.start(text, () => accepted++, [file])}>Start from chat</button>{learn.reader}</>;
  }
  const startInWorkspace = (text: string) => {
    flushSync(() => root.render(null));
    head = HEAD;
    number = 17;
    requests.length = sources.length = sentFiles.length = accepted = 0;
    view = { version: 0, lesson: null, running: null, failure: null };
    hold = true;
    flushSync(() => root.render(<FromConversation text={text} context="A question about the boundary" />));
    button('Start from chat').focus();
    click('Start from chat');
  };
  const dialogClick = (label: string) => flushSync(() => element<HTMLButtonElement>(`dialog[open] button[aria-label="${label}"]`).click());
  try {
    return await runScenarios([
      ['a bare command asks for a goal and keeps the original draft on cancel and stop', async () => {
        startInWorkspace('/learn');
        await until(() => !!document.querySelector('dialog[open] textarea'), 'No learning goal');
        assert(!requests.length && document.activeElement?.ariaLabel === 'Learning goal', 'Started a blank lesson or lost keyboard focus');
        flushSync(() => element('dialog[open]').dispatchEvent(new Event('cancel', { cancelable: true })));
        assert(!document.querySelector('dialog[open]') && !accepted && !requests.length, 'Cancel consumed the draft');
        click('Start from chat');
        flushSync(() => changeInput(element<HTMLTextAreaElement>('dialog[open] textarea'), 'Trace PR #17'));
        dialogClick('Start lesson');
        await until(() => !!requests.length && !!document.querySelector('dialog .pg-welcome button:enabled'), 'The goal did not open a PR lesson');
        flushSync(() => element<HTMLButtonElement>('dialog .pg-welcome button:enabled').click());
        await until(() => !view.running, 'Stop did not reach the lesson');
        dialogClick('Back to conversation');
        assert(!accepted && document.activeElement === button('Start from chat'), 'Stop lost the draft or focus');
      }],
      ['natural language pins one workspace PR, keeps the opening context and clears the draft only after success', async () => {
        startInWorkspace('Walk me through PR #17');
        await until(() => requests.length === 1, 'No lesson request');
        const source = sources[0], request = requests[0];
        assert('repo' in source && source.repo === 'contributor/project' && !!source.lessonId && source.head === HEAD, 'Expected a new goal on this PR');
        assert(request.action === 'open' && request.question === 'Walk me through PR #17' && request.context === 'A question about the boundary', 'Lost the goal or conversation');
        assert(sentFiles[0][0].id === 'plan' && !('draft' in sentFiles[0][0]) && !accepted, 'Unrelated state sent or draft lost');
        flushSync(() => root.render(<FromConversation text="Changed" context="A later message" />));
        finish();
        await until(() => accepted === 1 && !!document.querySelector('dialog[open] .guide-diagram'), 'Lesson did not open');
        assert(requests.length === 1 && element('dialog .pg').getBoundingClientRect().height > 400, 'Recreated or collapsed reader');
        flushSync(() => document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: '?', bubbles: true, cancelable: true })));
        await until(() => document.activeElement instanceof HTMLTextAreaElement, 'Cannot ask from the keyboard on arrival');
        dialogClick('Sources');
        const context = element<HTMLButtonElement>('dialog button[title="Conversation at lesson start"]');
        assert(context.checkVisibility(), 'The conversation was hidden');
        flushSync(() => context.click());
        assert(element('dialog .guide-evidence').textContent?.includes('A question about the boundary'), 'Lost the saved conversation excerpt');
        dialogClick('Back to conversation');
        assert(!document.querySelector('dialog[open]') && accepted === 1, 'Did not return to conversation');
      }],
      ['does not substitute another repository or a generic lesson for a mismatched PR link', async () => {
        startInWorkspace('/learn https://example.org/owner/repo/pull/17');
        await until(() => !!document.querySelector('dialog')?.textContent?.includes('watches this repository'), 'Mismatch was not explained');
        assert(!requests.length && !accepted, 'Used the wrong source');
      }],
      ['prepares only on request and fits beside the review and in a narrow pane', async () => {
        await mount('new');
        await until(() => !!topic(), 'No first example');
        assert(requests.length === 1 && requests[0].action === 'open', 'Expected one request for a new guide');
        assert(shown().includes('Reject values at the limit') && shown().includes(lesson.question), 'Missing source or goal');
        click('Show review alongside');
        await settle();
        const review = element('.sm-review', host).getBoundingClientRect();
        const guide = element('.pg', host);
        assert(review.width > 0 && guide.getBoundingClientRect().left >= review.right, 'Guide covers the review');
        click('Hide review');
        host.style.width = '360px';
        await settle();
        for (const selector of ['.pg-head', '.pg-layout', '.pg-main', '.pg-content', '.pg-ask', '.guide-diagram']) {
          const region = inView(selector);
          assert(region.clientWidth > 0 && region.scrollWidth <= region.clientWidth + 1, 'Overflow in ' + selector);
        }
        click('Topics');
        await settle();
        assert(inView('.pg-outline').clientWidth > 0, 'Narrow reader lost the topics');
        click('Close topics');
        click('Back to Agent review');
        await settle();
        assert(!host.querySelector('.pg') && button('Resume guide').isConnected, 'Summary lost the guide');
      }],
      ['starts a separate lesson on this revision with a learner’s own goal', async () => {
        await read();
        click('New lesson');
        type('Learning goal', 'Teach the boundary conditions before I review.');
        click('Start lesson');
        await until(() => requests.length === 1, 'No lesson for a different goal');
        assert(requests[0].action === 'open' && requests[0].question === 'Teach the boundary conditions before I review.' && requests[0].version === 0, 'Lost goal or reused the earlier guide');
        await until(() => !!topic(), 'Focused lesson did not open');
      }],
      ['introduces each stage once and teaches a change test first with an inspectable source at every step', async () => {
        await read(build);
        const stages = [...host.querySelectorAll('.pg-stage')].map(item => item.textContent);
        assert(stages.join() === 'Learn the basics,Trace execution,Write the code,Review the change', 'The outline lost a stage or repeated one');
        assert(inView('.pg-kicker').textContent?.includes('Write the code · Topic 4 of 5'), 'No stage in the header');
        click('Coding exercise');
        await settle();
        assert(document.activeElement === inView('.pg-workshop'), 'Did not jump to the exercise');
        assert(inView('.pg-workshop__test pre code').textContent === workshop.test && shown().includes(workshop.before), 'Test or expected failure missing');
        assert(!shown().includes(workshop.steps[0].change) && !shown().includes(workshop.verify), 'The solution was given away');
        click('Show change 1 of 2');
        await settle();
        assert(inView('.pg-workshop__step pre code').textContent === workshop.steps[0].code && !shown().includes(workshop.steps[1].change), 'Wrong change');
        click('option.ts · 15');
        await settle();
        assert(shown().includes('Passages cited from 3 of 4') && shown().includes('src/option.ts'), 'The test or implementation was missing from the cited files');
        click('Back to exercise');
        await settle();
        assert(document.activeElement === inView('.pg-workshop__step'), 'Inspecting a source lost the exercise step');
        click('Show change 2 of 2');
        assert(shown().includes(workshop.steps[1].code) && !shown().includes(workshop.verify), 'The verification was revealed early');
        click('Show how to verify');
        await settle();
        assert(inView('.pg-workshop__verify').textContent?.includes(workshop.verify), 'Missing verification');
        click('Start over');
        assert(!host.querySelector('.pg-workshop__step, .pg-workshop__verify') && !requests.length, 'Restart made a request or left a solution visible');
      }],
      ['pins an editable question to the coding step and keeps the exercise visible', async () => {
        await read(build);
        click('Show change 1 of 2');
        await settle();
        click('Ask about change 1 of 2');
        await settle();
        const draft = inView<HTMLTextAreaElement>('.pg-ask textarea');
        assert(document.activeElement === draft && draft.value.includes('implementation step 1') && draft.value.includes('option.ts · 15'), 'Missing question context');
        assert(!requests.length && shown().includes('Ask about Change 1 · option.ts · 15'), 'The question was sent without permission or lost its location');
        type('Question', draft.value + ' Will callers see a behavior change?');
        click('Send question');
        await until(() => !!host.querySelector('.pg-answer .pg-words'), 'No reply about the implementation');
        const request = requests[0];
        assert(request.action === 'ask' && request.moment.source === 'flags' && request.moment.scene === scene.key && request.moment.exerciseStep === 1, 'Wrong coding source');
        assert(!!host.querySelector('.pg-workshop__step .pg-saved') && !host.querySelector('.pg-idea .pg-saved'), 'Reply was attached to the wrong step');
        assert(view.lesson, 'The reply was not saved');
        await read(view.lesson);
        assert(document.activeElement === inView('[data-exercise-step="1"]'), 'Reopening did not reveal the change');
        click('Start over');
        await visit('Questions');
        click('Show in lesson · Change 1 · option.ts · 15');
        await settle();
        assert(document.activeElement === inView('[data-exercise-step="1"]'), 'The question opened the file instead of the coding exercise');
        await visit('Questions');
        click('Follow up');
        await settle();
        type('Question', 'How do I check the default?');
        click('Send question');
        await until(() => !!host.querySelector('.pg-answer .pg-words'), 'No answer to the follow-up');
        const next = requests[0];
        assert(next.action === 'ask' && next.moment.exerciseStep === 1 && next.thread === request.requestId, 'The follow-up lost its coding context');
      }],
      ['separates test and verification drafts and reopens verification from activity even when both cite the same file', async () => {
        const moment = { scene: scene.key, cue: cue.id, progress: 1, source: 'test', exerciseStep: 3 };
        await read({ ...build, activity: [{ kind: 'viewed', at: new Date().toISOString(), text: 'Verify', moment }] });
        click('Ask about the test');
        await settle();
        type('Question', 'Unsaved question about the test');
        await visit('Activity');
        click('Verification · limit.test.ts · 23');
        await settle();
        assert(document.activeElement === inView('.pg-workshop__verify'), 'Activity lost the verification step');
        click('Ask about verification');
        await settle();
        const draft = inView<HTMLTextAreaElement>('.pg-ask textarea').value;
        assert(draft.includes('verify my solution') && !draft.includes('Unsaved question'), 'The test and verification shared a draft');
        click('Send question');
        await until(() => !!host.querySelector('.pg-workshop__verify .pg-saved'), 'The answer was not shown at verification');
        const request = requests[0];
        assert(request.action === 'ask' && request.moment.source === 'test' && request.moment.exerciseStep === 3, 'The wrong verification question was submitted');
        click('Ask about the test');
        await settle();
        assert(inView<HTMLTextAreaElement>('.pg-ask textarea').value.includes('Unsaved question about the test'), 'The test draft was lost');
        click('Send question');
        await until(() => !!host.querySelector('.pg-workshop__test .pg-saved'), 'The answer was not shown by the test');
        const test = requests[1];
        assert(test.action === 'ask' && test.moment.exerciseStep === 0 && test.moment.source === 'test', 'The test step was lost');
      }],
      ['lets readers try a saved exercise in a narrow pane without modifying a previous revision', async () => {
        const test = '// <em>One case for each boundary</em>\n' + 'expect(accepts(4, true)).toBe(true);\n'.repeat(18);
        await mount('stale', { ...build, scenes: [{ ...scene, workshop: { ...workshop, test } }] });
        click('Read previous lesson');
        host.style.width = '360px';
        await settle();
        click('Show change 1 of 2');
        click('Show change 2 of 2');
        click('Show how to verify');
        await settle();
        assert(!host.querySelector('.pg-workshop__ask') && !requests.length && !saved.length, 'Older exercise accepts changes');
        const snippet = inView('.pg-workshop__test pre code');
        assert(snippet.textContent === test && snippet.querySelector('.hljs-comment') && !snippet.querySelector('em'), 'A long example lost highlighting or interpreted markup');
        for (const selector of ['.pg-workshop', '.pg-workshop__step pre', '.pg-kicker']) {
          const area = inView(selector);
          assert(area.scrollWidth <= area.clientWidth + 1, 'Clipped exercise in ' + selector);
        }
      }],
      ['keeps a four-stage trace readable on desktop and in the narrow review pane', async () => {
        const flow: GuideScene = {
          ...scene, nodes: [...scene.nodes, { id: 'apply', label: 'Apply the condition', role: 'step' }, { id: 'out', label: 'Items returned', role: 'output' }],
          cues: [{ ...cue, edges: [...cue.edges, { id: 'use', from: 'check', to: 'apply' }, { id: 'emit', from: 'apply', to: 'out' }] }],
        };
        await mount('stale', { ...lesson, scenes: [flow] });
        click('Read previous lesson');
        await settle();
        const flowDirection = () => getComputedStyle(inView('.gd-graph')).flexDirection;
        assert(flowDirection() === 'row', 'The trace is too tall to see with its explanation');
        assert(getComputedStyle(inView('.gd-node')).opacity === '1', 'Older diagrams are faded');
        host.style.width = '360px';
        await settle();
        assert(flowDirection() === 'column', 'Four nodes do not fit across a narrow pane');
      }],
      ['asks about a changed path beyond the initial citations without sending it automatically', async () => {
        await read({ ...lesson, changedPaths: ['src/limit.ts', 'src/checks.ts'] });
        await visit('Sources');
        assert(shown().includes('1 of 2 changed files'), 'Counted uncited files as reviewed');
        flushSync(() => inView<HTMLInputElement>('.pg-more input').click());
        assert(inView('.pg-more').querySelectorAll('.pg-row').length === 1, 'Uncited file filter did not restrict paths');
        const find = inView<HTMLInputElement>('.pg-search');
        flushSync(() => changeInput(find, 'checks'));
        flushSync(() => inView<HTMLButtonElement>('.pg-more .pg-row').click());
        await settle();
        const question = inView<HTMLTextAreaElement>('.pg-ask textarea');
        assert(!requests.length && question.value.includes('src/checks.ts'), 'Path was lost or question sent without asking');
        click('Send question');
        await until(() => !!host.querySelector('.pg-answer .pg-words'), 'No answer for another file');
      }],
      ['checks the exact case and shows practice inputs beside the choices', async () => {
        const example = { input: '3 < 4', cases: [
          { label: 'Below', cue: cue.id, result: 'true', why: 'Three is smaller.' },
          { label: 'At limit', cue: 'result', input: '4 < 4', result: 'false', why: 'Equality fails.' },
        ] };
        await read({ ...lesson, scenes: [{ ...scene, example }] });
        assert(inView('.pg-given').textContent === '4', 'Practice requires scrolling back to an earlier diagram');
        click('At limit');
        click('Check this case');
        await until(() => inView<HTMLTextAreaElement>('.pg-ask textarea').value.includes('closest passing'), 'No case check draft');
        assert(requests.length === 0, 'Checking an example bypassed Send');
        click('Send question');
        await until(() => !!host.querySelector('.pg-answer .pg-words'), 'No case answer');
        assert(requests[0].action === 'ask' && requests[0].moment.cue === 'result', 'Check sent the wrong input');
      }],
      ['preserves a stopped follow-up and retries it on the original line and thread', async () => {
        const moment = { scene: scene.key, cue: cue.id, source: 'source', line: 8, progress: 1 };
        const event = { at: new Date().toISOString(), kind: 'asked', requestId: crypto.randomUUID(), thread: crypto.randomUUID(), moment, text: 'What about ten?' };
        await read({ ...lesson, activity: [event], exchanges: [{ id: event.thread, thread: event.thread, moment, question: 'What about 5?', answer: 'Rejected.',
          action: 'answer', sources: ['source'], focus: [], scene: null, takeaway: 'Five is too large.' }] });
        await visit('Activity');
        assert(inView('.pg-event').textContent?.includes(event.text), 'Unanswered question absent from activity');
        await visit('Questions');
        click('Retry question');
        await settle();
        const [request] = requests;
        assert(request.action === 'ask' && request.requestId === event.requestId && request.thread === event.thread && request.moment.line === 8, 'Retry lost its thread or source');
        await visit('Questions');
        assert(!shown().includes('Unanswered') && shown().includes('Equality is rejected.'), 'No saved reply');
      }],
      ['ties the result, diagram and question to the same example and restores it from history', async () => {
        const boundary = 'SELECT 4 < 4';
        const example = { input: 'SELECT 3 < 4', cases: [
          { label: 'Below limit', cue: cue.id, result: 'true', why: 'Three is smaller than four.' },
          { label: 'At limit', cue: 'result', input: boundary, result: 'false', why: 'The boundary is excluded.' },
        ] };
        const cues = [{ ...cue, values: [{ node: 'value', text: '3' }] }, ...scene.cues.slice(1)];
        await read({ ...lesson, scenes: [{ ...scene, cues, example, takeaway: 'Test the boundary.' }] });
        const input = () => inView('.pg-io code').textContent;
        assert(input() === example.input, 'Missing the shared input');
        press('ArrowDown');
        assert(!host.querySelector('.pg-io'), 'A later step kept the input of an unrelated case');
        click('At limit');
        assert(input() === boundary && inView('.pg-io').textContent?.includes('false') && shown().includes(example.cases[1].why), 'Wrong case');
        press('?');
        await settle();
        assert(document.activeElement === inView('.pg-ask textarea'), 'Shortcut did not focus the question field');
        type('Question', 'Why false?');
        hold = true;
        click('Send question');
        await settle();
        click('Below limit');
        finish();
        await until(() => shown().includes('New answer'), 'No quiet answer indicator');
        assert(input() === example.input && inView('.pg-io').textContent?.includes('true'), 'Reply interrupted reading');
        await visit('Questions');
        click('Show in lesson · At limit · The handler rejects the value');
        await settle();
        assert(input() === boundary && inView('.pg-io').textContent?.includes('false'), 'Did not restore selected case');
        click('Saved answer · Why false?');
        await until(() => document.activeElement === host.querySelector('.pg-exchange'), 'Did not focus the saved answer');
        click('Show in lesson · At limit · The handler rejects the value');
        click('Add to recall');
        await settle();
        assert(inView<HTMLTextAreaElement>('textarea[aria-label="What to keep"]').value.includes('Test the boundary.'), 'Missing takeaway');
      }],
      ['asks for the first interactive example in a topic, without sending a suggestion automatically', async () => {
        await read();
        press('?');
        await settle();
        click('Make this interactive');
        assert(!requests.length && inView<HTMLTextAreaElement>('.pg-ask textarea').value === 'Make this interactive', 'The learner could not edit the request');
        click('Send question');
        await until(() => example()?.html === updated.html, 'No interactive example after the answer');
        assert(shown().includes('Example v1') && shown().includes('Walkthrough') && topic() === scene.title, 'Lost the walkthrough or version');
        assert(!host.querySelector('input[name="inclusive"]'), 'Injected the generated page into the reader');
        await visit('Questions');
        click('Show in lesson · Read the value');
        assert(!example() && topic() === scene.title, 'The original question opened the later example');
        click('Open interactive example');
        assert(example()?.html === updated.html, 'Could not get back to the new example');
      }],
      ['saves edits, opens the revised example, restores inputs and follows up on the result', async () => {
        await read({ ...lesson, scenes: [{ ...scene, material: original }] });
        assert(example()?.html === original.html && shown().includes('Inputs are saved'), 'Missing initial example or disclosure');
        edit({ value: '4' });
        edit({ value: '6' });
        edit({ value: '9' });
        await visit('Activity');
        await until(() => !!saved.length, 'No experiment in the activity log');
        assert(saved.length === 1 && saved[0].interaction === 'experiment' && saved[0].moment?.material?.values.value === '9', 'Expected one final snapshot');
        await visit('Read');
        click('Ask for a change');
        await settle();
        const draft = inView<HTMLTextAreaElement>('.pg-ask textarea');
        assert(document.activeElement === draft && draft.value.includes('interactive') && !requests.length, 'Did not focus the draft');
        type('Question', draft.value + 'include the boundary.');
        click('Send question');
        await until(() => example()?.html === updated.html, 'No revised example');
        const first = requests[0];
        assert(first.action === 'ask' && first.moment.material?.id === 'original' && first.moment.material.values.value === '9', 'Missing example state in the question');
        const version = () => inView<HTMLSelectElement>('select[aria-label="Example version"]');
        assert(version().value === first.requestId && version().options.length === 2 && shown().includes('Updated example'), 'No revision selector or update notice');
        host.style.width = '360px';
        await settle();
        for (const selector of ['.pg-material', '.pg-material__bar', '.pg-ask']) {
          const region = inView(selector);
          assert(region.scrollWidth <= region.clientWidth + 1, 'Overflow in ' + selector);
        }
        flushSync(() => { version().value = 'original'; version().dispatchEvent(new Event('change', { bubbles: true })); });
        assert(example()?.html === original.html && example()?.values.value === '9', 'Switching back lost the original input');
        edit({ value: '9' });
        edit({ value: '10' });
        await visit('Questions');
        click('Restore inputs · Example v1 · value = 9');
        assert(example()?.values.value === '9', 'The question did not restore the exact inputs');
        await visit('Questions');
        click('Open version 2');
        assert(example()?.html === updated.html && !Object.keys(example()?.values ?? {}).length, 'The new example inherited stale values');
        click('View question');
        await settle();
        click('Follow up');
        await settle();
        edit({ value: '9', inclusive: 'false' });
        edit({ value: '4', inclusive: 'true' });
        type('Question', 'Why does four pass now?');
        click('Send question');
        await until(() => requests.length === 2, 'Missing follow-up');
        const follow = requests[1];
        assert(follow.action === 'ask' && follow.thread === first.requestId && follow.moment.material?.id === first.requestId
          && follow.moment.material.values.inclusive === 'true', 'Follow-up lost the new version, input or thread');
        await settle();
        assert(view.lesson, 'Lost the updated lesson');
        await read(view.lesson);
        assert(example()?.html === updated.html && example()?.values.inclusive === 'true', 'Reopening lost the edited revision');
      }],
      ['keeps a later experiment on screen if the teacher answers an earlier one', async () => {
        await read({ ...lesson, scenes: [{ ...scene, material: original }] });
        edit({ value: '4' });
        hold = true;
        type('Question', 'Add an inclusive option to this interactive example.');
        click('Send question');
        await settle();
        edit({ value: '2' });
        finish();
        await until(() => shown().includes('Updated example · View questions'), 'No update notice');
        assert(example()?.html === original.html && !host.querySelector('.pg-answer'), 'A late revision interrupted the experiment');
        click('Updated example · View questions');
        click('Open version 2');
        assert(example()?.html === updated.html, 'The late revision is not available in Questions');
      }],
      ['tries a practice question again and records both attempts at the same step', async () => {
        await read();
        click('Yes');
        await settle();
        assert(inView('.pg-question').textContent?.includes('Equality fails'), 'Missing feedback');
        click('Try again');
        assert(!shown().includes('The handler rejects') && !button('No').disabled, 'Retry revealed the answer');
        click('No');
        await settle();
        assert(saved.filter(item => item.interaction === 'practice').map(item => item.moment?.choice).join() === 'yes,no', 'Practice attempts missing');
      }],
      ['keeps a long example readable and labels a hypothetical output beside its input', async () => {
        const input = Array.from({ length: 15 }, (_, i) => `SELECT ${i} AS value`).join('\nUNION ALL\n');
        const example = { input: 'SELECT 4 < 4', cases: [
          { label: 'Actual', cue: cue.id, result: 'false', why: 'The ordinary case.' },
          { label: 'If rewritten', cue: 'result', input, result: '15 rows accepted', why: 'The rewrite discarded the comparison.' },
        ] };
        const changed: GuideCue = { ...cue, id: 'result', basis: 'counterfactual' };
        await read({ ...lesson, scenes: [{ ...scene, cues: [cue, changed], example }] });
        click('If rewritten');
        const area = inView('.pg-io');
        const query = inView('.pg-io code');
        assert(area.textContent?.includes('Hypothetical result') && query.textContent === input, 'The hypothetical output looks like an observed result');
        assert(query.getBoundingClientRect().top >= area.getBoundingClientRect().top, 'The beginning of the example is inaccessible');
        area.scrollTop = area.scrollHeight;
        assert(query.getBoundingClientRect().bottom <= area.getBoundingClientRect().bottom + 1, 'The end of the example is inaccessible');
        click('Actual');
        assert(!inView('.pg-io').textContent?.includes('Hypothetical result'), 'A later case inherited the hypothetical label');
      }],
      ['wraps long case labels, prediction choices and topic titles in a narrow pane', async () => {
        const example = { input: 'SELECT 4 < 4', cases: [
          { label: 'Check the current condition at the exact upper boundary', cue: cue.id, result: 'false', why: 'Strict comparison.' },
          { label: 'Below limit', cue: 'result', result: 'true', why: 'Three passes.' },
        ] };
        const predict = scene.cues[1].predict;
        assert(predict, 'Missing prediction');
        const choices = [{ ...predict.choices[0], label: 'All four items pass because the comparison includes the last value.' }, predict.choices[1]];
        const cues = [cue, { ...scene.cues[1], predict: { ...predict, choices } }, scene.cues[2]];
        const title = 'How can we test both the exact upper boundary and one input immediately below the limit?';
        await read({ ...lesson, scenes: [{ ...scene, cues, example }], chapters: [lesson.chapters[0], { key: checks.key, title }] });
        host.style.width = '360px';
        await settle();
        for (const selector of ['.pg-lab__cases', '.pg-question', '.pg-actions']) {
          const option = inView(selector + ' button');
          assert(option.scrollWidth <= option.clientWidth + 1 && option.scrollHeight <= option.clientHeight + 1, 'Clipped label in ' + selector);
        }
      }],
      ['reveals the reasoning and takeaway after a skipped prediction without recording a guess', async () => {
        const reason = { ...cue, id: 'reason', title: 'Inspect the rejected value', caption: 'An inclusive condition would accept four.' };
        const takeaway = 'Verify both sides of the boundary.';
        await read({ ...lesson, scenes: [{ ...scene, cues: [...scene.cues, reason], takeaway }] });
        assert(!shown().includes(reason.caption) && !shown().includes(takeaway), 'The result leaked before prediction');
        click('Show outcome');
        assert(shown().includes(reason.caption) && shown().includes(takeaway), 'The rest of the topic disappeared');
        press('ArrowLeft');
        press('ArrowRight');
        press('ArrowRight');
        assert(inView('.pg-steps [aria-current]').textContent === '4', 'Revisiting the question hid the explanation');
        assert(!saved.some(item => item.interaction === 'practice'), 'Showing a result submitted a practice answer');
      }],
      ['asks about one object, unfolds a closer look and returns to the same frame', async () => {
        await read();
        flushSync(() => inView<HTMLButtonElement>('.gd-node[data-object="check"]').click());
        type('Question', 'Show equality');
        click('Send question');
        await until(() => topic() === detour.title, 'No closer look');
        const [request] = requests;
        assert(request.action === 'ask' && request.question === 'Show equality' && request.moment.selected === 'check', 'Object context missing');
        assert(request.moment.scene === scene.key && request.moment.cue === cue.id, 'Asked about the wrong idea');
        click('Keep this');
        await settle();
        click('Save');
        await settle();
        assert(saved[0]?.recall === lesson.recall + '\n\nCheck equal inputs.', 'Did not keep the takeaway');
        await visit('Read');
        click('Back to ' + scene.title);
        assert(topic() === scene.title && inView('.gd-node[data-object="check"]').ariaPressed === 'true', 'The frame changed');
        await visit('Questions');
        click('Open example');
        assert(topic() === detour.title, 'The question lost its example');
      }],
      ['asks about a code line and follows up in its original thread', async () => {
        await mount();
        await visit('Sources');
        click('Ask about line 8');
        assert(shown().includes('Ask about line 8 of limit.ts'), 'The box does not say what it asks about');
        type('Question', 'What is compared?');
        click('Send question');
        await until(() => !!host.querySelector('.pg-answer .pg-words'), 'No answer');
        const [request] = requests;
        assert(request.action === 'ask' && request.moment.source === 'source' && request.moment.line === 8, 'Wrong evidence selection');
        assert(element('.pg-answer', host).textContent?.includes('Equality is rejected.'), 'Answer not rendered');
        type('Question', 'And three?');
        flushSync(() => inView('textarea[aria-label="Question"]').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })));
        await settle();
        const followup = requests[1];
        assert(followup.action === 'ask' && followup.thread === request.requestId && followup.moment.line === 8, 'Follow-up lost its context');
        await visit('Questions');
        assert(inView('.pg-content').querySelectorAll('article').length === 2, 'Missing question history');
      }],
      ['sends added files with one question, stops it on request and keeps the words when it fails', async () => {
        await read();
        press('?');
        type('Question', 'Why is this slow?');
        click('Add files or photos');
        await until(() => shown().includes('plan.png'), 'The file was not added');
        hold = true;
        click('Send question');
        await until(() => shown().includes('Working through your question'), 'The question does not show that it is being answered');
        assert(sentFiles[0][0]?.title === 'plan.png' && inView<HTMLTextAreaElement>('textarea[aria-label="Question"]').value === '', 'Wrong files, or the words were still in the box');
        await until(() => !button('Stop this answer').disabled, 'The answer cannot be stopped');
        click('Stop this answer');
        await until(() => inView<HTMLTextAreaElement>('textarea[aria-label="Question"]').value === 'Why is this slow?', 'Stopping lost the words');
        await until(() => !button('Send question').disabled, 'The question cannot be sent again');
        click('Send question');
        await settle();
        finish('The model did not answer in time.');
        await until(() => shown().includes('The guide couldn’t answer. The model did not answer in time.'), 'The failure is not shown');
        assert(inView<HTMLTextAreaElement>('textarea[aria-label="Question"]').value === 'Why is this slow?' && shown().includes('plan.png'), 'A failure lost the words or the file');
      }],
      ['saves a private note separately and lets the reviewer choose what the guide remembers', async () => {
        await read();
        await visit('Notes');
        type('Private note', 'Private observation');
        click('Save note');
        await settle();
        assert(saved[0]?.notes?.[0].moment.cue === cue.id && saved[0].recall === lesson.recall, 'Note replaced Recall or lost its place');
        await visit('Recall');
        type('What to keep', 'Remember to check equality.');
        click('Save');
        await settle();
        assert(view.lesson?.recall === 'Remember to check equality.' && view.lesson.notes[0]?.text === 'Private observation', 'Recall overwrote notes');
        await visit('Read');
        press('?');
        type('Question', 'Why a strict comparison?');
        click('Send question');
        await settle();
        assert(requests[0]?.action === 'ask' && !JSON.stringify(requests).includes('Private observation'), 'Note leaked into an agent request');
      }],
      ['predicts a boundary, opens another topic on demand, retries and keeps the first place', async () => {
        await read();
        press('ArrowDown');
        assert(shown().includes('Will four pass?') && !shown().includes('The handler rejects the value.'), 'The lesson gives away the answer');
        click('Yes');
        await settle();
        assert(saved[0].interaction === 'practice' && saved[0].moment?.choice === 'yes', 'Lost the practice attempt');
        assert(shown().includes('Equality fails a strict comparison.') && shown().includes('The handler rejects the value.'), 'Feedback missing');
        press('ArrowDown');
        hold = true;
        click(checks.title);
        await settle();
        assert(shown().includes('Preparing ' + checks.title), 'No progress');
        flushSync(() => inView<HTMLButtonElement>('.pg-outline .pg-row').click());
        assert(inView('.pg-steps [aria-current]').textContent === '3', 'The first topic lost its place');
        finish('The model did not submit a valid lesson step.');
        await until(() => shown().includes('Couldn’t prepare this topic'), 'Missing generation error');
        click('Try again');
        await settle();
        finish();
        await until(() => topic() === checks.title, 'Failed to retry');
        assert(requests.length === 2 && requests.every(request => request.action === 'teach'), 'Wrong chapter request');
      }],
      ['listens on into the next chapter without a voice and stops at its end', async () => {
        await mount('ready', { ...lesson, scenes: [{ ...scene, cues: [cue] }, checks] });
        const frames: FrameRequestCallback[] = [];
        const real = window.requestAnimationFrame;
        window.requestAnimationFrame = callback => { frames.push(callback); return frames.length; };
        try {
          const play = (milliseconds: number) => flushSync(() => { const due = frames.splice(0); due.forEach(run => run(performance.now() + milliseconds)); });
          click('Listen');
          assert(topic() === scene.title && button('Pause').isConnected, 'Listening did not open the first chapter');
          play(9000);
          await new Promise(resolve => { window.setTimeout(resolve, 20); });
          assert(topic() === checks.title && button('Pause').isConnected, 'Listening did not read on');
          play(9000);
          await new Promise(resolve => { window.setTimeout(resolve, 20); });
          assert(topic() === checks.title && button('Listen').isConnected, 'Listening did not stop after the last chapter');
        }
        finally { window.requestAnimationFrame = real; }
      }],
      ['bookmarks a frame on exit without sharing unsent drafts, then offers what was kept in Summary', async () => {
        await read();
        flushSync(() => inView<HTMLButtonElement>('.gd-node[data-object="value"]').click());
        type('Question', 'Unsent thought');
        await visit('Recall');
        type('What to keep', 'Unconfirmed summary');
        click('Back to Agent review');
        await settle();
        assert(saved[0]?.moment?.selected === 'value' && saved[0].recall === lesson.recall, 'Lost the frame or shared unsaved text');
        assert(element('.pg-summary', host).textContent?.includes(lesson.recall), 'Recall missing from Summary');
        click('Resume guide');
        await until(() => topic() === scene.title, 'Did not resume at its page');
        press('?');
        assert(inView<HTMLTextAreaElement>('textarea[aria-label="Question"]').value === 'Unsent thought', 'Lost the draft on resume');
        await visit('Recall');
        assert(inView<HTMLTextAreaElement>('textarea[aria-label="What to keep"]').value === 'Unconfirmed summary', 'Forgot unsaved Recall');
        assert(!requests.length, 'Resuming sent text to the agent');
      }],
      ['suggests a recap once every chapter is written but waits for an explicit save', async () => {
        await mount('ready', { ...lesson, chapters: [lesson.chapters[0]], recall: '' });
        await visit('Recall');
        click('Suggest a recap');
        const text = inView<HTMLTextAreaElement>('textarea[aria-label="What to keep"]').value;
        assert(text.includes(scene.cues[2].caption) && !saved.length, 'No editable suggestion or saved too early');
        click('Save');
        await settle();
        assert(saved[0].recall === text, 'Saved the wrong recap');
      }],
      ['retains all 24 topics in a recap, including the final review', async () => {
        const scenes = Array.from({ length: 24 }, (_, i) => ({ ...scene, key: 'topic-' + i, takeaway: String(i + 1).padStart(2, '0') + 'x'.repeat(298) }));
        await read({ ...lesson, scenes, chapters: scenes.map(({ key, title }) => ({ key, title })), recall: '' });
        await visit('Recall');
        click('Suggest a recap');
        const text = inView<HTMLTextAreaElement>('textarea[aria-label="What to keep"]').value;
        assert(text.split('\n\n').length === 24 && text.endsWith(scenes[23].takeaway), 'The last topic was dropped or truncated');
      }],
      ['keeps a guide of older commits readable, asks nothing in it and offers what was kept to the next one', async () => {
        const note = { text: 'Ask about equality.', moment: { scene: scene.key, cue: cue.id, progress: 1 } };
        await read({ ...lesson, notes: [note] });
        head = NEXT_HEAD;
        view = { ...view, version: 0 };
        render();
        await until(() => element('.pg-head', host).textContent?.includes('New commits') ?? false, 'New commits are not announced');
        assert(topic() === scene.title && element('.pg-head', host).textContent?.includes('Older revision aaaaaaa'), 'New commits took the page away');
        assert(!host.querySelector('.pg-ask') && inView<HTMLButtonElement>('.gd-node').disabled, 'An old guide can still be asked');
        click('New commits');
        assert(shown().includes('This change has a new revision') && shown().includes(lesson.recall) && shown().includes(note.text), 'The last guide is missing beside the new cover');
        click('Read previous lesson');
        assert(topic() === scene.title, 'The old guide did not open again');
        click('New commits');
        click('Learn this revision');
        await until(() => topic() === scene.title, 'No new guide');
        assert(!saved.length && requests.length === 1, 'Reading an old guide saved or asked something');
        await visit('Recall');
        assert(inView<HTMLTextAreaElement>('textarea[aria-label="What to keep"]').value === '', 'Old Recall came over without being asked for');
        click('Use this again');
        click('Save');
        await settle();
        assert(view.lesson?.recall === lesson.recall, 'Did not take up the old Recall');
        await visit('Notes');
        click('Keep these');
        await settle();
        assert(view.lesson?.notes[0]?.text === note.text && !host.querySelector('.pg-stack .pg-part h3'), 'Did not take up the old notes');
      }],
      ['says on the cover why a guide failed and tries again', async () => {
        await mount('stale');
        assert(!host.querySelector('.guide-diagram') && !requests.length, 'A stale guide was reused silently');
        hold = true;
        click('Learn this revision');
        await settle();
        assert(shown().includes('Your last lesson') && shown().includes('You can leave'), 'The last guide went away while its successor was written');
        finish('The model did not submit a valid lesson step.');
        await until(() => shown().includes('Couldn’t prepare the lesson'), 'No failure on the cover');
        assert(shown().includes('The model did not submit a valid lesson step.'), 'No reason on the cover');
        hold = false;
        click('Try again');
        await until(() => topic() === scene.title, 'Did not try again');
      }],
      ['downloads only on request and remembers a local voice without replacing the original explanation', async () => {
        const spoken: SpeechSynthesisUtterance[] = [];
        const synth = Object.assign(new EventTarget(), {
          getVoices: () => [
            { name: 'Samantha', lang: 'en-US', localService: true },
            { name: 'Tingting', lang: 'zh-CN', localService: true },
            { name: 'Meijia', lang: 'zh-TW', localService: true },
            { name: 'Server', lang: 'zh-CN', localService: false },
          ],
          speak: (utterance: SpeechSynthesisUtterance) => spoken.push(utterance),
          cancel: () => {},
        });
        Object.defineProperty(window, 'speechSynthesis', { configurable: true, value: synth });
        Object.defineProperty(window, 'SpeechSynthesisUtterance', { configurable: true, value: class {
          constructor(readonly text: string) {}
        } });
        let installed = false;
        let resolveJapanese: () => void = () => {};
        const japanese = new Promise<void>(resolve => { resolveJapanese = resolve; });
        const translated = ['比较输入值和上限。', '上限是四。', '输入值被拒绝。'];
        Object.assign(bridge, {
          translateGuideCaptions: async (from, to, captions) => {
            assert(from === 'en' && JSON.stringify(captions) === JSON.stringify(scene.cues.map(item => item.caption)), 'Expected only scene captions');
            if (to === 'ja') {
              await japanese;
              return { state: 'ready', captions: ['入力を比較します。', '上限は四です。', '入力は拒否されます。'] };
            }
            return installed ? { state: 'ready', captions: translated } : { state: 'missing' };
          },
          downloadGuideTranslation: async (from, to) => { installed = from === 'en' && to === 'zh'; },
        } satisfies Partial<Bridge>);
        await read();
        const choose = (position: number, value: string) => flushSync(() => {
          const select = host.querySelectorAll<HTMLSelectElement>('.pg-narration select')[position];
          select.value = value;
          select.dispatchEvent(new Event('change', { bubbles: true }));
        });
        click('Narration settings');
        choose(0, 'zh');
        await until(() => !!host.querySelector('.pg-status button'), 'No download offered');
        assert(!installed && !element('.pg-narration', host).textContent?.includes('Server'), 'Downloaded automatically or offered a remote voice');
        choose(1, 'zh-TW:Meijia');
        click('Narration settings');
        click('Download');
        await until(() => !!host.querySelector('.pg-original'), 'No translated caption');
        assert(element('.pg-original', host).textContent === cue.caption, 'Lost the original caption');
        click('Narration settings');
        click('Preview voice');
        assert(spoken.at(-1)?.text === translated[0] && button('Listen').isConnected, 'Preview started the guide or read the wrong sentence');
        click('Narration settings');
        click('Listen');
        assert(spoken.length === 2 && spoken.at(-1)?.text === translated[0] && spoken.at(-1)?.voice?.name === 'Meijia', 'Wrong text or voice');
        click('Narration settings');
        choose(0, 'ja');
        choose(0, 'auto');
        resolveJapanese();
        await settle();
        assert(spoken.at(-1)?.text === cue.caption && !host.querySelector('.pg-original'), 'Late translation replaced original speech');
        choose(0, 'zh');
        choose(1, 'zh-TW:Meijia');
        click('Narration settings');
        await read();
        await until(() => !!host.querySelector('.pg-original'), 'Language was not remembered');
        host.style.width = '360px';
        click('Narration settings');
        await settle();
        const menu = element('.pg-narration:popover-open', host);
        const bounds = menu.getBoundingClientRect();

        assert(bounds.left >= 0 && bounds.right <= innerWidth && bounds.width > 200 && bounds.top >= 0 && bounds.bottom <= innerHeight, 'Narration menu misplaced');
        assert(menu.querySelectorAll('select')[1].value === 'zh-TW:Meijia' && !requests.length, 'Lost the voice choice or made an agent request');
      }],
    ]);
  }
  finally {
    dispose();
    Object.defineProperty(window, 'bridge', { configurable: true, value: previous });
  }
}
