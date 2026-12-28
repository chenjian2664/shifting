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
import { createFixtureRoot } from '../../fixtures/reactFixture';
import type { BriefRulesDto } from '../../artifacts/contracts';
import { BUILT_IN, foundIn, ruleOf } from '../../rules/fixtures/builtInRules';
import type { AgentRuleDefinitionDto, AgentRuleDto, AgentRuleRunDto, AgentSkillDto, AssistantDecisionRecordDto, AssistantPermissionsDto, Bridge, RuleTallyDto } from '../../types';
import RulesPage from '../RulesPage';
import { useLoaded } from '../saves';
import { kept } from './kept';
import { assert, changeInput, element, settle } from '../../fixtures/harness';
import { errorMessage } from '../../errorMessage';
import '../../index.css';

const RULE = `---
name: Review PRs that need me
when: review-requested
repositories: [acme/warehouse]
does: review
agrees-when: reviewed
---
Review it for correctness first, then nits. Draft comments only.`;

const NOT_A_RULE = 'Add a "does" line to the header';

const SUGGESTIONS: AgentRuleRunDto[] = [
  { subject: 'acme/warehouse #4533', title: 'Cache block reads', occurredAt: '2026-11-05T11:00:00Z', verdict: 'PENDING', suggestion: true, authorization: null, outcome: null, skipped: 'Daily limit' },
  { subject: 'acme/warehouse #4532', title: 'Retry flaky uploads', occurredAt: '2026-11-05T10:00:00Z', verdict: 'EDITED', suggestion: true, authorization: null, outcome: null, skipped: null },
  { subject: 'acme/warehouse #4531', title: 'Split the storage writer', occurredAt: '2026-11-05T09:00:00Z', verdict: 'DISAGREED', suggestion: true, authorization: null, outcome: null, skipped: null },
];

const RUNS: AgentRuleRunDto[] = [
  { subject: 'acme/warehouse #4524', title: 'Cache block reads', occurredAt: '2026-11-04T09:00:00Z', verdict: 'PENDING', suggestion: false, authorization: null, outcome: null, skipped: null },
  { subject: 'acme/warehouse #4523', title: 'Retry flaky uploads', occurredAt: '2026-11-03T16:00:00Z', verdict: 'DISAGREED', suggestion: false, authorization: null, outcome: null, skipped: null },
  // It would have prepared this review, but the user is growing there, so it only watched and the user's own review agreed.
  { subject: 'acme/warehouse #4522', title: 'Split the storage writer', occurredAt: '2026-11-03T12:00:00Z', verdict: 'AGREED', suggestion: false, authorization: null, outcome: null,
    skipped: 'You’re growing in plugin/storage (Contributor, rising), so it only watched' },
  { subject: 'acme/warehouse #4521', title: 'Fix the page cache', occurredAt: '2026-11-03T10:00:00Z', verdict: 'AGREED', suggestion: false, authorization: null, outcome: null, skipped: null },
];

/** The backend's reading, reduced to what these scenarios use: a name line, and refusal without a "does" line. */
function read(text: string): AgentRuleDefinitionDto {
  if (!text.includes('\ndoes:')) throw new Error(NOT_A_RULE);
  return ruleOf(/^name: (.+)$/m.exec(text)?.[1] ?? 'Unnamed', 'REVIEW_REQUESTED', 'REVIEW', 'REVIEWED', { repositories: ['acme/warehouse'], body: 'Review it.' });
}

/** A rule of the user's own, which only watches. */
const own = (id: string, text: string): AgentRuleDto => ({ ...BUILT_IN.review, id, text, rule: read(text), builtIn: false });
/** One that merges by itself once it is on, so the user looks at it first. */
const merging = (id: string, name: string, fields: Partial<AgentRuleDefinitionDto> = {}): AgentRuleDto =>
  ({ ...own(id, RULE), rule: ruleOf(name, 'PULL_REQUEST_READY', 'MERGE', 'MERGED', { repositories: ['acme/warehouse'], body: 'Only on Fridays.', ...fields }), needed: 5 });
const ALL = Object.values(BUILT_IN);

const PERMISSIONS: AssistantPermissionsDto = {
  startTasks: false, answerTasks: false, changeWork: false, changePullRequests: true, decideForMe: true,
  todayPicks: true, readAsks: true, quietFinishes: true,
};
const DECISIONS: AssistantDecisionRecordDto[] = [{ kind: 'PUSH', level: 'ACT', cap: 'ACT', compared: 4, agreed: 4, acted: 2, wrong: 0, ready: false }];

const WORKSPACES = [{ id: 'ws-1', repo: 'acme/warehouse' }, { id: 'ws-2', repo: 'acme/api' }];
// Two of the pull request rules Shifting ships, as the backend lists them.
const SHIPPED_RULES = [{ id: 'builtin-checks-pass', text: 'All CI checks pass' }, { id: 'builtin-threads-resolved', text: 'No review thread is left open' }];

/**
 * The backend behind the page, so a scenario sees each save it sends: the Assistant's switches behind the built-in rows, the rule files
 * the Add a rule form writes, and the brief's list for every repository beside each repository's own.
 */
const backend = { permissions: PERMISSIONS, saved: [] as AssistantPermissionsDto[], added: [] as string[], everywhere: '', repository: {} as Record<string, string>,
  off: [] as string[], rules: [] as AgentRuleDto[], tallies: (_days: number): RuleTallyDto[] => [], refuses: null as string | null, answer: Promise.resolve() };

