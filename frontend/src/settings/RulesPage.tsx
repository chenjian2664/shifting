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
import { Button, Failure, Loading, SegmentedControl, WaitButton } from '@shifting/ui/slate';
import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react';
import {
  BellOff, Check, ChevronRight, CircleCheck, CircleSlash, Clock, Eye, MessageCircleQuestion, Minus, Pencil, PencilLine, Plus, ShieldCheck, Sunrise, Trash2, Undo2, X, type LucideIcon,
} from 'lucide-react';
import { exactTime, plural, refText, shortDate } from '@shifting/ui/displayText';
import type { BriefRulesDto, BuiltInRuleDto } from '../artifacts/contracts';
import { errorMessage } from '../errorMessage';
import { zoomReference } from '../githubReference';
import AddRuleDialog, { changeStandards, FOLLOWERS, instructionName, RULE_KINDS, ruleLines, type RuleKind, type RuleWorkspace } from '../rules/AddRuleDialog';
import { lookFirst, RULE_EVENTS, ruleJob, ruleLabel, rulePlace, runAnswer, runOutcome, sendsItself, stoppedWords } from '../rules/ruleWords';
import { useAsyncAction } from '../useAsyncAction';
import type {
  AgentRuleAgreement, AgentRuleDefinitionDto, AgentRuleDto, AgentRuleRunDto, AgentRuleVerdict, AgentSkillDto, AgentSkillInput, AgentSkillScope, AssistantDecisionLevel,
  AssistantDecisionRecordDto, RuleTallyDto,
} from '../types';
import { AddAction, Badge, Dialog, MoreMenu, SaveButton, SaveState, Segmented, SettingsCard, SettingsRow, Toggle, type SegmentedOption } from './primitives';
import { settingsRoute } from './routes';
import { Unread } from './Unread';
import { useLoaded, useLoadedSettings, type Loaded, type Known } from './saves';

/** What the Assistant does beside the rules, in the order the page lists it. */
const BEHAVIORS: { key: 'todayPicks' | 'readAsks' | 'decideForMe' | 'quietFinishes'; icon: LucideIcon; title: string; subtitle: string }[] = [
  { key: 'todayPicks', icon: Sunrise, title: 'Today’s picks', subtitle: 'Each morning it picks a few things to do first.' },
  { key: 'readAsks', icon: MessageCircleQuestion, title: 'Read what people ask', subtitle: 'It says whether a question or a mention needs you, and drafts the reply.' },
  { key: 'decideForMe', icon: CircleCheck, title: 'Decide for me', subtitle: 'It answers a task’s questions as you would, as far as you let it for each kind.' },
  { key: 'quietFinishes', icon: BellOff, title: 'Quiet finishes', subtitle: 'No alert when a task ends with nothing for you.' },
];

const DECISION_KINDS: Record<string, string> = {
  PUSH: 'Pushes', PR_DESCRIPTION: 'PR title and description edits', REVIEW_REPLIES: 'Review replies', CLOSE: 'Closing the task’s PR', REPLACE: 'Moving the task’s PR',
  QUESTION: 'Question cards', GO_ON: 'Questions to go on', CHOICE: 'Choices at a turn’s end', COMMAND: 'Commands', FILE_CHANGE: 'File changes', OTHER: 'Tool requests',
};
const DECISION_LEVELS: SegmentedOption<AssistantDecisionLevel>[] = [{ value: 'WATCH', label: 'Watch' }, { value: 'SUGGEST', label: 'Suggest' }, { value: 'ACT', label: 'Act' }];

/** The levels a kind can stand at; one the Assistant cannot carry out stops at Suggest. */
export function decisionLevels(cap: AssistantDecisionLevel): SegmentedOption<AssistantDecisionLevel>[] {
  return DECISION_LEVELS.slice(0, DECISION_LEVELS.findIndex(level => level.value === cap) + 1);
}

/** What happened for a kind, as counts with their sentence on hover; nothing for what has not happened. */
export function decisionCounts(record: AssistantDecisionRecordDto): { mark?: 'acted' | 'wrong'; text: string; title: string }[] {
  return [
    ...record.acted > 0 ? [{ mark: 'acted' as const, text: `${record.acted}`, title: `Decided for you ${plural(record.acted, 'time')}` }] : [],
    ...record.wrong > 0 ? [{ mark: 'wrong' as const, text: `${record.wrong}`, title: `You marked ${plural(record.wrong, 'answer')} wrong` }] : [],
    ...record.compared > 0 ? [{ text: `${record.agreed}/${record.compared}`, title: `Its pick matched your own answer ${record.agreed} of ${plural(record.compared, 'time')}` }] : [],
  ];
}

const RULE_AGREEMENTS: Record<AgentRuleAgreement, string> = {
  REVIEWED: 'you review it',
  STARTED_TASK: 'you start a task on it',
  UPDATED_BRANCH: 'you update its branch',
  OPENED_BACKPORT: 'you open its backport',
  ALLOWED: 'you allow the request',
  MERGED: 'you merge the pull request',
  ASKED_FOR_CHANGES: 'you ask it for changes',
  RERAN_CHECKS: 'you rerun the checks',
  SENT_ANSWERS: 'you send them',
};

