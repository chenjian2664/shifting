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
import { useEffect, useId, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { Check, CornerDownRight, SlidersHorizontal, Workflow, X } from 'lucide-react';
import { useMenu } from '@shifting/ui/useMenu';
import { usePopoverDismiss } from '@shifting/ui/usePopoverDismiss';
import BotFace from '../BotFace';
import AddWork from '../agents/AddWork';
import DefaultAutomation from '../agents/DefaultAutomation';
import RoleModel from '../agents/RoleModel';
import { SharePanel, ShareButton, sharedIds } from '../agents/SharedTalk';
import { Chevron } from '../Chevron';
import Composer, { StopButton } from '../Composer';
import { ASSISTANT, REVIEWER, askText, namedFirst, talkAgentOf, useAsk, withoutName, type Answerer, type CardAgent } from '../home/askInCard';
import { askDraft, focusComposer, keepDraft, returnWords, useAskDraft, useShownTarget, type AskTarget } from '../home/askTarget';
import { usePickedDraft } from '../agents/usePickedDraft';
import { useTaskSuggestions } from '../agents/useTaskSuggestions';
import { IconButton } from '../cards/Card';
import { dropFiles, useMessageFiles } from './MessageFiles';
import { useAssistantLesson } from './useAssistantLesson';
import '../css/assistant.css';

/**
 * The input of the card on Home's screen: its words go to the card's own answerer or an agent picked or named first. A new conversation starts in the bar at the top, so with no card on screen there is nothing here.
 */
export default function HomeComposer() {
  const { enabled } = useAsk();
  const target = useShownTarget();
  // Home unmounts when left, so its composer takes the caret on every return to Home.
  const caret = useRef(true);
  if (target === null || !enabled) return null;
  // Each card has a box of its own, so words still being typed or spoken can never end up in another's.
  return <AskBox key={target.id} target={target} caret={caret} />;
}

function AskBox({ target, caret }: {
  target: AskTarget;
  /** Whether the box before this one had the caret, with nothing typed. */
  caret: RefObject<boolean>;
}) {
  const ask = useAsk();
  const { id } = target;
  const draft = useAskDraft(id);
  const [sharing, setSharing] = useState(false);
  const dismissShare = usePopoverDismiss(() => setSharing(false));
  const [dictating, setDictating] = useState(false);
  const input = useRef<HTMLTextAreaElement>(null);
  // A card's buttons on Home stop just above this box, however tall its words make it, and the page scrolls what is written clear of it.
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const box = root.current;
    const column = box?.closest<HTMLElement>('.home-main') ?? box?.parentElement;
    if (box == null || column == null) return;
    const sized = new ResizeObserver(() => column.style.setProperty('--home-composer', `${box.offsetHeight}px`));
    sized.observe(box);
    return () => { sized.disconnect(); column.style.removeProperty('--home-composer'); };
  }, []);
  // With words in the box, the caret stays behind: what is typed next belongs with them, not with another card. Keeping it never moves
  // the page under a card taller than the window.
  useLayoutEffect(() => {
    const box = input.current;
    // A tab can reveal the first card after Home mounts. Keep arrow navigation on that tab.
    if (caret.current && !document.activeElement?.matches('.home-top [role="tab"]')) box?.focus({ preventScroll: true });
    return () => { caret.current = document.activeElement === box && askDraft(id).text === ''; };
  }, [caret, id]);
  const holds = draft.text.trim() !== '' || draft.line !== '' || draft.files.length > 0 || dictating;
  const { write } = ask;
  useEffect(() => {
    if (!holds) return;
    write(id);
    return () => write(null);
  }, [holds, id, write]);

  const { about } = target;
  const picks = usePickedDraft(draft.text, text => keepDraft(id, { text }), input);
  const agents = target.agents;
  const suggestions = useTaskSuggestions({ draft: picks.text, onDraftChange: picks.change, inputRef: input, disabled: target.busy, backport: false, artifacts: false, onPick: picks.pick,
    agents: agents.map(agent => ({ name: agent.mention, detail: agent.detail, face: agent.who.face })), learn: true });
  const learn = useAssistantLesson({
    text: draft.text, workspaceId: target.workspaceId, ref: target.itemRef, title: about, files: draft.files, disabled: target.busy,
    context: () => [about, draft.line, ...target.messages.slice(-4).map(message => `${message.mine ? 'User' : 'Assistant'}: ${message.text.slice(0, 650)}`)].filter(Boolean).join('\n'),
    onAccepted: () => {
      const now = askDraft(id);
      keepDraft(id, { ...now.text === draft.text && { text: '', line: '' }, files: now.files.filter(file => !draft.files.includes(file)) });
      dropFiles(draft.files);
    },
  });

  // An agent named first answers in place of the one picked.
  const named = namedFirst(draft.text);
  const picked = agents.find(agent => agent.mention === (named ?? draft.to)) ?? null;
  const first = target.answerer;
  const who = picked?.who ?? first;
  const people: Person[] = [{ mention: null, who: first, detail: `Ask the ${first.name}` }, ...agents];
  const asked = talkAgentOf(who);
  const offer = target.sharing?.offers.find(each => each.to === asked) ?? null;
  const startsReview = !learn.learning && asked === 'REVIEWER' && target.sharing?.startsReview === true;
  const files = useMessageFiles({ files: draft.files, change: update => keepDraft(id, { files: update(askDraft(id).files) }), inputRef: input });
  // A new review reads the pull request alone.
  const refusesFiles = startsReview && draft.files.length > 0;
  const error = refusesFiles ? 'A new review can’t take files. Leave them out, or ask someone else.' : files.error ?? target.error;
  const send = (text: string) => {
    const words = text.trim();
    if (words === '' || target.busy || refusesFiles) return;
    // The card, the words and who they go to are settled here: nothing that changes meanwhile sends them elsewhere.
    const { line, alone, files: added } = draft;
    const shared = alone ? [] : sharedIds(offer);
    setSharing(false);
    keepDraft(id, { text: '', line: '', alone: false, files: [] });
    ask.enter(id);
    const asks = askText(words, picked?.mention ?? null, line);
    // The line is someone's comment or a check's name, so it stays outside the user's own words.
    void target.onSend(asks, line === '' ? asks : withoutName(words).trim(), shared, added).then(sent => {
      if (sent) dropFiles(added);
      else returnWords(id, words, line, alone, added);
    });
  };
  const stop = draft.text.trim() === '' ? target.onStop : undefined;
  return (
    <div ref={root} className="assistant-home" data-ask={id} data-main-composer=""
      onKeyDown={event => {
        if (event.defaultPrevented || event.key !== 'Escape' || !sharing) return;
        event.preventDefault();
        setSharing(false);
      }}>
      {learn.reader}
      <div className="assistant-home__box">
        <Composer {...suggestions.inputProps} variant="thin" inputRef={input} aria-label={`Ask the ${who === ASSISTANT ? who.name : who.name.toLowerCase()} about ${about}`} placeholder={`Ask about ${about}`}
          value={picks.text} inlineHighlights={picks.highlights} maxLength={16 * 1024} busy={target.busy} onDictating={setDictating}
          onPaste={files.paste} onSubmit={() => send(draft.text)} submitEnabled={draft.text.trim() !== '' && !target.busy && !refusesFiles} showSubmit={stop === undefined}
          header={<>
            {draft.line !== '' && <AskedLine text={draft.line} label="Ask about the whole card" onRemove={() => { keepDraft(id, { line: '' }); focusComposer(); }} />}
            {files.chips}
            {suggestions.list}
            {target.header}
            {learn.notice}
          </>}
          notice={(startsReview || error !== null) && <>
            {startsReview && <p className="home-ask__fresh" role="status">Starts a new review. The talk is not included.</p>}
            {error !== null && <p className="assistant-error" role="alert">{error}</p>}
          </>}
          onKeyDown={event => {
            if (picks.keyDown(event)) return;
            suggestions.inputProps.onKeyDown?.(event);
          }}
          submitLabel={`Send to the ${who.name}`} submitTitle="Send (Enter) · Shift+Enter for a new line"
          {...learn.action}
          trailingActions={stop !== undefined && <StopButton variant="fat" label="Stop this reply" onStop={stop} />}
          add={<AddWork draft={picks.text} inputRef={input} onDraftChange={picks.change} onAttach={startsReview ? undefined : files.attach} disabled={target.busy} />}
          who={learn.learning ? learn.picker : <WhoAnswers people={people} who={who}
            onPick={({ mention }) => { keepDraft(id, { to: mention, text: named === null ? draft.text : withoutName(draft.text) }); focusComposer(); }} />}
          end={!learn.learning && offer !== null && offer.total > 0 && <ShareButton offer={offer} off={draft.alone} open={sharing} onToggle={() => setSharing(now => !now)} />} />
        {sharing && offer !== null && offer.messages.length > 0
          && <SharePanel ref={dismissShare} offer={offer} off={draft.alone} onOff={alone => keepDraft(id, { alone })} onClose={() => setSharing(false)} />}
      </div>
    </div>
  );
}

