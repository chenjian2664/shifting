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
import type { KeyboardEvent, ReactNode, RefObject } from 'react';
import AddWork from './AddWork';
import { usePickedDraft } from './usePickedDraft';
import { useTaskSuggestions } from './useTaskSuggestions';

/** Nobody to name with @, and no task creation commands. */
const NOBODY: [] = [];

type WorkSearch = {
  box: Omit<ReturnType<typeof useTaskSuggestions>['inputProps'], 'value' | 'onKeyDown'> & {
    value: string; inlineHighlights: ReturnType<typeof usePickedDraft>['highlights']; onKeyDown: (event: KeyboardEvent<HTMLTextAreaElement>) => void;
  };
  list: ReactNode;
  add: ReactNode;
  /** Whether a list stands open, whose keys come first. */
  open: boolean;
  change: (shown: string) => void;
};

/**
 * The search for issues, Jira tickets, work items and pull requests in a box whose words go to an agent. `box` goes into the Composer before anything that
 * replaces a part of it, `list` into its header, and `add` is its +. The draft keeps each pick as a link that the backend reads, and `change` takes what the
 * field would show.
 */
export function useWorkSearch({ draft, onDraftChange, inputRef, workspaceId, disabled = false, onAttach, learn }: {
  draft: string;
  onDraftChange: (draft: string) => void;
  inputRef: RefObject<HTMLTextAreaElement | null>;
  /** The repository whose work is listed; without one, everything stored. */
  workspaceId?: string;
  disabled?: boolean;
  learn?: boolean;
  onAttach?: () => void;
}): WorkSearch {
  const picks = usePickedDraft(draft, onDraftChange, inputRef);
  const { inputProps, list } = useTaskSuggestions({ draft: picks.text, onDraftChange: picks.change, onPick: picks.pick, inputRef, workspaceId, disabled, backport: false, artifacts: false, agents: NOBODY, learn });
  return {
    box: {
      ...inputProps, value: picks.text, inlineHighlights: picks.highlights,
      onKeyDown: (event: KeyboardEvent<HTMLTextAreaElement>) => { if (!picks.keyDown(event)) inputProps.onKeyDown?.(event); },
    },
    list, open: Boolean(list), change: picks.change,
    add: <AddWork draft={picks.text} inputRef={inputRef} onDraftChange={picks.change} onAttach={onAttach} disabled={disabled} />,
  };
}