const VERDICTS: Record<AgentRuleVerdict, LucideIcon> = { AGREED: Check, EDITED: PencilLine, DISAGREED: Minus, PENDING: Clock };

/** How a run shows in the record: what the user did, or why a suggestion had nothing to judge; a run that only watched says why beside it. */
const shown = (run: AgentRuleRunDto): { label: string; icon: LucideIcon; tone: string } => run.authorization !== null
  ? { label: run.skipped ?? (run.outcome === null ? 'Not started yet' : runOutcome(run.outcome)), icon: ShieldCheck, tone: 'automatic' }
  : run.skipped !== null && run.suggestion
  ? { label: run.skipped, icon: CircleSlash, tone: 'skipped' }
  : { label: `${runAnswer(run)}${run.skipped === null ? '' : ` · ${run.skipped}`}`, icon: VERDICTS[run.verdict], tone: run.verdict.toLowerCase() };

// Narrower than the built-in Prepare reviews, so the example is a rule worth adding beside it.
const EXAMPLE = `---
name: Review storage changes
when: review-requested
paths: src/storage/**
does: review
agrees-when: reviewed
---
Check migrations and locking first. Draft comments only.`;

/** Where a rule applies beyond its event, in the order its header names them. */
function filters(rule: AgentRuleDefinitionDto): string {
  return [
    rule.repositories.length > 0 ? `in ${rule.repositories.join(', ')}` : '',
    rule.paths.length > 0 ? `touching ${rule.paths.join(', ')}` : '',
    rule.labels.length > 0 ? `labeled ${rule.labels.join(', ')}` : '',
    rule.authors.length > 0 ? `by ${rule.authors.join(', ')}` : '',
    rule.hosts.length > 0 ? `hosts ${rule.hosts.join(', ')}` : '',
    rule.operations.length > 0 ? `operations ${rule.operations.join(', ')}` : '',
    rule.ownedLines ? 'your changed lines only' : '',
  ].filter(part => part !== '').join(' · ');
}

/** As many of the rules it watches as show at once, the nearest to its question first. */
const WATCHED = 3;
const near = (rule: AgentRuleDto): number => rule.able ? Math.min(rule.inRow / rule.needed, 1) : -1;

/** Where one of Shifting's own rules that only watches is left to count, when the same job is on for all of some repositories. */
function elsewhere({ mode, rule }: AgentRuleDto, on: readonly AgentRuleDto[]): string | null {
  const done = [...new Set(on.filter(({ removed, rule: other }) => !removed && other.event === rule.event && other.action === rule.action
    && [other.paths, other.labels, other.authors].every(only => only.length === 0) && !other.ownedLines).flatMap(other => other.rule.repositories))];
  if (mode !== 'OBSERVE' || done.length === 0) return null;
  return `Everywhere but ${done.length > 2 ? `${done.length} repositories` : done.join(' and ')}, where it is on.`;
}

/** The spans what rules did is counted over; it is kept for a year. */
const SPANS = [{ value: '7', label: '7 days' }, { value: '30', label: '30 days' }, { value: '365', label: 'Year' }] as const;
type Span = typeof SPANS[number]['value'];
/** What a rule's work is about, where that is not a pull request. */
const ITEMS: Partial<Record<AgentRuleDto['rule']['action'], string>> = { CHECK: 'task', TASK: 'issue' };

/** How much a rule did in the chosen span, or since when it is on. */
function Did({ rule: { since, rule }, tally }: { rule: AgentRuleDto; tally: RuleTallyDto | undefined }) {
  if (tally === undefined) return <span className="setw-rule-far">Since {new Date(since).toDateString() === new Date().toDateString() ? 'today' : shortDate(since)}</span>;
  return <span className="setw-rule-far" title={`Last on ${exactTime(tally.last)}`}>{plural(tally.times, 'time')} · {plural(tally.items, ITEMS[rule.action] ?? 'pull request')}</span>;
}

/** How often in a row the user did a rule's job by hand, as a dot each out of what it takes for a question. */
function InRow({ rule: { able, inRow, needed } }: { rule: AgentRuleDto }) {
  if (!able) return <span className="setw-rule-far">{inRow} in a row</span>;
  const done = Math.min(inRow, needed);
  return <span className="setw-rule-far" title={`It asks after ${needed} in a row`}>
    <span className="setw-rule-dots" aria-hidden="true">{Array.from({ length: needed }, (_, at) => <i key={at} className={at < done ? 'is-done' : undefined} />)}</span>{done} of {needed}
  </span>;
}

/** The rule another page asked for: `?on=<id>` to look at it before it is turned on, `?rule=<id>` to see what it does and did. */
function askedFor(): { on: string | null; rule: string | null } {
  const query = new URLSearchParams(window.location.hash.split('?')[1] ?? '');
  return { on: query.get('on'), rule: query.get('rule') };
}

