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
import { StopButton } from '@shifting/ui/Composer';
import { Button, Spinner, Textarea } from '@shifting/ui/slate';
import { Pencil, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import ComposerModelControls from '../agents/ComposerModelControls';
import { renderMarkdown } from '../agents/markdown';
import { TO_AGENT } from '../agents/pasted';
import PickedText from '../agents/PickedText';
import { itemStartProviders, launchReady, useLaunchChoice } from '../agents/StartDevelopmentDialog';
import { PICKS } from '../agents/useTaskSuggestions';
import { useWorkSearch } from '../agents/useWorkSearch';
import Composer from '../Composer';
import { laneModels } from '../settings/model';
import { useNow } from '../useNow';
import { useComposerLesson } from './guide/useComposerLesson';
import { ask, changeTalk, letGo, MOST_WORDS, pickName, restTalk, say, stop, talkOf, taskOf, useTalk, whatIsLeft, type Talk } from './nextTaskTalk';
import type { NextTaskDraft, StepAction, StepPull } from './steps';

type NextTask = Extract<StepAction, { kind: 'TASK' }>;

/** An agent's words as in its own conversation, where a comment or a tag of HTML shows. What the user says yes to hides nothing. */
const AgentWords = ({ text }: { text: string }) => <div className="pull-step__md">{renderMarkdown(text)}</div>;

/** "Read #40, 1 open thread and DEMO-7". */
const readWords = (read: string[]): string => `Read ${new Intl.ListFormat('en-GB').format(read)}`;

/**
 * What the next task should do: the user's own words, or what an agent wrote down in a talk with them. Whoever is picked under the box does the task and
 * writes it down. Without the number of a pull request nobody can read it, so there is no talk: in a task its own agent is there to ask.
 */
export default function NextTaskFields({ id, saved, action, busy, workspaceId, pull, onChange }: {
  /** Names the form, whose talk goes on while it is folded away. */
  id: string; /** The step as it is kept, or an empty one. */ saved: NextTask; action: NextTask; busy: boolean; workspaceId: string; pull: StepPull; onChange: (action: NextTask) => void;
}) {
  const [start] = useState(() => talkOf(saved));
  useEffect(() => () => restTalk(id, start), [id, start]);
  const talk = useTalk(id) ?? start;
  const change = (next: Partial<Talk>) => changeTalk(id, start, next);
  const { number } = pull;
  const learn = useComposerLesson({
    subject: number === undefined ? null : { workspaceId, topicId: '' },
    pull: number === undefined ? undefined : { number },
    title: pull.title,
    backLabel: 'Back to next task',
    context: () => [talk.draft?.title, (talk.draft?.text ?? saved.text).slice(0, 2000),
      ...talk.said.slice(-4).map(message => `${message.role}: ${message.text.slice(0, 700)}`)].filter(Boolean).join('\n'),
  });
  const learning = number !== undefined && learn.matches(talk.words);
  const preferred = useRef(action.agent === null || action.model === null ? undefined : { laneId: action.agent, model: action.model, effort: action.effort });
  const choice = useLaunchChoice(workspaceId, preferred.current);
  const providers = choice.providers === null ? null : itemStartProviders(choice.providers, workspaceId);
  const picked = launchReady(providers, choice.laneId, choice.model);
  const { laneId, model, effort } = choice.launch;
  // An answer can have come while the form was away.
  const task = useMemo(() => taskOf(learning ? { ...talk, words: start.words } : talk, action), [talk, action, learning, start.words]);
  useEffect(() => {
    const next = { ...action, ...task, ...picked ? { agent: laneId, model, effort } : {} };
    if (JSON.stringify(next) !== JSON.stringify(action)) onChange(next);
  }, [action, task, picked, laneId, model, effort, onChange]);

  const input = useRef<HTMLTextAreaElement>(null), log = useRef<HTMLDivElement>(null);
  const waiting = talk.answering !== null, talked = talk.said.length > 0 || talk.draft !== null;
  const search = useWorkSearch({ draft: talk.words, onDraftChange: words => change({ words }), inputRef: input, workspaceId, disabled: busy, learn: number !== undefined });
  const now = useNow(waiting);
  const writer = { agent: laneId, model, effort };
  const can = number !== undefined && !busy && !search.open && (learning || (picked && !waiting && talk.words.length <= MOST_WORDS));
  // The button that was pressed goes, and the keyboard goes on in the box. Else the next Escape would reach the page around the form.
  const inBox = (act: () => void) => () => { input.current?.focus(); act(); };
  const send = (left: string) => {
    if (!can) return;
    if (learn.start(talk.words, () => {
      if (input.current?.value === search.box.value) change({ words: talked ? '' : start.words });
    })) return;
    say(id, start, { workspaceId, number }, writer, left);
  };
  const again = () => { if (number !== undefined) void ask(id, { workspaceId, number }, writer); };
  // What was just said, and then its answer, is in sight. A form that opens again stays where it is.
  const count = useRef(talk.said.length);
  useEffect(() => {
    if (talk.said.length > count.current) log.current?.lastElementChild?.scrollIntoView({ block: 'nearest' });
    count.current = talk.said.length;
  }, [talk.said.length]);
  const box = { ...search.box, inputRef: input, disabled: busy, maxLength: 32_000, header: search.list };
  const empty = talk.words.trim() === '';
  const last = talk.said.findLast(said => said.role === 'AGENT');
  return <>
    {learn.reader}
    {talked && <div ref={log} className="pull-step__talk" role="log" aria-label="Talk about the next task">
      {talk.said.map((said, index) => said.role === 'USER' ? <div key={index} className="agt-user"><div className="agt-user__bubble"><PickedText text={said.text} /></div></div>
        : <div key={index} className="pull-step__answer">{said === last && said.read !== undefined && <small>{readWords(said.read)}</small>}<AgentWords text={said.text} /></div>)}
      {talk.answering !== null && <div className="pull-step__working"><span role="status"><Spinner size={14} />Reading and writing</span><span>{Math.max(0, Math.round((now - talk.answering.since) / 1000))}s</span></div>}
      {talk.unanswered !== null && <div className="pull-step__unanswered" role="alert"><span className="pull-details__error">{talk.unanswered}</span>
        <Button variant="outline" size="xs" type="button" disabled={busy || !picked} onClick={inBox(again)}>Ask again</Button></div>}
      {talk.draft !== null && <Written draft={talk.draft} added={talk.added} editing={talk.editing} busy={busy || waiting} onChange={draft => change({ draft })} onEdit={() => change({ editing: true })}
        onDone={inBox(() => change({ editing: false }))} onLetGo={inBox(() => letGo(id, start))} />}
    </div>}
    {!talked ? <Composer {...box} variant="fat" aria-label="What the next task should do" placeholder="What should the next task do? Add a ticket or an issue with +"
        onSubmit={() => send(whatIsLeft(pull))} submitEnabled={can && !empty} submitShortcut={number === undefined ? 'mod-enter' : 'enter'} showSubmit={false}
        trailingActions={number !== undefined && <Button variant="outline" size="xs" type="button" disabled={!can} onClick={inBox(() => send(whatIsLeft(pull)))}
          title={learning ? 'Start lesson (Enter)' : empty ? 'Looks for what is left open here' : 'Has the agent write the task down with you (Enter)'}>{learning ? 'Start lesson' : 'Talk it over'}</Button>}>{search.add}</Composer>
      : number !== undefined && <Composer {...box} variant="thin" aria-label="Ask for a change" placeholder={talk.draft === null ? 'Say what should come next' : 'Ask for a change'} maxLength={MOST_WORDS}
        onSubmit={() => send('')} submitEnabled={can && !empty} showSubmit={learning || !waiting} submitLabel={learning ? 'Start lesson' : 'Send to the agent'}
        submitTitle={learning ? 'Start lesson (Enter)' : 'Send (Enter)'} submitContent={learning ? 'Learn' : undefined} add={search.add}
        who={waiting ? <StopButton variant="thin" label="Stop this answer" onStop={() => stop(id)} /> : undefined} />}
    {providers !== null && <div className="pull-step__agent"><ComposerModelControls models={laneModels(providers, choice.laneId)} model={choice.model} effort={choice.effort} providers={providers} laneId={choice.laneId}
      disabled={busy || waiting} modelLabel="Model and effort" onSelectProvider={choice.onSelectLane} onSelectModel={(next, level) => { choice.onSelectModel(next); choice.onSelectEffort(level ?? ''); }} /></div>}
  </>;
}

/** The task as it is written down, all of it, since the user's yes is for all of it. */
function Written({ draft, added, editing, busy, onChange, onEdit, onDone, onLetGo }: {
  draft: NextTaskDraft; added: string[]; editing: boolean; busy: boolean; onChange: (draft: NextTaskDraft) => void; onEdit: () => void; onDone: () => void; onLetGo: () => void;
}) {
  const works = draft.delivers;
  const also = added.filter(pick => pick !== works).map(pickName);
  const kind = works === null ? undefined : /\]\((\w+):/.exec(works)?.[1];
  return <article className={`pull-step__draft${editing ? ' is-editing' : ''}`} aria-label="The next task">
    {editing ? <>
      <input aria-label="Title" value={draft.title} maxLength={250} disabled={busy} autoFocus onChange={event => onChange({ ...draft, title: event.target.value })} />
      <Textarea {...TO_AGENT} aria-label="What it should do" value={draft.text} maxLength={32_000} disabled={busy} onChange={event => onChange({ ...draft, text: event.target.value })} />
      <Button variant="outline" size="xs" type="button" onClick={onDone}>Done</Button>
    </> : <>
      <h4>{draft.title}</h4>
      <Button className="pull-step__edit" variant="ghost" size="icon-xs" type="button" aria-label="Change the words" title="Change the words" disabled={busy} onClick={onEdit}><Pencil aria-hidden="true" /></Button>
      <AgentWords text={draft.text} />
    </>}
    {works !== null && <div className="pull-step__for">{kind !== undefined && PICKS[kind]?.icon}<span>For</span><b title={pickName(works)}>{pickName(works)}</b>
      <Button variant="ghost" size="icon-xs" type="button" aria-label={`Not for ${pickName(works)}`} title="The task is not for this, it only reads it" disabled={busy} onClick={onLetGo}><X aria-hidden="true" /></Button></div>}
    {also.length > 0 && <div className="pull-step__for" title="The words may retell these, so the task is told of them and can open them"><span>Also about</span><b>{also.join(', ')}</b></div>}
  </article>;
}