/** What the backend does with one rule, answering with all of them. */
const changeRule = async (id: string, next: (rule: AgentRuleDto) => AgentRuleDto): Promise<AgentRuleDto[]> => {
  await backend.answer;
  if (backend.refuses !== null) throw new Error(backend.refuses);
  backend.rules = backend.rules.map(rule => rule.id === id ? next(rule) : rule);
  return backend.rules;
};

function installBridge(initial: AgentRuleDto[], refuses: string | null) {
  Object.assign(backend, { permissions: PERMISSIONS, saved: [], added: [], everywhere: 'At least one approval', repository: { 'ws-2': 'Under 500 changed lines' }, off: [], rules: initial, refuses,
    tallies: () => [], answer: Promise.resolve() });
  const rules = (id: string): BriefRulesDto => ({ everywhere: backend.everywhere, repository: backend.repository[id] ?? '',
    builtIn: SHIPPED_RULES.map(rule => ({ ...rule, on: !backend.off.includes(rule.id) })) });
  const bridge: Partial<Bridge> = {
    getAssistantPermissions: async () => backend.permissions,
    saveAssistantPermissions: async next => { backend.saved.push(next); backend.permissions = next; return next; },
    getAssistantDecisions: async () => DECISIONS,
    moveAssistantDecision: async () => DECISIONS,
    getAgentRules: async () => { if (backend.refuses !== null) throw new Error(backend.refuses); return backend.rules; },
    checkAgentRule: async text => read(text),
    addAgentRule: async text => {
      backend.rules = [...backend.rules, own(`rule-${backend.rules.length}`, (read(text), text))];
      backend.added.push(text);
      return backend.rules;
    },
    updateAgentRule: async (id, text) => changeRule(id, rule => ({ ...rule, text, rule: { ...rule.rule, name: read(text).name }, mode: 'OBSERVE', version: rule.version + 1 })),
    turnOnAgentRule: async (id, step, version) => changeRule(id, rule => {
      assert(rule.version === version, 'Turning a rule on names the version the user looked at');
      if (step === 'KEEP') return { ...rule, stopped: false, since: new Date().toISOString(), version: version + 1 };
      return { ...rule, mode: step === 'TURN_ON' && ['REVIEW', 'ANSWER', 'FIX'].includes(rule.rule.action) ? 'SUGGEST' : 'AUTO', removed: false, since: new Date().toISOString(), version: version + 1 };
    }),
    watchAgentRule: async id => changeRule(id, rule => ({ ...rule, mode: 'OBSERVE', removed: false, saidNo: false, stopped: false, inRow: 0, version: rule.version + 1 })),
    removeAgentRule: async id => changeRule(id, rule => ({ ...rule, removed: true, version: rule.version + 1 })),
    restoreAgentRule: async id => changeRule(id, rule => ({ ...rule, removed: false, version: rule.version + 1 })),
    getAgentRuleTallies: async days => backend.tallies(days),
    getAgentRuleRuns: async id => id === 'rule-1' ? RUNS : id === 'rule-3' ? SUGGESTIONS : id === 'rule-4' ? [{ ...SUGGESTIONS[0],
      authorization: { ruleId: 'rule-4', ruleName: 'Review PRs that need me', ruleVersion: 2 }, outcome: null, because: '2 comments by riley' }] : [],
    getBriefRules: async id => rules(id),
    saveBriefRules: async (id, next) => {
      backend.everywhere = next.everywhere;
      backend.repository[id] = next.repository;
      // Like the backend, a built-in rule the request does not name keeps its switch.
      for (const rule of next.builtIn) backend.off = [...backend.off.filter(each => each !== rule.id), ...rule.on ? [] : [rule.id]];
      return rules(id);
    },
  };
  Object.defineProperty(window, 'bridge', { value: bridge, configurable: true, writable: true });
}

/** The shell's own save wiring around the real page, with a backend that answers at once. */
function Harness({ skills }: { skills: AgentSkillDto[] }) {
  const rules = useLoaded(() => window.bridge.getAgentRules());
  return <RulesPage rules={rules} skills={kept(skills)} workspaces={kept(WORKSPACES)} onSkillSave={async () => {}} onSkillToggle={async () => {}} onSkillRemove={async () => {}} />;
}