/**
 * Every rule, by what it is for: what Shifting does for the user, what it only watches them do by hand until it asks, what makes a pull
 * request good, and how agents should work. Each of the first two has a switch and can be removed; nobody has to write one.
 */
export default function RulesPage({ leading, rules, skills, workspaces, onSkillSave, onSkillToggle, onSkillRemove }: {
  /** What comes before the rules: how far a task goes by itself once it is done. */
  leading?: ReactNode;
  rules: Loaded<AgentRuleDto[]>;
  skills: Loaded<AgentSkillDto[]>;
  /** The watched repositories, null until they are read. A pull request rule can apply to one alone; keep the array stable, since a new one reads the rules again. */
  workspaces: Known<RuleWorkspace[]>;
  onSkillSave: (input: AgentSkillInput, id: string) => Promise<unknown>;
  onSkillToggle: (skill: AgentSkillDto, enabled: boolean) => Promise<unknown>;
  onSkillRemove: (skill: AgentSkillDto) => Promise<unknown>;
}) {
  const [adding, setAdding] = useState<RuleKind | null>(null);
  const standards = useLoaded(async () => Object.fromEntries(await Promise.all((workspaces.value ?? []).map(async each => [each.id, await window.bridge.getBriefRules(each.id)] as const))), workspaces.value);
  const [instruction, setInstruction] = useState<AgentSkillDto | null>(null);
  const [turning, setTurning] = useState<AgentRuleDto | null>(null);
  const [asked, setAsked] = useState(askedFor);
  useEffect(() => {
    const read = () => setAsked(askedFor());
    window.addEventListener('hashchange', read);
    return () => window.removeEventListener('hashchange', read);
  }, []);
  // A rule a card asked about opens once the rules are read, unless it is on or gone already.
  const looking = turning ?? rules.value?.find(rule => rule.id === asked.on && !rule.removed && rule.mode === 'OBSERVE') ?? null;
  const answered = () => {
    if (asked.on === null && asked.rule === null) return;
    setAsked({ on: null, rule: null });
    // Without the request in the address, the card's next click opens the dialog again.
    window.history.replaceState(null, '', settingsRoute('rules'));
  };
  const closeLook = () => { setTurning(null); answered(); };
  const [chosen, setEditing] = useState<AgentRuleDto | 'new' | null>(null);
  const editing = chosen ?? rules.value?.find(rule => rule.id === asked.rule) ?? null;
  // A rule removed in this visit stays where it was, with its Undo.
  const [justRemoved, setJustRemoved] = useState<readonly string[]>([]);
  const [allWatched, setAllWatched] = useState(false);
  const known = rules.value ?? [];
  const listed = [...known.filter(rule => rule.builtIn), ...known.filter(rule => !rule.builtIn)];
  const shows = listed.filter(rule => !rule.removed || justRemoved.includes(rule.id));
  const [span, setSpan] = useState<Span>('30');
  const tallies = useLoaded<RuleTallyDto[]>(() => window.bridge.getAgentRuleTallies(Number(span)), span);
  const did = new Map((tallies.value ?? []).map(tally => [tally.ruleId, tally]));
  // The busiest first, so the list answers which rule does the most.
  const on = shows.filter(rule => rule.mode !== 'OBSERVE').toSorted((left, right) => (did.get(right.id)?.times ?? 0) - (did.get(left.id)?.times ?? 0));
  const watched = shows.filter(rule => rule.mode === 'OBSERVE').toSorted((left, right) => near(right) - near(left));
  const gone = listed.filter(rule => !shows.includes(rule));
  const why = (rule: AgentRuleDto) => rule.stopped ? stoppedWords(rule) : null;
  const says = (rule: AgentRuleDto) => rule.found ? <span className="setw-rule-place">{[`Only in ${rulePlace(rule)}`, why(rule)?.says ?? sendsItself(rule)?.brief ?? ''].filter(part => part !== '').join(' · ')}
    <span title="Shifting found this in what you do"><Badge>Found in your work</Badge></span></span>
    : why(rule)?.says ?? (rule.builtIn ? elsewhere(rule, on) ?? ruleJob(rule).does
    : [RULE_EVENTS[rule.rule.event], filters(rule.rule), sendsItself(rule)?.brief ?? '', rule.able ? '' : 'Shifting can’t do this yet, it only counts'].filter(part => part !== '').join(' · '));

  const turn = (rule: AgentRuleDto, next: boolean) => {
    if (!next) return rules.keep(() => window.bridge.watchAgentRule(rule.id));
    if (!lookFirst(rule)) return rules.keep(() => window.bridge.turnOnAgentRule(rule.id, 'TURN_ON', rule.version));
    setTurning(rule);
    return undefined;
  };
  /** The rule whose dialog is open, as it stands by now: its switch is in there too. */
  const opened = editing === null || editing === 'new' ? null : known.find(({ id }) => id === editing.id) ?? editing;

  const row = (rule: AgentRuleDto) => {
    const { id, version, rule: { name } } = rule;
    const label = ruleLabel(rule);
    if (rule.removed) {
      return <SettingsRow key={id} icon={<Trash2 size={16} aria-hidden="true" />}
        title={<span className="setw-rule-gone" role="status">Removed “{label}”. It won’t do this or ask again.</span>}>
        <SaveButton variant="outline" autoFocus unsaved="Not brought back." onClick={() => rules.keep(() => window.bridge.restoreAgentRule(id))}><Undo2 aria-hidden="true" />Undo</SaveButton>
      </SettingsRow>;
    }
    const { icon: Icon } = ruleJob(rule);
    const isOn = rule.mode !== 'OBSERVE';
    const stopped = why(rule);
    return <SettingsRow key={id} icon={<Icon size={16} aria-hidden="true" />} subtitle={says(rule)}
      title={<button type="button" className="setw-rule-open" aria-haspopup="dialog" onClick={() => setEditing(rule)}>{name}</button>}>
      {stopped !== null ? <SaveButton variant="outline" onClick={() => rules.keep(() => window.bridge.turnOnAgentRule(id, 'KEEP', version))}>{stopped.keep}</SaveButton>
        : isOn ? <Did rule={rule} tally={did.get(id)} /> : <InRow rule={rule} />}
      {rule.able && <Toggle on={isOn} label={label} onChange={next => turn(rule, next)} />}
      <MoreMenu label={`More for ${label}`} items={[
        { ...rule.builtIn || rule.found ? { label: 'What it does', icon: <Eye aria-hidden="true" /> } : { label: 'Edit…', icon: <Pencil aria-hidden="true" /> }, run: () => setEditing(rule) },
        { label: 'Remove rule', icon: <Trash2 aria-hidden="true" />, destructive: true, unsaved: 'Not removed.',
          run: () => { setJustRemoved(ids => [...ids, id]); return rules.keep(() => window.bridge.removeAgentRule(id)); } },
      ]} />
    </SettingsRow>;
  };

  return (
    <div className="setw-page setw-rules">
      <h1>Rules</h1>
      {leading}

      <section aria-label="On">
        <div className="setw-section"><span className="setw-section-title">On</span><span className="setw-section-note">Shifting does these for you</span>
          {on.length > 0 && <SegmentedControl<Span> className="setw-rule-span" size="sm" aria-label="Count what they did over" options={SPANS} value={span} onValueChange={setSpan} />}</div>
        <SettingsCard>
          {rules.value === null ? <Unread {...rules} what="your rules" line />
            : on.length > 0 && tallies.value === null && tallies.error === null ? <Loading>Loading your rules…</Loading>
            : on.length === 0 ? <div className="setw-row-empty">Nothing yet. Turn on one below, or say yes when it asks.</div> : on.map(row)}
          {rules.value !== null && on.length > 0 && tallies.value === null && tallies.error !== null && <Unread {...tallies} what="how much they did" line />}
        </SettingsCard>
      </section>

      {rules.value !== null && <>
        {watched.length > 0 && <section aria-label="Watching">
          <div className="setw-section"><span className="setw-section-title">Watching</span>
            <span className="setw-section-note">You do these by hand. It asks when you have done one often enough in a row</span></div>
          <SettingsCard>
            {(allWatched || watched.length <= WATCHED + 1 ? watched : watched.slice(0, WATCHED)).map(row)}
            {!allWatched && watched.length > WATCHED + 1 && <button type="button" className="setw-rule-more" onClick={() => setAllWatched(true)}>{watched.length - WATCHED} more</button>}
          </SettingsCard>
        </section>}

        {gone.length > 0 && <details className="setw-rule-old">
          <summary><ChevronRight size={14} aria-hidden="true" />{gone.length} removed</summary>
          <SettingsCard>
            {gone.map(rule => {
              const { icon: Icon } = ruleJob(rule);
              return <SettingsRow key={rule.id} icon={<Icon size={16} aria-hidden="true" />} title={ruleLabel(rule)}
                subtitle={rule.saidNo ? 'You said no twice.' : rule.builtIn ? 'Came with Shifting' : rule.found ? 'Found in your work' : says(rule)}>
                <SaveButton variant="ghost" unsaved="Not brought back." onClick={() => rules.keep(() => window.bridge.watchAgentRule(rule.id))}><Undo2 aria-hidden="true" />Bring back</SaveButton>
              </SettingsRow>;
            })}
          </SettingsCard>
        </details>}

        <div className="setw-rule-own">
          <Button variant="outline" type="button" onClick={() => setAdding('act')}><Plus aria-hidden="true" />Write your own rule</Button>
          <span className="setw-dim">Only for what is not listed here.</span>
        </div>
      </>}

      <section aria-label="The Assistant, on its own">
        <div className="setw-section"><span className="setw-section-title">The Assistant, on its own</span><span className="setw-section-note">What it reads and answers for you</span></div>
        <SettingsCard><AssistantSwitches /></SettingsCard>
      </section>

      <section aria-label={RULE_KINDS.good.title}>
        <div className="setw-section"><span className="setw-section-title">{RULE_KINDS.good.title}</span>
          <span className="setw-section-note">The Brief checks each one</span></div>
        <SettingsCard footer={<AddAction label="Add a rule" onClick={() => setAdding('good')} />}>
          <Standards workspaces={workspaces} lists={standards} />
        </SettingsCard>
        <div className="setw-footnote">A pull request that breaks one is Not good. Counts from the next brief you write.</div>
      </section>

      <section aria-label={RULE_KINDS.work.title}>
        <div className="setw-section"><span className="setw-section-title">{RULE_KINDS.work.title}</span>
          <span className="setw-section-note">Agents and the Assistant follow these</span></div>
        <SettingsCard footer={<AddAction label="Add a rule" onClick={() => setAdding('work')} />}>
          {skills.value === null ? <Unread {...skills} what="your instructions" line /> : skills.value.map(skill => <SettingsRow key={skill.id} title={skill.name} badge={skill.builtIn ? <Badge>Built in</Badge> : undefined}
            subtitle={FOLLOWERS[skill.scope].row}>
            <Button variant="ghost" type="button" className="setw-btn is-quiet" aria-label={`${skill.builtIn ? 'View' : 'Edit'} ${skill.name}`}
              onClick={() => setInstruction(skill)}>
              {skill.builtIn ? <Eye size={12} /> : <Pencil size={12} />}<span>{skill.builtIn ? 'View' : 'Edit'}</span>
            </Button>
            <Toggle on={skill.enabled} label={`Enable ${skill.name}`} onChange={enabled => onSkillToggle(skill, enabled)} />
          </SettingsRow>)}
        </SettingsCard>
        <div className="setw-footnote">Applies from the next turn · a running turn keeps its instructions</div>
      </section>

      {adding !== null && <AddRuleDialog kind={adding} workspaces={workspaces.value ?? []} onClose={() => setAdding(null)}
        onPaste={() => { setAdding(null); setEditing('new'); }}
        onSaved={kind => { void { act: rules, good: standards, work: skills }[kind].read(); }} />}
      {instruction !== null && <InstructionDialog skill={instruction} onCancel={() => setInstruction(null)}
        onSave={async input => { await onSkillSave(input, instruction.id); setInstruction(null); }}
        onRemove={async () => { await onSkillRemove(instruction); setInstruction(null); }} />}
      {looking !== null && <TurnOnRule rule={looking} onCancel={closeLook}
        onTurnOn={async () => { await rules.keep(() => window.bridge.turnOnAgentRule(looking.id, 'TURN_ON', looking.version)); closeLook(); }} />}

      {editing !== null && (
        <RuleDialog
          rule={opened}
          onTurn={opened === null ? undefined : next => turn(opened, next)}
          onCancel={() => { setEditing(null); answered(); }}
          onSave={async text => { await rules.keep(() => editing === 'new' ? window.bridge.addAgentRule(text) : window.bridge.updateAgentRule(editing.id, text)); setEditing(null); answered(); }}
        />
      )}
    </div>
  );
}

