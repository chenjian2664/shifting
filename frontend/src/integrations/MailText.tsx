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

import { useMemo, useRef } from 'react';
import { ItemIcon } from '../chat/LinkCards';
import { linkParts, type ChatLink } from '../chat/links';
import { usePreview } from '../chat/previews';
import { openGitHubReference } from '../githubReference';

/** The words of a plain email, as they were written, with each address in them as a link. */
export default function MailText({ text, onOpenPage }: { text: string; onOpenPage: (url: string) => void }) {
  const parts = useMemo(() => linkParts(text), [text]);
  return <>{parts.map((part, index) => typeof part === 'string' ? part : part.kind === 'page'
    ? <a key={index} className="gw-link" href={part.href} title={part.where} onClick={event => { event.preventDefault(); onOpenPage(part.href); }}>{part.shown}</a>
    : <ItemLink key={index} link={part} />)}</>;
}

/** A pull request or issue, with how it stands, which opens over the mail. */
function ItemLink({ link }: { link: Exclude<ChatLink, { kind: 'page' }> & { shown: string } }) {
  const place = useRef<HTMLAnchorElement>(null);
  const preview = usePreview(link.reference, place);
  return <a ref={place} className="gw-link gw-item" href={link.href} title={preview?.kind === 'pull' ? preview.detail.title ?? undefined : preview?.issue.title}
    onClick={event => { event.preventDefault(); void openGitHubReference(link.reference, preview); }}>
    {preview != null && <ItemIcon preview={preview} size={14} />}{link.shown}</a>;
}