type Person = { mention: CardAgent['mention'] | null; who: Answerer; detail: string };

/** Who answers, as one button. Its list also holds what the app keeps for every message: the model it runs on, and how far a new task goes on its own. */
function WhoAnswers({ people, who, onPick }: { people: readonly Person[]; who: Answerer; onPick: (person: Person) => void }) {
  const [open, setOpen] = useState(false);
  const menu = useMenu(() => setOpen(false), true);
  const id = useId();
  const type = who === REVIEWER ? 'REVIEW' : 'DEVELOPMENT';
  return (
    <div className="agt-picker">
      <button type="button" className="agt-compose__chip" aria-label={`Who to ask: ${who.name}`} title="Who to ask" aria-haspopup="dialog"
        aria-expanded={open} aria-controls={open ? id : undefined} onClick={() => setOpen(now => !now)}>
        <BotFace who={who.face} size={16} /><span className="agt-compose__word is-last">{who.name}</span><Chevron open size={12} />
      </button>
      {open && <div ref={menu} id={id} className="agt-picker__card home-ask__who slate-menu" data-soft="menu" role="dialog" aria-label="Who to ask">
        {people.map(person => (
          <button key={person.who.name} type="button" className="slate-menu__item" aria-pressed={person.who === who} title={person.detail}
            onClick={() => { setOpen(false); onPick(person); }}>
            <BotFace who={person.who.face} size={16} /><span className="slate-menu__label">{person.who.name}</span>
            {person.mention !== null && <span className="slate-menu__note">@{person.mention}</span>}
            <span className="slate-menu__check">{person.who === who && <Check aria-hidden="true" />}</span>
          </button>
        ))}
        <hr className="slate-menu__line" />
        <div className="home-ask__run"><SlidersHorizontal size={16} aria-hidden="true" /><span>Model</span><RoleModel key={type} type={type} /></div>
        <div className="home-ask__run"><Workflow size={16} aria-hidden="true" /><span>New tasks</span><DefaultAutomation /></div>
      </div>}
    </div>
  );
}

/** The line of the card that the words are about, over the draft. */
function AskedLine({ text, label, onRemove }: { text: string; label: string; onRemove: () => void }) {
  return (
    <div className="home-ask__line">
      <CornerDownRight size={16} aria-hidden="true" /><span title={text}>{text}</span>
      <IconButton label={label} title={label} onClick={onRemove}><X size={14} aria-hidden="true" /></IconButton>
    </div>
  );
}