/** Today's picks, Read what people ask, Decide for me and Quiet finishes: the Assistant's own switches, read and saved here. */
function AssistantSwitches() {
  const { value, change, ...unread } = useLoadedSettings(() => window.bridge.getAssistantPermissions(), next => window.bridge.saveAssistantPermissions(next));
  const decisions = useLoaded<AssistantDecisionRecordDto[]>(async () => await window.bridge.getAssistantDecisions?.() ?? []);
  const records = decisions.value ?? [];

  if (value === null) return <Unread {...unread} what="the Assistant’s settings" line />;
  return <>
    {BEHAVIORS.map(behavior => <Fragment key={behavior.key}>
      <SettingsRow icon={<behavior.icon size={16} aria-hidden="true" />} title={behavior.title} subtitle={behavior.subtitle}>
        <Toggle on={value[behavior.key]} label={behavior.title} onChange={next => change({ [behavior.key]: next })} />
      </SettingsRow>
      {behavior.key === 'decideForMe' && value.decideForMe && decisions.value === null && decisions.error !== null && <Unread {...decisions} what="how far it goes for each kind" line />}
      {behavior.key === 'decideForMe' && value.decideForMe && records.length > 0 && <div className="setw-decide-kinds">
        {records.map(record => {
          const name = DECISION_KINDS[record.kind] ?? record.kind;
          const counts = decisionCounts(record);
          return <SettingsRow key={record.kind} title={name} badge={record.ready ? <Badge>Ready to move up</Badge> : undefined}
            subtitle={counts.length === 0 ? undefined : <span className="setw-decide-counts">
              {counts.map(count => <span key={count.title} title={count.title}>
                {count.mark === 'acted' ? <Check size={12} aria-hidden="true" /> : count.mark === 'wrong' ? <X size={12} aria-hidden="true" /> : null}{count.text}</span>)}
            </span>}>
            <Segmented label={`${name}: how far the Assistant goes`} value={record.level} options={decisionLevels(record.cap)}
              onChange={level => decisions.keep(async held => await window.bridge.moveAssistantDecision?.(record.kind, level) ?? held ?? [])} />
          </SettingsRow>;
        })}
      </div>}
    </Fragment>)}
  </>;
}

