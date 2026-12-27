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
import { ArrowRight, ArrowUpRight, Check, GitBranch, GitFork } from 'lucide-react';
import { repoShort } from '../reviews/model';
import { showsLineRepo, type LineRepo } from './model';

type LineProps = {
  repos: LineRepo[];
  /** The remote being browsed, or null for this workspace's own branches. */
  remote: string | null;
  onOpen: (repo: LineRepo) => void;
};

function tip(repo: LineRepo, repos: LineRepo[]): string {
  if (repo.place === 'here') return `${repo.slug} · this workspace`;
  if (repo.place === 'upstream') return `Pick commits from ${repo.slug}`;
  const parent = repos.find(item => item.workspaceId === repo.parentWorkspaceId)?.name ?? 'this workspace';
  return `${repo.name} takes changes from ${parent} · open its Commits`;
}

const ICON = { upstream: GitFork, here: GitBranch, downstream: ArrowUpRight };

/** The repositories commits travel between, one after the other. */
export function RepoLine({ repos, remote, onOpen }: LineProps) {
  return <ol className="cmt-line-repos" aria-label="Repo line">
    {repos.map((repo, index) => {
      const active = showsLineRepo(repo, remote), Icon = ICON[repo.place];
      return <li key={repo.workspaceId} className={!repo.joined && index > 0 ? 'is-apart' : undefined}>
        {repo.joined && <ArrowRight className="cmt-line-arrow" size={14} aria-hidden="true" />}
        <button type="button" className={`cmt-line-repo${active ? ' is-active' : ''}`} aria-pressed={active} title={tip(repo, repos)} onClick={() => onOpen(repo)}>
          <Icon size={14} aria-hidden="true" />{repoShort(repo.name)}
        </button>
      </li>;
    })}
  </ol>;
}

/** The same repositories at the top of a menu. This one alone is worth a line only while the history is another remote's: it is the way back. */
export function RepoLineChoices({ repos, remote, onOpen }: LineProps) {
  return (repos.length > 1 || remote !== null) && <div className="cmt-menu-repos" role="group" aria-label="Repositories">
    {repos.map(repo => {
      const active = showsLineRepo(repo, remote);
      return <button key={repo.workspaceId} type="button" className="slate-menu__item" aria-current={active ? 'true' : undefined} title={tip(repo, repos)} onClick={() => onOpen(repo)}>
        <span className="slate-menu__check">{active && <Check aria-hidden="true" />}</span>
        <span className="slate-menu__label">{repoShort(repo.name)}</span>
        {repo.place !== 'here' && <span className="slate-menu__note">{repo.place}</span>}
      </button>;
    })}
  </div>;
}
