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
import { Children, useState, type ReactNode } from 'react';
import { Ellipsis, TriangleAlert } from 'lucide-react';
import { plural } from '@shifting/ui/displayText';
import { Button, LineageIcon, LineageRow, RowLink } from '@shifting/ui/slate';
import { useHostingPresentation } from '../pulls/PullRequestWorkspace';
import { settingsRoute } from '../settings/routes';
import type { TurnStartDto, WorkRefDto } from '../types';
import { refPlace, workRefNode, type RefPage } from '../workRef';
import '../css/started-with.css';

const SIGN_INS = { jira: 'Jira', google: 'Google', github: 'GitHub', gitlab: 'GitLab' };

/** The settings page where the sign-in that ended opens again. */
function signInOf({ kind, facts }: WorkRefDto, { server }: RefPage): keyof typeof SIGN_INS | undefined {
  if (!facts.includes('sign-in ended')) return undefined;
  if (kind === 'jira') return 'jira';
  if (kind === 'mail') return 'google';
  return kind === 'issue' || kind === 'pull' || kind === 'link' ? server?.provider === 'GITLAB' ? 'gitlab' : 'github' : undefined;
}

/** What Shifting gave the agent with a message, in one line under it that opens to the whole list. */
export default function StartedWith({ start, repository, arrives = false }: {
  start: TurnStartDto;
  repository?: string | null;
  /** It is known only now, in front of the user, so what stands under it goes down over a moment. */
  arrives?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const { workspaceId, server } = useHostingPresentation();
  const page = { repo: repository, workspaceId, server };
  const { from, links, more, earlier, unread, again } = start;
  const got = [...from, ...links, ...earlier];
  if (unread.length === 0 && (again || got.length + more === 0)) return null;
  const others = plural(more, links.length === 0 ? 'link' : 'more link');
  const names = unread.map(item => workRefNode(item, page).label);
  const rows = (items: WorkRefDto[]) => items.map((item, index) => <Row key={index} item={item} page={page} />);
  return (
    <LineageRow className={`started-with${arrives ? ' is-new' : ''}`} aria-label="What the agent got with this message" label="Context" oneLine chips={got.map(item => workRefNode(item, page))}
      more={more === 0 ? undefined : { count: more, title: others }}
      warning={unread.length === 0 ? undefined : { text: `${unread.length === 1 ? names[0] : unread.length} not read`,
        title: unread.map((item, index) => `${names[index]} was not read: ${item.facts}`).join('\n') }}
      fold={{ title: open ? 'Hide what the agent got' : 'Show what the agent got' }} open={open} onOpenChange={setOpen}>
      <div className="started-with__list">
        <Group title="Started from" count={from.length}>{rows(from)}</Group>
        <Group title="Links to" count={links.length}>
          {rows(links)}
          {more > 0 && <li className="started-with__row"><Ellipsis className="started-with__icon" aria-hidden="true" /><span className="started-with__title">{others}</span></li>}
        </Group>
        <Group title="Earlier work" count={earlier.length}>{rows(earlier)}</Group>
        <Group title="Not read" count={unread.length}>{unread.map((item, index) => {
          const signIn = signInOf(item, page);
          // One sign-in reads them all, so only the first of them offers it.
          const offers = signIn !== undefined && unread.findIndex(other => signInOf(other, page) === signIn) === index;
          return <Row key={index} item={item} page={page} unread>
            {offers && <Button variant="outline" size="xs" type="button" onClick={() => { window.location.hash = settingsRoute(signIn); }}>Sign in to {SIGN_INS[signIn]}</Button>}
          </Row>;
        })}</Group>
      </div>
    </LineageRow>
  );
}

function Group({ title, count, children }: { title: string; count: number; children: ReactNode }) {
  if (Children.toArray(children).length === 0) return null;
  return <section><h4>{title}{count > 0 && <span>{count}</span>}</h4><ul>{children}</ul></section>;
}

/** One thing by its short name, then what it is called and its facts; of one that was not read, why. A press on its name or title opens it. */
function Row({ item, page, unread = false, children }: { item: WorkRefDto; page: RefPage; unread?: boolean; children?: ReactNode }) {
  const node = workRefNode(item, page);
  const title = unread ? item.facts : item.title === node.label ? refPlace(item) : item.title;
  return <li className="started-with__row">
    {unread ? <TriangleAlert className="started-with__icon is-warning" aria-hidden="true" /> : <LineageIcon node={node} />}
    <RowLink href={node.href} onSelect={node.onOpen} className={`started-with__name${unread ? ' is-unread' : ''}`} title={[node.label, title].filter(Boolean).join(' · ')}>
      <span>{node.label}</span>{title !== '' && <span className="started-with__title">{title}</span>}
    </RowLink>
    {!unread && item.facts !== '' && <span className="started-with__facts" title={item.facts}>{item.facts}</span>}
    {children}
  </li>;
}