function fixture(initial: AgentRuleDto[] = ALL, skills: AgentSkillDto[] = [], refuses: string | null = null) {
  installBridge(initial, refuses);
  const { host, root, dispose } = createFixtureRoot();
  flushSync(() => root.render(<div className="app-content"><div className="setw-scroll"><Harness skills={skills} /></div></div>));
  // While a dialog is open it owns the controls, so "Save rule" means its button.
  const scope = (): ParentNode => host.querySelector('.setw-dialog') ?? host;
  const rows = (section: string) => [...host.querySelectorAll(`section[aria-label="${section}"] .setw-row`)].map(row => row.textContent ?? '');
  const names = (section: string) => [...host.querySelectorAll(`section[aria-label="${section}"] .setw-rule-open`)].map(name => name.textContent ?? '');
  return {
    host,
    rows,
    /** The rules one list of the page names, from the top. */
    names,
    on: () => names('On'),
    watching: () => names('Watching'),
    standards: () => rows('What makes a pull request good'),
    /** A button in one section of the page, such as its own Add a rule. */
    async clickIn(section: string, label: string) {
      const button = [...element(`section[aria-label="${section}"]`, host).querySelectorAll('button')].find(item => item.textContent?.trim() === label);
      assert(button !== undefined && !button.disabled, `${section} must offer ${label}`);
      button.click();
      await settle();
    },
    field: <T extends HTMLInputElement | HTMLSelectElement>(label: string) => element<T>(`[aria-label="${label}"]`, scope(), `${label} is missing`),
    async choose(label: string, value: string) {
      const select = element<HTMLSelectElement>(`select[aria-label="${label}"]`, scope(), `${label} is missing`);
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set?.call(select, value);
      select.dispatchEvent(new Event('change', { bubbles: true }));
      await settle();
    },
    async fill(label: string, value: string) {
      changeInput(element<HTMLInputElement>(`[aria-label="${label}"]`, scope(), `${label} is missing`), value);
      await settle();
    },
    /** Whether a switch is on, or null without one. */
    isOn: (label: string) => { const toggle = host.querySelector(`[role="switch"][aria-label="${label}"]`); return toggle === null ? null : toggle.getAttribute('aria-checked') === 'true'; },
    dialog: () => host.querySelector('.setw-dialog'),
    title: () => host.querySelector('.setw-dialog .setw-dialog-head')?.textContent ?? null,
    said: () => host.querySelector('[aria-label="What the rule says"]')?.textContent ?? null,
    may: () => host.querySelector('[aria-label="What it may do"]')?.textContent ?? null,
    alert: () => scope().querySelector('[role="alert"]')?.textContent ?? null,
    record: () => [...scope().querySelectorAll('.setw-rule-run')]
      .map(run => `${run.querySelector('[role="img"]')?.getAttribute('aria-label')} ${run.textContent}`),
    async click(label: string) {
      const button = [...scope().querySelectorAll('button')]
        .find(item => item.getAttribute('aria-label') === label || item.textContent?.trim() === label);
      assert(button !== undefined && !button.disabled, `Button ${label} must be available`);
      button.click();
      await settle();
    },
    /** Picks one of the things a rule's … can do with it. */
    async pick(name: string, item: string) { await this.click(`More for ${name}`); await this.click(item); },
    /** Turns a rule or one of the Assistant's jobs on or off with its switch. */
    async turn(label: string) {
      const toggle = element<HTMLButtonElement>(`[role="switch"][aria-label="${label}"]`, host, `${label} needs a switch`);
      assert(!toggle.disabled, `${label} must be available`);
      toggle.click();
      await settle();
    },
    /** Opens a rule from its row. */
    async open(name: string) {
      const row = [...host.querySelectorAll<HTMLButtonElement>('.setw-rule-open')].find(each => each.textContent === name);
      assert(row !== undefined, `${name} must be listed`);
      row.click();
      await settle();
    },
    async type(value: string) {
      changeInput(element<HTMLTextAreaElement>('textarea[aria-label="Rule text"]', scope(), 'The rule box is missing'), value);
      await settle();
    },
    text: () => element<HTMLTextAreaElement>('textarea[aria-label="Rule text"]', scope(), 'The rule box is missing').value,
    dispose,
  };
}

/** The page as a user who works with it finds it, for a picture; `opened` also unfolds what is folded. */
export async function showPreview(opened = false): Promise<void> {
  const at = (rule: AgentRuleDto, fields: Partial<AgentRuleDto>): AgentRuleDto => ({ ...rule, ...fields });
  const today = new Date().toISOString();
  document.body.replaceChildren();
  const view = fixture([
    at(BUILT_IN.answer, { mode: 'SUGGEST' }), at(BUILT_IN.fix, { mode: 'SUGGEST', stopped: opened }), at(BUILT_IN.rerun, { mode: 'AUTO' }), at(BUILT_IN.merge, { mode: 'AUTO', since: today }),
    at(foundIn(BUILT_IN.check, 'harbor/lakehouse'), { mode: 'AUTO' }), at(foundIn(BUILT_IN.review, 'harbor/mirror'), { inRow: 7 }),
    at(foundIn(BUILT_IN.issues, 'harbor/lakehouse', { name: 'Start on issues labelled bug', labels: ['bug'] }), { inRow: 3 }),
    at(BUILT_IN.review, { inRow: 1 }), at(BUILT_IN.check, { inRow: 2 }), at(BUILT_IN.issues, { removed: true, saidNo: true }),
    at(own('rule-1', RULE), { inRow: 3 }), at(own('rule-2', RULE.replace('need me', 'touch storage')), { rule: { ...read(RULE), name: 'Rebase when it falls behind', event: 'PULL_REQUEST_BEHIND', action: 'REBASE' }, able: false, inRow: 2 }),
    at(merging('rule-3', 'Merge my docs changes', { paths: ['docs/**'] }), { inRow: 1 }),
  ], [{ id: 'skill-1', name: 'Run the focused tests before you finish', instructions: 'Run the focused tests before you finish.', enabled: true, scope: 'DEVELOPMENT', builtIn: true }]);
  const last = new Date(Date.now() - 7_200_000).toISOString();
  backend.tallies = () => [{ ruleId: BUILT_IN.fix.id, times: 18, items: 12, last }, { ruleId: BUILT_IN.answer.id, times: 7, items: 5, last }, { ruleId: BUILT_IN.rerun.id, times: 2, items: 2, last }];
  await settle();
  if (opened) {
    await view.pick('Rerun checks that failed by chance', 'Remove rule');
    element<HTMLButtonElement>('.setw-rule-more', view.host).click();
    element<HTMLDetailsElement>('.setw-rule-old', view.host).open = true;
    await settle();
  }
}