/** What a rule says, in words: when and where, what it then does, and what of the user's counts as doing it by hand. */
function RuleSays({ rule, mode = 'OBSERVE' }: Pick<AgentRuleDto, 'rule'> & Partial<Pick<AgentRuleDto, 'mode'>>) {
  const where = filters(rule);
  return <dl className="setw-rule-facts">
    <dt>When</dt><dd>{RULE_EVENTS[rule.event]}{where === '' ? '' : ` · ${where}`}</dd>
    <dt>Does</dt><dd>{ruleJob({ rule, mode }).does}</dd>
    {rule.action === 'ANSWER' && <><dt>Starts</dt><dd>5 minutes after the last comment on the code by someone who can push, at most 3 times a day</dd></>}
    <dt>Counts</dt><dd>{rule.event === 'REVIEW_FIX_REQUESTED' ? 'Each approval counts once. Skipping a request restarts the count.'
      : `When ${RULE_AGREEMENTS[rule.agreement]} within ${rule.withinDays} days`}</dd>
  </dl>;
}

/** The pull request a run was about; null for an issue, a ticket or a task. */
function pullOf({ subject }: AgentRuleRunDto, event: AgentRuleDefinitionDto['event']): { repo: string; number: number } | null {
  const [, repo, number] = /^([^/\s]+\/[^#\s]+)\s?#(\d+)$/.exec(subject) ?? [];
  return repo === undefined || event === 'ISSUE_ASSIGNED' || event === 'TASK_READY' || event === 'PERMISSION_REQUESTED' ? null : { repo, number: Number(number) };
}

/** One rule: what it says and its record. Only one the user wrote opens as text to change; the words of the others are Shifting's. */
function RuleDialog({ rule, onTurn, onSave, onCancel }: {
  rule: AgentRuleDto | null;
  /** Turns it on, or back to only watching. */
  onTurn?: (on: boolean) => unknown;
  onSave: (text: string) => Promise<void>;
  onCancel: () => void;
}) {
  const fixed = rule !== null && (rule.builtIn || rule.found);
  const [text, setText] = useState(rule?.text ?? '');
  const [checked, setChecked] = useState<AgentRuleDefinitionDto | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  // A reply to an older text would describe what is no longer in the box, so only the latest text's reply is shown.
  const latest = useRef(text);
  const { busy, error, run } = useAsyncAction();
  const { value: runs, error: unread, read } = useLoaded<AgentRuleRunDto[]>(async () => rule === null ? [] : window.bridge.getAgentRuleRuns(rule.id));
  const ready = !busy && text.trim() !== '';
  const check = () => {
    setProblem(null);
    const asked = text;
    return window.bridge.checkAgentRule(asked).then(
      definition => { if (latest.current === asked) setChecked(definition); },
      (cause: unknown) => { if (latest.current === asked) { setChecked(null); setProblem(errorMessage(cause)); } },
    );
  };

  return (
    <Dialog
      title={fixed ? ruleLabel(rule) : rule === null ? 'Paste a rule' : 'Edit rule'}
      confirmLabel={fixed ? 'Close' : 'Save rule'}
      cancelLabel={fixed ? null : undefined}
      destructive={fixed && rule.able && onTurn !== undefined ? <SaveState>{({ mark, failure }) => <>
        <label className="setw-rule-turn"><Toggle on={rule.mode !== 'OBSERVE'} label={`${ruleLabel(rule)}, on`} onChange={onTurn} />{rule.mode === 'OBSERVE' ? 'Only watching' : 'On'}{mark}</label>
        {failure}
      </>}</SaveState> : undefined}
      pending={busy}
      error={error}
      confirmDisabled={!fixed && !ready}
      onConfirm={() => { if (fixed) onCancel(); else void run(() => onSave(text)); }}
      onCancel={onCancel}
    >
      {fixed ? <div className="setw-rule-check" aria-label="What the rule says">
        <RuleSays rule={rule.rule} mode={rule.mode} />
        {rule.rule.body.trim() !== '' && <div className="setw-rule-instructions">{rule.rule.body}</div>}
      </div> : <>
        <textarea
          className="setw-rule-text"
          rows={12}
          value={text}
          disabled={busy}
          aria-label="Rule text"
          maxLength={20000}
          placeholder={EXAMPLE}
          onChange={event => { latest.current = event.target.value; setText(event.target.value); setChecked(null); setProblem(null); }}
        />
        <div className="setw-rule-actions">
          <WaitButton variant="outline" className="setw-btn" disabled={!ready} onClick={check}>Check rule</WaitButton>
        </div>
        {problem !== null && <div className="setw-error" role="alert">{problem}</div>}
        {checked !== null && <div className="setw-rule-check" role="status" aria-label="What the rule says">
          <div className="setw-rule-name">{checked.name}</div>
          <RuleSays rule={checked} />
        </div>}
      </>}
      {runs === null && unread !== null && <Failure line className="px-0" title="Couldn’t load its record" why={unread} onRetry={read} />}
      {rule !== null && runs !== null && runs.length > 0 && (
        <div className="setw-rule-record" aria-label="Record">
          <div className="setw-rule-record-title">Since {shortDate(rule.recordSince)}</div>
          {runs.map(run => {
            const verdict = shown(run);
            const pull = pullOf(run, rule.rule.event);
            return (
              <div key={`${run.subject} ${run.occurredAt}`} className="setw-rule-run">
                <span className={`setw-rule-run-verdict is-${verdict.tone}`} role="img" aria-label={verdict.label} title={verdict.label}>
                  <verdict.icon size={12} />
                </span>
                {pull === null ? <span className="setw-rule-run-subject">{refText(run.subject)}</span>
                  : <button type="button" className="setw-rule-run-subject" onClick={() => { onCancel(); zoomReference({ kind: 'pull', ...pull }); }}>{refText(run.subject)}</button>}
                <span className="setw-rule-run-title">{run.title}{run.suggestion && <span className="setw-rule-run-outcome">{[run.because, verdict.label].filter(Boolean).join(' · ')}</span>}</span>
                <span className="setw-rule-run-date" title={exactTime(run.occurredAt)}>{shortDate(run.occurredAt)}</span>
              </div>
            );
          })}
        </div>
      )}
      <div className="setw-dialog-hint">
        {fixed ? 'To have it done another way, write a rule of your own.'
          : rule === null ? 'It only watches until you turn it on.'
            : rule.mode === 'AUTO' ? 'A new name changes nothing else. Any other change turns it off, until you look at it and turn it on again.'
              : 'A changed header starts its count again, and turns it off. A new name or new instructions change nothing else.'}
      </div>
    </Dialog>
  );
}

/** What a rule the user wrote may do by itself, shown before it is turned on. */
function TurnOnRule({ rule: { rule }, onTurnOn, onCancel }: { rule: AgentRuleDto; onTurnOn: () => Promise<void>; onCancel: () => void }) {
  const { busy, error, run } = useAsyncAction();
  return <Dialog title="Turn on this rule" confirmLabel="Turn it on" pending={busy} error={error} onConfirm={() => void run(onTurnOn)} onCancel={onCancel}>
    <div className="setw-rule-check" aria-label="What it may do">
      <div className="setw-rule-name">{rule.name}</div>
      <div>When: {RULE_EVENTS[rule.event]}</div>
      <div>Where: {filters(rule) || 'every repository'}</div>
      <div>Does: {ruleJob({ rule, mode: 'OBSERVE' }).does}</div>
      {rule.body.trim() !== '' && <div className="setw-rule-instructions">
        <div className="setw-rule-name">{rule.action === 'REVIEW' ? 'Review instructions' : rule.action === 'CHECK' ? 'Fix instructions' : 'Notes (not enforced)'}</div>
        {rule.body}
      </div>}
      {rule.action !== 'REVIEW' && <div>Only the event and the places shown here decide when it acts. Conditions written in notes are not enforced.</div>}
      {rule.action === 'MERGE' && <div>It checks again that the pull request is yours, approved and passing before it merges.</div>}
      {rule.event === 'PERMISSION_REQUESTED' && <div>It allows only the listed operation and exact hosts for each matching request.</div>}
      {rule.action === 'CHECK' && <div>The task still asks before it pushes, unless Decide for me allows pushes.</div>}
      {rule.action === 'RERUN' && <div>It leaves a failure your change caused to you.</div>}
      {(rule.action === 'MERGE' || rule.action === 'RERUN') && !rule.ownedLines && <div>Works where you have write access, also in repositories you do not watch.</div>}
    </div>
    <div className="setw-dialog-hint">It then does this without asking you each time, and the Assistant’s list on Home says what it did. You can turn it off at any time.</div>
  </Dialog>;
}

/** One rule a brief judges by, and the list it is kept in. */
type Standard = { text: string; workspaceId: string; everywhere: boolean; scope: string };

/** The rules a brief judges pull requests by: those for every repository first, then each watched repository's own. */
function Standards({ workspaces: { value: workspaces, ...unlisted }, lists: { value: lists, keep, ...unread } }: { workspaces: Known<RuleWorkspace[]>; lists: Loaded<Record<string, BriefRulesDto>> }) {
  const [editing, setEditing] = useState<Standard | null>(null);

  if (workspaces?.length === 0) return <div className="setw-row-empty">Watch a repository to judge its pull requests</div>;
  // Every workspace reads the same list for every repository, and the same built-in rules.
  const first = workspaces?.[0].id ?? '', shared = lists?.[first];
  if (workspaces === null || lists === null || shared === undefined) return <Unread {...workspaces === null ? unlisted : unread} what="your pull request rules" line />;
  // The request names only this rule, so the lists and the other switches stay as saved now.
  const flip = (rule: BuiltInRuleDto, on: boolean) => keep(async held => {
    const saved = await window.bridge.getBriefRules(first);
    return { ...held, [first]: await window.bridge.saveBriefRules(first, { ...saved, builtIn: [{ ...rule, on }] }) };
  });
  const standards: Standard[] = [
    ...ruleLines(shared.everywhere).map(text => ({ text, workspaceId: first, everywhere: true, scope: 'Every repository' })),
    ...workspaces.flatMap(each => ruleLines(lists[each.id]?.repository ?? '').map(text => ({ text, workspaceId: each.id, everywhere: false, scope: `${each.repo} only` }))),
  ];
  return <>
    {shared.builtIn.map(rule => <SettingsRow key={rule.id} title={rule.text} badge={<Badge>Built in</Badge>} subtitle="Every repository">
      <Toggle on={rule.on} label={`Enable ${rule.text}`} onChange={on => flip(rule, on)} />
    </SettingsRow>)}
    {standards.map(standard => <SettingsRow key={`${standard.everywhere ? '' : standard.workspaceId}:${standard.text}`} title={standard.text} subtitle={standard.scope}>
      <Button variant="ghost" type="button" className="setw-btn is-quiet" aria-label={`Edit ${standard.text}`} onClick={() => setEditing(standard)}>
        <Pencil size={12} /><span>Edit</span>
      </Button>
    </SettingsRow>)}
    {editing !== null && <StandardDialog standard={editing} onClose={() => setEditing(null)}
      onChanged={() => { setEditing(null); void unread.read(); }} />}
  </>;
}

function StandardDialog({ standard, onChanged, onClose }: { standard: Standard; onChanged: () => void; onClose: () => void }) {
  const [text, setText] = useState(standard.text);
  const { busy, error, run } = useAsyncAction();
  const change = (lines: (saved: string[]) => string[]) => run(async () => { await changeStandards(standard.workspaceId, standard.everywhere, lines); onChanged(); });
  const save = () => { void change(lines => ruleLines(lines.map(line => line === standard.text ? text.trim() : line).join('\n'))); };
  return <Dialog title="Edit rule" confirmLabel="Save rule" pending={busy} error={error} confirmDisabled={text.trim() === ''} onConfirm={save} onCancel={onClose}
    destructive={<WaitButton variant="destructive" className="setw-btn is-danger" busy={busy} onClick={() => change(lines => lines.filter(line => line !== standard.text))}>Remove rule</WaitButton>}>
    <div className="setw-field-label">Rule</div>
    <input aria-label="Rule" value={text} disabled={busy} maxLength={1000} onChange={event => setText(event.target.value)} />
    <div className="setw-dialog-hint">Applies to {standard.everywhere ? 'every repository' : standard.scope}. Counts from the next brief you write.</div>
  </Dialog>;
}

function InstructionDialog({ skill, onSave, onCancel, onRemove }: {
  skill: AgentSkillDto;
  onSave: (input: AgentSkillInput) => Promise<void>;
  onCancel: () => void;
  onRemove: () => Promise<void>;
}) {
  const [text, setText] = useState(skill.instructions);
  const [scope, setScope] = useState<AgentSkillScope>(skill.scope);
  const { busy, error, run } = useAsyncAction();
  // A name the user gave keeps; one taken from the instruction follows it.
  const name = skill.name === instructionName(skill.instructions) ? instructionName(text) : skill.name;
  // A built-in instruction's words are Shifting's, so its box shows them and saves nothing.
  if (skill.builtIn) return <Dialog title="Built-in rule" confirmLabel="Close" cancelLabel={null} onConfirm={onCancel} onCancel={onCancel}>
    <div className="setw-field-label">{skill.name}</div>
    <textarea aria-label="Instruction" rows={5} value={skill.instructions} readOnly />
    <div className="setw-dialog-hint">{FOLLOWERS[skill.scope].hint} while it’s on. To change its words, switch it off and add your own.</div>
  </Dialog>;
  return <Dialog title="Edit rule" confirmLabel="Save rule" pending={busy} error={error} confirmDisabled={text.trim() === ''} onCancel={onCancel}
    onConfirm={() => void run(() => onSave({ name, instructions: text.trim(), enabled: skill.enabled, scope }))}
    destructive={<WaitButton variant="destructive" className="setw-btn is-danger" busy={busy} onClick={() => run(onRemove)}>Remove rule</WaitButton>}>
    <div className="setw-field-label">Instruction</div>
    <textarea aria-label="Instruction" rows={5} maxLength={20000} value={text} disabled={busy} onChange={event => setText(event.target.value)} />
    <div className="setw-field-label">Who follows it</div>
    <Segmented<AgentSkillScope> label="Who follows it" value={scope} onChange={setScope}
      options={(['GLOBAL', 'DEVELOPMENT', 'REVIEW'] as const).map(value => ({ value, label: FOLLOWERS[value].label, disabled: busy }))} />
    <div className="setw-dialog-hint">{FOLLOWERS[scope].hint}, from the next turn.</div>
  </Dialog>;
}
