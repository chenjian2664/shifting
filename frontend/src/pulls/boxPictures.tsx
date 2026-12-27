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
import { type ClipboardEvent, type ReactNode, type RefObject, useEffect, useState } from 'react';
import { ExternalLink } from 'lucide-react';
import { Button } from '@shifting/ui/slate';
import { pasteImage } from '../agents/clipboard';
import { ContextChip } from '../ContextChip';
import { likelyWritable } from './keptDetails';
import { useProviderName } from './PullRequestWorkspace';
import { insertPictures, keepPictures, picturesIn, showPictures, withoutPicture } from './wordsPictures';

/** Where the pictures of a comment box go. */
export type BoxPictures = {
  /** The page on the host, where somebody who may not write can still add one. */
  page: string | null;
  /** What they wait for, such as "you comment". */
  until: string;
};

const NO_WRITING = 'GitHub lets apps add pictures only where you can write.';

/** Pictures in a comment box: pasted or picked, they stand in the words, and a chip under them says what waits on this Mac. */
export function useBoxPictures(place: BoxPictures | undefined, { value, onChange, edit, textareaRef, repository, busy }: {
  value: string;
  onChange: (value: string) => void;
  /** Changes the words at the caret. */
  edit: (change: (value: string, start: number, end: number) => { value: string; start: number; end: number }) => void;
  textareaRef: RefObject<HTMLTextAreaElement | null>;
  repository?: string;
  busy: boolean;
}): { onPaste?: (event: ClipboardEvent) => void; add?: (pictures: File[]) => void; closed: string | null; row: ReactNode; notice: ReactNode } {
  const provider = useProviderName();
  /** It is about the words as they stood, and goes with the next letter. */
  const [problem, setProblem] = useState<{ value: string; why: string } | null>(null);
  const takes = place !== undefined;
  useEffect(() => { if (takes) showPictures(value); }, [takes, value]);
  if (place === undefined) return { closed: null, row: null, notice: null };
  // A request that is not read yet says nothing of this; the host then does when the words go out.
  const closed = provider === 'GitHub' && repository !== undefined && !likelyWritable(repository) ? NO_WRITING : null;
  const add = (files: File[]) => {
    const { names, refused } = closed === null ? keepPictures(files) : { names: [], refused: closed };
    let now = value;
    if (names.length > 0) edit((text, start, end) => {
      const next = insertPictures(text, start, end, names);
      now = next.value;
      return next;
    });
    setProblem(refused === null ? null : { value: now, why: refused });
  };
  const shown = picturesIn(value), why = problem?.value === value ? problem.why : null;
  return {
    closed,
    onPaste: event => { if (!busy && textareaRef.current?.contains(event.target as Node)) pasteImage(event, true, add); },
    add,
    row: shown.length > 0 && <div className="comment-box__pictures">
      {shown.map(({ shown: name, picture }) => <ContextChip key={name} name={picture.name} detail={picture.size} title={`${picture.name} · ${picture.size}`}
        icon={<img className="page-chips__thumb" src={picture.url} alt="" />} removeLabel={`Leave out ${picture.name}`}
        onRemove={busy ? undefined : () => { onChange(withoutPicture(value, name)); textareaRef.current?.focus(); }} />)}
      {shown.some(each => each.picture.at === null) && <span>On this Mac until {place.until}</span>}
    </div>,
    notice: why !== null && <p className={`comment-box__picture-note${why === closed ? '' : ' is-error'}`} role={why === closed ? 'status' : 'alert'}>{why}
      {why === closed && place.page !== null && <Button variant="ghost" type="button" onClick={() => void window.bridge.openInAppBrowser(place.page ?? '', undefined, true)}><ExternalLink aria-hidden="true" />Open on GitHub</Button>}</p>,
  };
}