export async function run(): Promise<{ name: string; error?: string }[]> {
  const results: { name: string; error?: string }[] = [];
  const check = async (name: string, test: (view: ReturnType<typeof fixture>) => Promise<void>, initial?: AgentRuleDto[]) => {
    const view = fixture(initial);
    try { await settle(); await test(view); results.push({ name }); }
    catch (error) { results.push({ name, error: errorMessage(error) }); }
    finally { view.dispose(); }
  };

  await check('pastes a rule, shows what it says, and saves it to watch', async view => {
    assert(view.watching().length === 3 && !view.watching().includes('Review PRs that need me'), 'Shifting’s own rules are there before one is saved');
    await view.click('Write your own rule');
    await view.click('Paste a rule file');
    await view.type(RULE);
    await view.click('Check rule');
    const said = view.said();
    assert(said?.includes('WhenA review is requested from you · in acme/warehouse') === true
      && said.includes('DoesAn agent reads the change before you do.') && said.includes('CountsWhen you review it within 3 days'), `Check rule shows what the rule says: ${said}`);
    await view.type(`${RULE}\nNever post.`);
    assert(view.said() === null, 'Editing the text clears a check of the text before it');
    await view.click('Save rule');
    assert(view.dialog() === null, 'Saving closes the box');
    await view.click('5 more');
    assert(view.watching().at(-1) === 'Review PRs that need me' && view.isOn('Review PRs that need me') === false
      && view.rows('Watching').at(-1)?.includes('A review is requested from you · in acme/warehouse') === true, `The saved rule only watches: ${view.rows('Watching').join(' | ')}`);
  }, ALL);

  await check('says why a text is not a rule, on Check and on Save', async view => {
    await view.click('Write your own rule');
    await view.click('Paste a rule file');
    await view.type(RULE.replace('does: review\n', ''));
    await view.click('Check rule');
    assert(view.alert()?.includes(NOT_A_RULE) === true && view.said() === null, `Check rule says why: ${view.alert()}`);
    await view.click('Save rule');
    assert(view.dialog() !== null && view.alert()?.includes(NOT_A_RULE) === true, 'A refused save keeps the box open with the reason');
    assert(backend.rules.length === ALL.length, 'Nothing was saved');
  });

  await check('turns a rule on and off with its switch, and says since when or how often', async view => {
    assert(view.rows('On').length === 0 && view.host.querySelector('section[aria-label="On"]')?.textContent?.includes('Nothing yet. Turn on one below, or say yes when it asks.') === true,
      'An empty list says how to fill it');
    await view.turn('Answer your reviewers');
    assert(view.on().join() === 'Answer your reviewers' && !view.watching().includes('Answer your reviewers') && view.rows('On')[0].includes('You send them with one click.')
      && view.rows('On')[0].includes('Since today'), `One switch turns it on, and its row says what it does and since when: ${view.rows('On').join(' | ')}`);
    await view.turn('Answer your reviewers');
    assert(view.on().length === 0 && view.watching().includes('Answer your reviewers'), 'Off again, Shifting watches the user do it by hand');
    backend.refuses = 'The rule changed; look at what it does now before you turn it on';
    await view.turn('Rerun checks that failed by chance');
    assert(view.alert() === `Not saved. ${backend.refuses}Try again` && view.on().length === 0 && view.isOn('Rerun checks that failed by chance') === false,
      `A refused change says why on its row and changes nothing: ${view.alert()}`);
    // While it fades in, the reason lies on a layer of its own.
    await Promise.all(element('.setw-unsaved', view.host).getAnimations().map(fade => fade.finished));
    const again = element('.setw-unsaved > button', view.host), box = again.getBoundingClientRect();
    assert(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)?.closest('button') === again, 'A press on Try again is not one on the row, which opens the rule');
    backend.refuses = null;
    await view.click('Try again');
    assert(view.alert() === null && view.on().join() === 'Rerun checks that failed by chance', `Another try turns it on: ${view.on().join()}`);
  });

  await check('says why the rules could not be read, says nothing of them until they are, and reads them again', async () => {
    const view = fixture(ALL, [], 'The backend is starting');
    try {
      await settle();
      const on = () => element('section[aria-label="On"]', view.host).textContent ?? '';
      assert(on().includes('Couldn’t load your rulesThe backend is starting') && !on().includes('Nothing yet') && view.host.querySelector('section[aria-label="Watching"], .setw-rule-own') === null,
        `What could not be read is neither none nor a page without a word: ${view.host.textContent}`);
      backend.refuses = null;
      await view.click('Try again');
      assert(on().includes('Nothing yet. Turn on one below') && view.watching().length === 3, `Read again, they are listed: ${view.watching().join(' | ')}`);
    }
    finally { view.dispose(); }
  });

  await check('goes by the last press of a switch while the one before it is being saved', async view => {
    const first = Promise.withResolvers<void>();
    backend.answer = first.promise;
    await view.turn('Answer your reviewers');
    assert(view.isOn('Answer your reviewers') === true && view.on().length === 0, 'The switch moves at once');
    await view.turn('Answer your reviewers');
    assert(view.isOn('Answer your reviewers') === false, 'and back at once');
    first.resolve(); await settle();
    assert(view.isOn('Answer your reviewers') === false && view.on().length === 0 && backend.rules.every(rule => rule.mode === 'OBSERVE'), `and stays off, for the last press counts: ${view.on().join()}`);
  });

  await check('counts what each rule did in a week, a month or a year, the busiest first', async () => {
    const answers = { ...BUILT_IN.answer, mode: 'SUGGEST' as const }, fixes = { ...BUILT_IN.fix, mode: 'AUTO' as const }, checks = { ...BUILT_IN.check, mode: 'AUTO' as const };
    const view = fixture([answers, fixes, checks]);
    const last = '2026-12-28T08:45:20Z';
    const asked: number[] = [];
    backend.tallies = days => {
      asked.push(days);
      return days === 7 ? [{ ruleId: answers.id, times: 1, items: 1, last }]
        : [{ ruleId: fixes.id, times: 18, items: 12, last }, { ruleId: checks.id, times: 3, items: 2, last }, { ruleId: answers.id, times: 1, items: 1, last }];
    };
    try {
      await settle();
      const rows = () => view.rows('On');
      assert(view.on().join() === [fixes, checks, answers].map(rule => rule.rule.name).join() && rows()[0].includes('18 times · 12 pull requests') && rows()[1].includes('3 times · 2 tasks')
        && rows()[2].includes('1 time · 1 pull request') && asked.join() === '30', `A month to begin with, the busiest first: ${rows().join(' | ')}`);
      await view.click('7 days');
      assert(view.on()[0] === answers.rule.name && rows()[1].includes('Since Nov 3') && asked.join() === '30,7', `A week counts anew, and what did nothing says since when it is on: ${rows().join(' | ')}`);
      assert(rows()[1].includes('tests it and pushes it.'), `A rule that pushes its fixes says so: ${rows()[1]}`);
      await view.open(fixes.rule.name);
      assert(view.said()?.includes('DoesAn agent makes the fix on your Mac, tests it and pushes it.') === true, `and so does its box: ${view.said()}`);
    }
    finally { view.dispose(); }
  });

  await check('says that a rule stopped and why, and has it go on or turns it off', async view => {
    assert(view.rows('On')[0].includes('It stopped. You didn’t push its last fixes.') && view.isOn('Fix failing checks and conflicts') === true, `It stays where it was turned on: ${view.rows('On').join(' | ')}`);
    await view.click('Keep making them');
    assert(!backend.rules[0].stopped && backend.rules[0].mode === 'SUGGEST' && view.rows('On')[0].includes('You push it with one click.') && view.rows('On')[0].includes('Since today'),
      `It goes on as it was: ${view.rows('On').join(' | ')}`);
    await view.turn('Answer your reviewers');
    assert(view.on()[0] === 'Fix failing checks and conflicts' && view.watching().join() === 'Answer your reviewers' && !view.rows('Watching')[0].includes('It stopped'),
      `Turned off, it only watches: ${view.rows('Watching').join(' | ')}`);
    assert(view.rows('On')[1].includes('Only in harbor/mirror · It stopped. You didn’t use its last reviews.Found in your work'), `One for a place still says which: ${view.rows('On')[1]}`);
  }, [{ ...BUILT_IN.fix, mode: 'SUGGEST', stopped: true }, { ...BUILT_IN.answer, mode: 'SUGGEST', stopped: true }, { ...foundIn(BUILT_IN.review, 'harbor/mirror'), mode: 'SUGGEST', stopped: true }]);

  await check('lists what it watches by how near each is to its question, and the rest on demand', async view => {
    assert(view.watching().join('|') === 'Prepare reviews|Merge approved pull requests|Review PRs that need me', `The nearest come first: ${view.watching().join('|')}`);
    const dots = (name: string) => {
      const row = [...view.host.querySelectorAll('.setw-row')].find(each => each.querySelector('.setw-rule-open')?.textContent === name);
      return `${row?.querySelectorAll('.setw-rule-dots > .is-done').length}/${row?.querySelectorAll('.setw-rule-dots > i').length} ${row?.querySelector('.setw-rule-far')?.textContent}`;
    };
    assert(dots('Prepare reviews') === '10/10 10 of 10' && dots('Merge approved pull requests') === '3/5 3 of 5' && dots('Review PRs that need me') === '2/10 2 of 10',
      `Each shows how often in a row the user did it by hand, out of what it takes: ${dots('Prepare reviews')}, ${dots('Merge approved pull requests')}`);
    await view.click('2 more');
    assert(view.watching().at(-1) === 'Rebase when it falls behind' && view.isOn('Rebase when it falls behind') === null
      && view.rows('Watching').at(-1)?.includes('Shifting can’t do this yet, it only counts4 in a row') === true, `A job Shifting cannot do has no switch and says so: ${view.rows('Watching').at(-1)}`);
  }, [{ ...BUILT_IN.review, inRow: 12 }, { ...BUILT_IN.merge, inRow: 3 }, BUILT_IN.check, { ...own('rule-1', RULE), inRow: 2 },
    { ...own('rule-2', RULE), rule: ruleOf('Rebase when it falls behind', 'PULL_REQUEST_BEHIND', 'REBASE', 'UPDATED_BRANCH'), able: false, inRow: 4, needed: 5 }]);

  await check('shows a rule it found for one place beside the wider one, which counts everywhere else', async view => {
    assert(view.watching().join('|') === 'Send back work that breaks your rules|Send back work that breaks your rules'
      && view.rows('Watching')[0].includes('Only in harbor/lakehouseFound in your work4 of 5') && view.rows('Watching')[1].includes('It returns finished work to its task'),
    `It says which place it is for and where it comes from: ${view.rows('Watching').join(' | ')}`);
    await view.open('Send back work that breaks your rules');
    assert(view.title()?.includes('Send back work that breaks your rules in harbor/lakehouse') === true && view.dialog()?.querySelector('textarea') === null
      && view.said()?.includes('in harbor/lakehouse') === true, `Its box says what it does there, with no text to change: ${view.said()}`);
    await view.click('Close');
    // The two share a name, so their switches say the place.
    await view.turn('Send back work that breaks your rules in harbor/lakehouse');
    assert(view.on().length === 1 && view.watching().length === 1 && view.rows('Watching')[0].includes('Everywhere but harbor/lakehouse, where it is on.'),
      `The wider one says what is left for it: ${view.rows('Watching').join(' | ')}`);
    await view.pick('Send back work that breaks your rules in harbor/lakehouse', 'Remove rule');
    assert(view.rows('On')[0].includes('Removed “Send back work that breaks your rules in harbor/lakehouse”.') && view.rows('Watching')[0].includes('It returns finished work to its task'),
      `Removed, it says which one went: ${view.rows('On').join(' | ')}`);
  }, [{ ...BUILT_IN.check, inRow: 2 }, { ...foundIn(BUILT_IN.check, 'harbor/lakehouse'), inRow: 4 }]);

  await check('says a wider rule is done only where one is on for a whole repository', async view => {
    assert(view.rows('Watching')[0].includes('An agent reads the change before you do.') && view.rows('Watching')[0].includes('0 of 10'), `One for a person leaves the others there: ${view.rows('Watching')[0]}`);
  }, [BUILT_IN.review, { ...foundIn(BUILT_IN.review, 'harbor/mirror', { name: 'Prepare reviews from riley', authors: ['riley'] }), mode: 'SUGGEST' }]);

  await check('removes any rule where it stands, undoes it, and brings one back later', async view => {
    await view.pick('Answer your reviewers', 'Remove rule');
    assert(view.rows('On')[0].includes('Removed “Answer your reviewers”. It won’t do this or ask again.') && backend.rules[0].removed
      && view.host.querySelector('.setw-rule-old') === null, `It stops at once and says so where it stood: ${view.rows('On').join(' | ')}`);
    assert(document.activeElement?.textContent === 'Undo', 'The way back has the focus the removed row had');
    await view.click('Undo');
    assert(view.on().join() === 'Answer your reviewers' && !backend.rules[0].removed, 'Undo has it go on as before');
    backend.refuses = 'The rules could not be saved';
    await view.pick('Prepare reviews', 'Remove rule');
    assert(view.alert() === 'Not removed. The rules could not be savedTry again' && view.watching().join() === 'Prepare reviews', `One that could not be removed stays and says why: ${view.alert()}`);
    backend.refuses = null;
    await view.click('Try again');
    assert(view.rows('Watching')[0].includes('Removed “Prepare reviews”'), 'So does one it only watched');
  }, [{ ...BUILT_IN.answer, mode: 'SUGGEST' }, BUILT_IN.review]);

  await check('keeps what was removed in a fold, and says why it went', async view => {
    const old = element<HTMLDetailsElement>('.setw-rule-old', view.host);
    assert(old.querySelector('summary')?.textContent === '2 removed' && !old.open, 'They stay out of the way');
    old.open = true;
    const rows = [...old.querySelectorAll('.setw-row')].map(row => row.textContent ?? '');
    assert(rows[0].includes('Merge approved pull requestsYou said no twice.') && rows[1].includes('Send back work that breaks your rulesCame with Shifting'), `Each says why it is there: ${rows.join(' | ')}`);
    await view.click('Bring back');
    assert(view.watching().includes('Merge approved pull requests') && old.querySelector('summary')?.textContent === '1 removed', 'Brought back, it watches again');
  }, [{ ...BUILT_IN.merge, removed: true, saidNo: true }, { ...BUILT_IN.check, removed: true }, BUILT_IN.review]);

  await check('opens a rule from its row, edits its text, and shows each time it counted', async view => {
    await view.open('Review PRs that need me');
    assert(view.title()?.includes('Edit rule') === true && view.text() === RULE, 'A rule of the user’s own opens as text');
    const record = view.record();
    assert(record.length === 4 && record[0].startsWith('Not decided yet acme/warehouse #4524Cache block reads')
      && record[1].startsWith('You didn’t, in time acme/warehouse #4523') && record[3].startsWith('You did it acme/warehouse #4521')
      && record[2].startsWith('You did it · You’re growing in plugin/storage (Contributor, rising), so it only watched acme/warehouse #4522'),
    `The box lists each time with what you did: ${record.join(' | ')}`);
    await view.type(RULE.replace('need me', 'ask for me'));
    await view.click('Save rule');
    assert(view.watching().join() === 'Review PRs that ask for me' && view.dialog() === null, `The edit is saved: ${view.watching().join(' | ')}`);
  }, [own('rule-1', RULE)]);

  await check('shows what you did with the work a rule prepared', async view => {
    await view.open('Review PRs that suggest');
    const record = view.record();
    assert(record.length === 3 && record[0].startsWith('Daily limit acme/warehouse #4533') && record[1].startsWith('You changed it first acme/warehouse #4532')
      && record[2].startsWith('You didn’t use it acme/warehouse #4531'), `The box shows a skipped one's reason, an edited one and one turned down: ${record.join(' | ')}`);
  }, [{ ...own('rule-3', RULE.replace('need me', 'suggest')), mode: 'SUGGEST' }]);

  await check('shows what a rule of your own may do by itself before it is turned on, and turns it off once its words change', async view => {
    await view.turn('Merge my docs changes');
    assert(view.isOn('Merge my docs changes') === false && view.title()?.includes('Turn on this rule') === true, 'Its switch opens what it may do');
    const may = view.may() ?? '';
    assert(may.includes('Where: in acme/warehouse · touching docs/**') && may.includes('Notes (not enforced)Only on Fridays.') && may.includes('Conditions written in notes are not enforced.')
      && may.includes('Works where you have write access, also in repositories you do not watch.'), `It says where it acts and what of its text counts: ${may}`);
    await view.click('Cancel');
    assert(view.isOn('Merge my docs changes') === false, 'Cancelling turns nothing on');
    await view.turn('Merge my docs changes');
    await view.click('Turn it on');
    assert(view.dialog() === null && view.isOn('Merge my docs changes') === true, 'The click under what it may do turns it on');
    await view.open('Merge my docs changes');
    assert(view.dialog()?.textContent?.includes('Any other change turns it off') === true, 'Editing says that it will stop');
    await view.type(`${RULE}\nCheck retry handling.`);
    await view.click('Save rule');
    assert(view.isOn('Review PRs that need me') === false, 'Changed words need the user to look again');
    await view.turn('Merge my own lines');
    assert(view.may()?.includes('repositories you do not watch') === false, 'A rule on your own lines needs a watched repository, so it promises nothing else');
  }, [merging('rule-5', 'Merge my docs changes', { paths: ['docs/**'] }), merging('rule-6', 'Merge my own lines', { ownedLines: true })]);

  await check('opens what a rule may do when a card asks about it, and lets the card ask again', async view => {
    try {
      // The card's Look at it in Settings opens this page at `?on=<id>`, here while the page is already open.
      window.location.hash = '#/settings/agents/rules?on=rule-5';
      await settle();
      assert(view.may()?.includes('Merge my docs changes') === true, 'The card opens the rule’s own box');
      await view.click('Cancel');
      assert(view.dialog() === null && window.location.hash === '#/settings/agents/rules' && view.isOn('Merge my docs changes') === false,
        `Cancelling turns nothing on and drops the request: ${window.location.hash}`);
      window.location.hash = '#/settings/agents/rules?on=rule-5';
      await settle();
      await view.click('Turn it on');
      assert(view.dialog() === null && view.isOn('Merge my docs changes') === true, 'The click turns on the rule the user looked at');
    }
    finally { window.location.hash = ''; }
  }, [merging('rule-5', 'Merge my docs changes')]);

  await check('opens the rule a card in a task asked for, and forgets it once it is closed', async view => {
    try {
      window.location.hash = '#/settings/agents/rules?rule=rule-4';
      await settle();
      assert(view.title()?.includes('Edit rule') === true && view.record().length === 1, `The rule opens with its record: ${view.title()}`);
      await view.click('Cancel');
      assert(view.dialog() === null && window.location.hash === '#/settings/agents/rules', `Closed, it stays closed: ${window.location.hash}`);
    }
    finally { window.location.hash = ''; }
  }, [{ ...own('rule-4', RULE), mode: 'AUTO', version: 2 }]);

  await check('shows what each run of a rule was about and what came of it, and opens its pull request', async view => {
    await view.open('Review PRs that need me');
    assert(view.record()[0]?.startsWith('Daily limit ') && view.record()[0].includes('Cache block reads2 comments by riley · Daily limit'),
      `A run says what it was about, and a budget skip its reason instead of suggesting agreement or success: ${view.record().join(' | ')}`);
    const opened: unknown[] = [];
    const listen = (event: Event) => opened.push((event as CustomEvent).detail);
    window.addEventListener('shifting:zoom-reference', listen);
    try {
      await view.click('acme/warehouse #4533');
      assert(view.dialog() === null && JSON.stringify(opened) === '[{"kind":"pull","repo":"acme/warehouse","number":4533}]', `Its pull request opens in place of the box: ${JSON.stringify(opened)}`);
    }
    finally { window.removeEventListener('shifting:zoom-reference', listen); }
  }, [{ ...own('rule-4', RULE), mode: 'AUTO', version: 2 }]);

  await check('switches what the Assistant does beside the rules, one by one', async view => {
    const rows = view.rows('The Assistant, on its own');
    assert(rows.length === 5 && rows[0].startsWith('Today’s picks') && rows[1].startsWith('Read what people ask') && rows[2].startsWith('Decide for me') && rows[3].startsWith('Pushes')
      && rows[4].startsWith('Quiet finishes'), `They have a list of their own, and Decide for me's kinds sit under it: ${rows.join(' | ')}`);
    await view.turn('Quiet finishes');
    assert(backend.saved.at(-1)?.quietFinishes === false && backend.saved.at(-1)?.decideForMe === true && view.isOn('Quiet finishes') === false, 'Turning Quiet finishes off saves only that setting');
    await view.turn('Quiet finishes');
    assert(backend.saved.at(-1)?.quietFinishes === true && view.isOn('Quiet finishes') === true, 'It turns on again');
    await view.turn('Decide for me');
    assert(!view.rows('The Assistant, on its own').some(row => row.startsWith('Pushes')), 'Decide for me off hides its kinds');
  });

  await check('says what a built-in rule does in words, with nothing to save', async view => {
    await view.open('Answer your reviewers');
    assert(view.title()?.includes('Answer your reviewers') === true && view.dialog()?.querySelector('textarea') === null, 'Its box carries its name, and no text to change');
    const said = view.said() ?? '';
    assert(said.includes('WhenA reviewer comments on your pull request') && said.includes('You send them with one click.') && said.includes('at most 3 times a day') && said.includes('Do it well.'),
      `It says when it works, who sends the answers, how often it starts and what the agent is told: ${said}`);
    assert(!(view.dialog()?.textContent ?? '').includes('Check rule'), 'Nothing rechecks it');
    await view.turn('Answer your reviewers, on');
    assert(view.isOn('Answer your reviewers') === true && view.dialog() !== null, 'It can be turned on where it says what it does');
    await view.click('Close');
    assert(view.dialog() === null, 'Close closes the box');
  });

  await check('adds a rule from the form: a suggestion fills it, it says what the rule does, and saves it to watch', async view => {
    await view.click('Write your own rule');
    assert(view.dialog()?.querySelector('[role="radio"][aria-checked="true"]')?.textContent === 'Do something when…', 'The button adds a job');
    await view.choose('When', 'PULL_REQUEST_READY');
    const does = () => view.dialog()?.querySelector('[aria-label="What it does"]')?.textContent;
    assert(does() === 'It merges yours once they are approved and checks pass.', `The event says what Shifting then does: ${does()}`);
    await view.click('Start on bugs assigned to me');
    assert(view.field('When').value === 'ISSUE_ASSIGNED' && does() === 'An agent makes a first version on your Mac.' && view.field('Labels').value === 'bug'
      && view.field('Name').value === 'Start on bugs assigned to me' && view.dialog()?.querySelector('[aria-label="Folders"]') === null, 'A suggestion fills the form, and an issue has no folders');
    await view.fill('Repositories', 'acme/warehouse, acme/api');
    await view.fill('How', '');
    await view.click('Save rule');
    assert(view.dialog() === null, 'Saving closes the dialog');
    assert(backend.added.at(-1) === ['---', 'name: Start on bugs assigned to me', 'when: issue-assigned', 'repositories: [acme/warehouse, acme/api]', 'labels: [bug]',
      'does: task', 'agrees-when: started-task', '---', 'Find where the change belongs and make it, with tests.'].join('\n'), `The form writes the rule file: ${backend.added.at(-1)}`);
    assert(view.watching().includes('Start on bugs assigned to me') && view.isOn('Start on bugs assigned to me') === false, `The rule only watches: ${view.watching().join(' | ')}`);
  }, [BUILT_IN.answer]);

  await check('switches a built-in pull request rule off, adds rules for one repository, and edits and removes rules on the page', async view => {
    await settle();
    assert(JSON.stringify(view.standards()) === JSON.stringify(['All CI checks passBuilt inEvery repository', 'No review thread is left openBuilt inEvery repository',
      'At least one approvalEvery repositoryEdit', 'Under 500 changed linesacme/api onlyEdit']),
    `Shifting's rules come first, then the user's for every repository, then each repository's: ${JSON.stringify(view.standards())}`);
    const section = element<HTMLElement>('section[aria-label="What makes a pull request good"]', document.body);
    assert(!view.standards()[0].includes('Edit') && section.querySelector('[aria-label="Edit All CI checks pass"]') === null, 'A built-in rule’s words can’t be edited');
    await view.click('Enable No review thread is left open');
    assert(JSON.stringify(backend.off) === JSON.stringify(['builtin-threads-resolved']) && backend.everywhere === 'At least one approval'
      && section.querySelector('[aria-label="Enable No review thread is left open"]')?.getAttribute('aria-checked') === 'false', 'Its switch turns it off and keeps every list');

    await view.clickIn('What makes a pull request good', 'Add a rule');
    assert(view.dialog()?.querySelector('[role="radio"][aria-checked="true"]')?.textContent === 'A pull request is good if…', 'The section adds its own kind');
    const chip = (label: string) => [...view.dialog()?.querySelectorAll<HTMLButtonElement>('.setw-chip') ?? []].find(each => each.textContent === label);
    assert(chip('All CI checks pass') === undefined, 'A built-in rule is not offered again');
    assert(chip('At least one approval')?.disabled === true, 'A suggestion already counted for every repository shows as added');
    assert(view.dialog()?.textContent?.includes('2 rules count for every repository now') === true, 'The count takes in the built-in rules that are on');
    await view.choose('Applies to', 'ws-1');
    assert(chip('At least one approval')?.disabled === false, 'For one repository alone it can be added');
    await view.click('At least one approval');
    await view.click('Under 500 changed lines');
    await view.click('At least one approval');
    await view.fill('Rule', 'Changes under storage/ need a maintainer');
    view.field('Rule').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await settle();
    const items = () => [...view.dialog()?.querySelectorAll('[aria-label="Rules to add"] [role="listitem"]') ?? []].map(item => item.textContent);
    assert(JSON.stringify(items()) === JSON.stringify(['Under 500 changed lines', 'Changes under storage/ need a maintainer']) && view.field('Rule').value === ''
      && chip('Under 500 changed lines')?.getAttribute('aria-pressed') === 'true' && chip('At least one approval')?.getAttribute('aria-pressed') === 'false',
      `Suggestions are picked and dropped, and Enter lists a rule of your own, each as its own item: ${JSON.stringify(items())}`);
    await view.click('Remove Under 500 changed lines');
    await view.fill('Rule', 'Every new endpoint has a test');
    await view.click('Save 2 rules');
    assert(view.dialog() === null && backend.repository['ws-1'] === 'Changes under storage/ need a maintainer\nEvery new endpoint has a test'
      && backend.everywhere === 'At least one approval' && JSON.stringify(backend.off) === JSON.stringify(['builtin-threads-resolved']),
    'One save adds every listed rule and the one still typed, to that repository’s list only, and leaves the switches');
    assert(view.standards().some(row => row.startsWith('Changes under storage/ need a maintaineracme/warehouse only')), `The page lists it: ${view.standards().join(' | ')}`);
    await view.click('Edit Under 500 changed lines');
    await view.fill('Rule', 'Under 400 changed lines');
    await view.click('Save rule');
    assert(backend.repository['ws-2'] === 'Under 400 changed lines' && view.standards().some(row => row.startsWith('Under 400 changed lines')), 'An edit replaces the rule');
    await view.click('Edit At least one approval');
    await view.click('Remove rule');
    assert(view.dialog() === null && backend.everywhere.length === 0 && !view.standards().some(row => row.startsWith('At least one approval')), 'Remove drops it');
    await view.click('Enable No review thread is left open');
    assert(backend.off.length === 0 && section.querySelector('[aria-label="Enable No review thread is left open"]')?.getAttribute('aria-checked') === 'true',
      'Switched back on, it counts again');
  });

  return results;
}
