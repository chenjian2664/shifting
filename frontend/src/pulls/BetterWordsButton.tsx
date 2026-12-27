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
import { Spinner, useWaiting } from '@shifting/ui/slate';
import { type RefObject, useEffect, useRef, useState } from 'react';
import { Sparkle, Undo2 } from 'lucide-react';
import { withoutPastes } from '../agents/pasted';
import { writesElsewhere } from './MarkdownEditor';

type BetterWordsButtonProps = {
  text: string;
  textareaRef: RefObject<HTMLTextAreaElement | null>;
  repository?: string;
  workspaceId?: string;
  disabled?: boolean;
  onError?: (failure: unknown | null) => void;
  /** Has the other words put in, or the ones from before `back`, where the box knows whose its words are. */
  replace?: (put: () => boolean, back: boolean) => boolean;
};

export function replaceTextareaText(textarea: HTMLTextAreaElement, text: string) {
  const normalized = normalizeTextareaText(text);
  if (textarea.value === normalized) return true;
  textarea.focus();
  textarea.setSelectionRange(0, textarea.value.length);
  try {
    textarea.ownerDocument.execCommand('insertText', false, normalized);
  }
  catch {
    return false;
  }
  return textarea.value === normalized;
}

export function normalizeTextareaText(text: string) {
  return text.replace(/\r\n?/g, '\n');
}

export function isCurrentBetterWordsResponse(
  request: number,
  activeRequest: number,
  requestedText: string,
  currentText: string,
) {
  return request === activeRequest && requestedText === currentText;
}

export default function BetterWordsButton({
  text,
  textareaRef,
  repository,
  workspaceId,
  disabled = false,
  onError,
  replace = put => put(),
}: BetterWordsButtonProps) {
  const [improving, setImproving] = useState(false);
  const [original, setOriginal] = useState<string | null>(null);
  const [replacement, setReplacement] = useState<string | null>(null);
  const activeRequest = useRef(0);
  const currentText = useRef(text);
  const currentRepository = useRef(repository);
  const currentWorkspaceId = useRef(workspaceId);
  const currentlyDisabled = useRef(disabled);
  const replacementSeen = useRef(false);
  currentText.current = text;
  currentRepository.current = repository;
  currentWorkspaceId.current = workspaceId;
  currentlyDisabled.current = disabled;

  useEffect(() => () => {
    // Behind another view the words cannot be put in, so their button is ready again when the view comes back.
    activeRequest.current += 1;
    setImproving(false);
  }, []);

  useEffect(() => {
    if (!disabled || !improving) return;
    activeRequest.current += 1;
    setImproving(false);
  }, [disabled, improving]);

  useEffect(() => {
    if (original === null || replacement === null) return;
    if (text === replacement) {
      replacementSeen.current = true;
    }
    else if (replacementSeen.current && text === original) {
      replacementSeen.current = false;
      setOriginal(null);
      setReplacement(null);
    }
  }, [original, replacement, text]);

  const improve = async () => {
    const requestedText = text;
    const requestedTextarea = textareaRef.current;
    if (!requestedText.trim() || requestedTextarea === null) return;
    const request = ++activeRequest.current;
    setImproving(true);
    onError?.(null);
    // In a box for an agent a paste stands in quotation marks, and is not the user's to reword.
    const asked = requestedTextarea.matches('[data-to-agent]') ? withoutPastes(requestedText) : null;
    try {
      const improved = await window.bridge.betterWords(asked?.words ?? requestedText, repository, workspaceId);
      if (!isCurrentBetterWordsResponse(
        request, activeRequest.current, requestedText, currentText.current)
        || repository !== currentRepository.current
        || workspaceId !== currentWorkspaceId.current || currentlyDisabled.current) return;
      if (!improved.trim()) throw new Error('The agent returned no improved text.');
      const restored = asked === null ? improved : asked.restore(improved);
      if (restored === null) throw new Error('The better words left out something that you pasted. Try again.');
      const replacementText = normalizeTextareaText(restored);
      if (replacementText === normalizeTextareaText(requestedText)) return;
      const textarea = textareaRef.current;
      if (textarea !== requestedTextarea || textarea.value !== normalizeTextareaText(requestedText)) return;
      const put = () => {
        if (!writesElsewhere(textarea)) return replaceTextareaText(textarea, replacementText);
        // Typed in, so that they can be undone, they would take the caret and the page away from there. Discard still brings the old ones back.
        textarea.setRangeText(replacementText, 0, textarea.value.length, 'end');
        textarea.dispatchEvent(new Event('input', { bubbles: true }));
        return true;
      };
      if (!replace(put, false)) throw new Error('Could not replace the comment text.');
      replacementSeen.current = false;
      setOriginal(requestedText);
      setReplacement(replacementText);
    }
    catch (failure) {
      const textarea = textareaRef.current;
      if (isCurrentBetterWordsResponse(
        request, activeRequest.current, requestedText, currentText.current)
        && repository === currentRepository.current && workspaceId === currentWorkspaceId.current
        && !currentlyDisabled.current
        && textarea === requestedTextarea && textarea.value === normalizeTextareaText(requestedText)) {
        onError?.(failure);
      }
    }
    finally {
      if (request === activeRequest.current) setImproving(false);
    }
  };

  const discard = () => {
    if (original === null) return;
    onError?.(null);
    const textarea = textareaRef.current;
    if (textarea === null || !replace(() => replaceTextareaText(textarea, original), true)) {
      onError?.(new Error('Could not restore the original comment.'));
      return;
    }
    activeRequest.current += 1;
    replacementSeen.current = false;
    setOriginal(null);
    setReplacement(null);
  };

  const waits = useWaiting(improving);
  const label = original === null ? 'Better words' : 'Discard';
  return (
    <button className={`agt-compose__chip pr-better-words${original === null ? '' : ' is-discard'}`} type="button"
      disabled={disabled || (original === null && !text.trim())}
      aria-busy={improving} aria-disabled={improving || undefined} aria-label={label} title={label}
      onClick={() => { if (improving) return; if (original === null) void improve(); else discard(); }}>
      {waits ? <Spinner size={14} /> : original === null ? <Sparkle size={16} aria-hidden="true" /> : <Undo2 size={16} aria-hidden="true" />}<span className="agt-compose__word">{label}</span>
    </button>
  );
}
