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

import { useId, useState, type RefObject, type TextareaHTMLAttributes } from 'react';
import type { JiraUser } from '../contracts';
import { jiraMentionMatches, jiraMentionQuery } from './presentation';
import { JiraAvatar } from './parts';

const submitOnCommandEnter = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
  if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) { event.preventDefault(); event.currentTarget.form?.requestSubmit(); }
};

/** A comment box that suggests people after `@` and inserts the picked one as `@Name`. */
export function JiraMentionTextarea({ people, value, onValue, textareaRef, ...props }: { people: JiraUser[]; value: string; onValue: (value: string) => void; textareaRef: RefObject<HTMLTextAreaElement | null> } & Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'value' | 'onChange' | 'onKeyDown'>) {
  const [mention, setMention] = useState<{ start: number; query: string } | null>(null);
  const [selected, setSelected] = useState(0);
  const listId = useId();
  const matches = mention ? jiraMentionMatches(people, mention.query) : [];
  const active = Math.min(selected, matches.length - 1);
  const choose = (person: JiraUser) => {
    if (!mention) return;
    const inserted = `@${person.displayName} `;
    const caret = mention.start + inserted.length;
    onValue(value.slice(0, mention.start) + inserted + value.slice(mention.start + 1 + mention.query.length));
    setMention(null);
    requestAnimationFrame(() => { textareaRef.current?.focus(); textareaRef.current?.setSelectionRange(caret, caret); });
  };
  return <>
    <textarea ref={textareaRef} rows={1} className="agt-compose__input" {...props} value={value} aria-autocomplete="list" aria-expanded={matches.length > 0} aria-controls={matches.length > 0 ? listId : undefined}
      aria-activedescendant={matches.length > 0 ? `${listId}-${active}` : undefined}
      onChange={event => { onValue(event.target.value); setMention(jiraMentionQuery(event.target.value, event.target.selectionStart)); setSelected(0); }}
      onBlur={() => setMention(null)}
      onKeyDown={event => {
        if (matches.length > 0 && !event.nativeEvent.isComposing) {
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); setSelected((active + (event.key === 'ArrowDown' ? 1 : -1) + matches.length) % matches.length); return; }
          if ((event.key === 'Enter' && !event.metaKey && !event.ctrlKey) || event.key === 'Tab') { event.preventDefault(); choose(matches[active]); return; }
          // Escape closes the list; the next one cancels the form.
          if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); setMention(null); return; }
        }
        submitOnCommandEnter(event);
      }} />
    {matches.length > 0 && <div className="jira-mentions" id={listId} role="listbox" aria-label="Mention someone">
      {matches.map((person, index) => <div key={person.accountId} id={`${listId}-${index}`} role="option" aria-selected={index === active} className="jira-people__option"
        onMouseDown={event => { event.preventDefault(); choose(person); }} onMouseEnter={() => setSelected(index)}>
        <JiraAvatar person={person} /><span className="jira-people__name">{person.displayName}</span>
      </div>)}
    </div>}
  </>;
}
