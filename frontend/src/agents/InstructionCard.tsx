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

import CopyLinkButton from '@shifting/ui/CopyLinkButton';
import { Item, ItemActions, ItemContent, ItemTitle, TimelineQuote } from '@shifting/ui/slate';
import { ChevronDown, ChevronRight, CodeXml, CornerDownRight, Sparkle, User, Workflow, type LucideIcon } from 'lucide-react';
import { useId, useState, type ReactNode } from 'react';
import MarkdownBody from '../pulls/MarkdownBody';
import type { Asker, Instruction } from './instruction';

const ASKERS: Record<Asker, { icon: LucideIcon; name: string }> = {
  you: { icon: User, name: 'You' },
  rule: { icon: Workflow, name: 'Your rule' },
  assistant: { icon: Sparkle, name: 'The Assistant' },
  task: { icon: CodeXml, name: 'Another task' },
  shifting: { icon: CornerDownRight, name: 'Shifting’s next step' },
};

/** As many of the things it lists as show at once. */
const LISTED = 4;
/** Lines of each that show before the rest of it folds, as a comment with code in it is long. */
const ITEM_LINES = 4;

/**
 * What Shifting, a rule or the user's click asked the agent, as one row: what it is, and who asked. The row opens to what the agent was
 * given in readable form, where the request comes from, and the exact message, with anything it carries (its private card, attachments).
 */
export function InstructionCard({ icon: Icon, title, from, name, about, items = [], facts = [], links = [], card, note, onOpen, prompt, children }: Omit<Instruction, 'because'> & {
  prompt: string;
  /** Where its message is on the way, such as "Sending…". */
  note?: string;
  /** Hears that the user opened it, to read what may have changed since. */
  onOpen?: () => void;
  children?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [all, setAll] = useState(false);
  const contentId = useId();
  const { icon: From, name: asker } = ASKERS[from];
  const says = card !== undefined || Boolean(children) || items.length > 0 || facts.length > 0 || links.length > 0;
  return <article className={`agt-instruction${open ? ' is-open' : ''}`}>
    <Item asChild size="sm" className="agt-instruction__row w-full flex-nowrap gap-2.5 border-0 px-2.5 py-2"><button type="button" aria-expanded={open} aria-controls={contentId}
      onClick={() => { if (!open) onOpen?.(); setOpen(!open); }}>
      <span className="agt-instruction__icon"><Icon aria-hidden="true" /></span>
      <ItemContent className="min-w-0 gap-0">
        <ItemTitle className="agt-instruction__title block w-full truncate font-normal" title={title}>{title}</ItemTitle>
        <span className="agt-instruction__from"><From aria-hidden="true" /><span>{name ?? asker}{about !== undefined && ` · ${about}`}</span></span>
      </ItemContent>
      <ItemActions className="agt-instruction__end">{note !== undefined && <span>{note}</span>}<ChevronDown aria-hidden="true" /></ItemActions>
    </button></Item>
    <div id={contentId} className="agt-instruction__content" hidden={!open}>
      {(card !== undefined || children) && <div className="agt-instruction__extra">{card}{children}</div>}
      {open && items.length > 0 && <ul className="agt-instruction__items">
        {(all || items.length <= LISTED + 1 ? items : items.slice(0, LISTED)).map((item, index) => <li key={index}>
          {item.at !== undefined && <code>{item.at}</code>}
          {item.text !== undefined && <TimelineQuote lines={ITEM_LINES} boxed={false}><MarkdownBody body={item.text} /></TimelineQuote>}
        </li>)}
        {!all && items.length > LISTED + 1 && <li><button type="button" className="agt-instruction__link" onClick={() => setAll(true)}>{items.length - LISTED} more</button></li>}
      </ul>}
      {(facts.length > 0 || links.length > 0) && <dl className="agt-instruction__facts">
        {facts.map(([label, text]) => <div key={label}><dt>{label}</dt><dd>{text}</dd></div>)}
        {links.length > 0 && <div><dt /><dd className="agt-instruction__links">{links.map(link => <button key={link.label} type="button" className="agt-instruction__link" title={link.title} onClick={link.onActivate}>
          {link.icon !== undefined && <link.icon aria-hidden="true" />}<span>{link.label}</span>
        </button>)}</dd></div>}
      </dl>}
      <ExactMessage prompt={prompt} folded={says} />
    </div>
  </article>;
}

/** The exact message the agent got, folded under what the card says of it; one that says nothing else shows it at once. */
function ExactMessage({ prompt, folded }: { prompt: string; folded: boolean }) {
  const [open, setOpen] = useState(!folded);
  const promptId = useId();
  if (!folded) return <InstructionPrompt prompt={prompt} />;
  return <div className="agt-instruction__exact">
    <div><button type="button" aria-expanded={open} aria-controls={promptId} onClick={() => setOpen(!open)}><ChevronRight aria-hidden="true" />Exact message</button>
      <CopyLinkButton value={prompt} label="message" /></div>
    <div id={promptId} className="agt-instruction__prompt" hidden={!open}><pre>{prompt}</pre></div>
  </div>;
}

/** The exact prompt with its copy button, under an optional line about it; a request's card unfolds the same block. */
export function InstructionPrompt({ meta, prompt }: { meta?: ReactNode; prompt: string }): React.JSX.Element {
  return <>
    {meta !== undefined && <div className="agt-instruction__meta">{meta}</div>}
    <div className="agt-instruction__prompt">
      <CopyLinkButton value={prompt} label="prompt" />
      <pre>{prompt}</pre>
    </div>
  </>;
}
