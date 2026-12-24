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
import { FileText, Image, MessageSquare } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import BotFace from '../BotFace';
import { ContextChip } from '../ContextChip';
import { PullRequestStateIcon } from '../pulls/PullRequestStateIcon';
import { openPoints, pageDetail, savedPath, type PageBlock } from './pageBlocks';

function chipIcon(page: PageBlock): ReactNode {
  if (page.kind === 'pull') return <PullRequestStateIcon pullRequest={{ state: page.state, draft: false }} size={14} />;
  const open = openPoints(page);
  if (open === 'finding') return <BotFace who="reviewer" size={14} />;
  const Icon = open === 'thread' ? MessageSquare : page.kind === 'picture' ? Image : FileText;
  return <Icon size={14} aria-hidden="true" />;
}

/**
 * What web pages and buttons attached to a message, one chip each, in place of the lines the agent reads. A picture shows its thumbnail; a
 * page's text and its links open below the chips.
 */
export default function PageChips({ pages, thumbnail, onRemove, disabled = false }: {
  pages: PageBlock[];
  /** The picture attached under this name, as a URL. */
  thumbnail?: (name: string) => string | undefined;
  onRemove?: (page: PageBlock) => void;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState<number | null>(null);
  if (pages.length === 0) return null;
  const shown = open === null ? undefined : pages[open];
  return (
    <div className="ctx-chips page-chips">
      {pages.map((page, index) => {
        const picture = page.kind === 'picture' ? thumbnail?.(page.name) : undefined;
        // A note of one line is its own title, so there is nothing more to open.
        const opens = page.links !== undefined || ('text' in page && page.text !== page.title);
        const name = page.kind === 'pull' ? `${page.mark}${page.number}` : page.title;
        return <ContextChip key={`${index}:${page.source.length}`} name={name} wholeName={page.kind === 'pull' || openPoints(page) !== undefined} detail={'text' in page && !opens ? undefined : pageDetail(page)}
          icon={picture !== undefined ? <img className="page-chips__thumb" src={picture} alt="" /> : chipIcon(page)}
          title={page.kind === 'pull' ? `${pageDetail(page)}\n${page.url}` : savedPath(page) === null ? page.url : `${page.url}\nSaved as ${savedPath(page)}; the agent reads the parts it needs.`.trim()}
          open={opens ? open === index : undefined}
          onOpen={opens ? () => setOpen(current => current === index ? null : index) : undefined}
          removeLabel={`Leave out ${name}`}
          onRemove={onRemove === undefined || disabled ? undefined : () => { setOpen(null); onRemove(page); }} />;
      })}
      {shown !== undefined && ('text' in shown || shown.links !== undefined) && <div className="page-chips__text" role="region" aria-label={`${'text' in shown ? 'Text' : 'Links'} of ${shown.title}`}>
        {shown.url !== '' && <span className="page-chips__from">{shown.url}</span>}
        {'text' in shown && <pre>{shown.text}</pre>}
        {shown.links !== undefined && <pre>{shown.links.text}</pre>}
      </div>}
    </div>
  );
}
