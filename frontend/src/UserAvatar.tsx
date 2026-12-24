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
import { Loading, useHoverCard } from '@shifting/ui/slate';
import { createContext, useContext, useEffect, useId, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import Avatar from './Avatar';
import { useHostingPresentation } from './pulls/PullRequestWorkspace';
import type { UserProfileDto } from './types';
import { once } from './dataCache';

const HOVER_DELAY_MS = 1_000;
const CARD_WIDTH = 320;
const CARD_HEIGHT = 220;
const profileRequests = new Map<string, Promise<UserProfileDto | null>>();

type Props = {
  login: string;
  avatarUrl?: string | null;
  size?: number;
  showLogin?: boolean;
  /** Only the name, inside a sentence. */
  inline?: boolean;
  /** With `inline`, the sentence starts with the name. */
  leads?: boolean;
};

/** On Home's cards, the signed-in user's login, who reads as You there; empty when it is not known. Null on every other page. */
export const ReadsAsYou = createContext<string | null>(null);

/** A person's login, or on a card, You; `within` a sentence, "you". */
export function PersonLogin({ login, within = false }: { login: string; within?: boolean }) {
  const you = useContext(ReadsAsYou);
  if (you === null) return <strong>{login}</strong>;
  return you.toLowerCase() === login.toLowerCase() ? <strong className="person-login is-you">{within ? 'you' : 'You'}</strong>
    : <strong className="person-login">{login}</strong>;
}

export function loadProfile(login: string): Promise<UserProfileDto | null> {
  return once(profileRequests, login.toLowerCase(), () => window.bridge.getGitHubUserProfile(login));
}

export function userCardPosition(rect: Pick<DOMRect, 'left' | 'top' | 'bottom'>): CSSProperties {
  const left = Math.max(12, Math.min(rect.left, window.innerWidth - CARD_WIDTH - 12));
  return window.innerHeight - rect.bottom >= CARD_HEIGHT || rect.top < CARD_HEIGHT
    ? { left, top: rect.bottom + 8 }
    : { left, bottom: window.innerHeight - rect.top + 8 };
}

export default function UserAvatar({ login, avatarUrl, size = 20, showLogin = false, inline = false, leads = false }: Props) {
  const { server } = useHostingPresentation();
  const github = server?.provider !== 'GITLAB';
  const profileUrl = `${server?.webBaseUrl ?? 'https://github.com'}/${encodeURIComponent(login)}`;
  const cardId = useId();
  const { anchor, show, hide, hold, close, card } = useHoverCard(HOVER_DELAY_MS);
  const [profile, setProfile] = useState<UserProfileDto | null>(null);
  const position = anchor === null ? null : userCardPosition(anchor), open = position !== null;

  useEffect(() => {
    if (!open || !github) return undefined;
    let current = true;
    void loadProfile(login).then(value => {
      if (!current) return;
      if (value === null) close();
      else setProfile(value);
    });
    return () => { current = false; };
  }, [close, github, login, open]);

  return <>
    <button
      type="button"
      className={inline ? 'user-name-trigger' : `user-avatar-trigger${showLogin ? ' user-avatar-trigger--with-login' : ''}`}
      aria-label={`Open ${login}'s ${github ? 'GitHub' : 'GitLab'} profile`}
      aria-describedby={open ? cardId : undefined}
      onMouseEnter={event => show(event.currentTarget)}
      onMouseLeave={() => hide()}
      onFocus={event => show(event.currentTarget, 0)}
      onBlur={() => hide()}
      onClick={() => {
        close();
        void window.bridge.openInAppBrowser(profile?.htmlUrl ?? profileUrl);
      }}
    >
      {!inline && <Avatar login={login} avatarUrl={avatarUrl} size={size} />}
      {(showLogin || inline) && <PersonLogin login={login} within={inline && !leads} />}
    </button>
    {open && createPortal(
      <aside
        ref={card}
        id={cardId}
        className="user-profile-card slate-menu"
        data-soft="popover"
        data-from={position.bottom === undefined ? 'top left' : 'bottom left'}
        role="dialog"
        aria-label={`${login} profile`}
        style={position}
        tabIndex={0}
        onMouseEnter={hold}
        onMouseLeave={() => hide()}
        onFocus={hold}
        onBlur={() => hide()}
      >
        {!github
          ? <header><Avatar login={login} avatarUrl={avatarUrl} size={48} /><span><strong>{login}</strong><small>@{login}</small></span></header>
          : profile === null
          ? <Loading className="px-0 py-6 text-center">Loading GitHub profile…</Loading>
          : <>
              <header>
                <Avatar login={profile.login} avatarUrl={profile.avatarUrl} size={48} />
                <span>
                  <strong>{profile.name ?? profile.login}</strong>
                  <small>@{profile.login}</small>
                </span>
              </header>
              {profile.bio && <p>{profile.bio}</p>}
              {(profile.location || profile.company) && (
                <div className="user-profile-card__details">
                  {profile.location && <span>{profile.location}</span>}
                  {profile.company && <span>{profile.company}</span>}
                </div>
              )}
              <footer>
                <span><strong>{profile.followers.toLocaleString()}</strong> followers</span>
                <span><strong>{profile.following.toLocaleString()}</strong> following</span>
                <span><strong>{profile.publicRepos.toLocaleString()}</strong> repositories</span>
              </footer>
            </>}
      </aside>,
      document.body,
    )}
  </>;
}
