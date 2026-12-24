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
import { Button } from '@shifting/ui/slate';
import { useEffect, useState } from 'react';
import LogoLoading from './LogoLoading';
import { isClientWindow, keptOn } from './clientWindow';
import { useAsyncAction } from './useAsyncAction';

type Props = {
  /** Called once auth successfully stores a token, so App
   *  can flip into the ready state and route to the home view.
   *  The button waits for its answer too. */
  onSaved: () => unknown;
  embedded?: boolean;
};

/** Only fine-grained tokens carry a repo-selection ceiling. Classic ones are
 *  `ghp_` or, pre-2021, bare 40-hex; gh's is `gho_` — none of those warrant
 *  the warning, so this prefix is the whole test. */
const FINE_GRAINED_PREFIX = 'github_pat_';

/**
 * First-run onboarding through an existing GitHub CLI login or a PAT.
 */
export default function OnboardingScreen({ onSaved, embedded = false }: Props) {
  // In a Cloud host's window the token goes to the host, which signs in to GitHub on the server.
  const client = isClientWindow();
  const [token, setToken] = useState('');
  const pat = useAsyncAction();

  // null until the probe answers — rendering the no-gh advice before then
  // would flash it at every user who does have gh.
  const [ghAvailable, setGhAvailable] = useState<boolean | null>(null);
  const cli = useAsyncAction();

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      // A failed probe means "the sidecar hasn't answered yet", not "gh is
      // missing" — the two are indistinguishable from one call, and guessing
      // wrong pins the install-gh advice in front of users who already have
      // it, with no way to re-ask short of relaunching. Retry, and only
      // report absence when the backend actually says so.
      for (let attempt = 0; attempt < 5; attempt++) {
        if (cancelled) return;
        try {
          const res = await window.bridge.getGitHubCliAvailable();
          if (!cancelled) setGhAvailable(res.available);
          return;
        }
        catch {
          await new Promise((resolve) => { setTimeout(resolve, 1_000); });
        }
      }
      if (!cancelled) setGhAvailable(false);
    })();
    return () => { cancelled = true; };
  }, []);

  const importGhCli = () => cli.run(async () => {
    await window.bridge.importGitHubCliToken();
    await onSaved();
  });

  const submitPat = (event: React.FormEvent) => {
    event.preventDefault();
    void pat.run(async () => {
      if (!await window.bridge.savePat(token.trim())) throw new Error('Backend rejected the token. Check the scopes and try again.');
      await onSaved();
    });
  };

  return (
    <div className={`onboarding${embedded ? ' onboarding--embedded' : ''}`}>
      <section className="onboarding__card" aria-label="Connect GitHub">
        {!embedded && <><LogoLoading size={130} label="Shifting" variant="onboarding" />
          <h1 id="onboarding-title" className="onboarding__title">Welcome to Shifting</h1></>}
        <p className="onboarding__lede">
          Connect your GitHub account to start. We'll surface mentions, reviews,
          and CI failures — never the noise.
        </p>

        {ghAvailable === true && (
          <div className="onboarding__oauth">
            <Button variant="outline" size="lg" type="button" className="mt-2" pending={cli.busy} disabled={pat.busy} onClick={() => void importGhCli()}>Use my GitHub CLI login</Button>
            <p className="onboarding__hint">
              Reuses the token <code>gh</code> already holds — handy when your org
              blocks personal access tokens but allows the GitHub CLI.
            </p>
            {cli.error !== null && (
              <>
                <div className="onboarding__error" role="alert">{cli.error}</div>
                {/* gh's own message says to run this, but it can't be run for
                    them: `gh auth login` is interactive and needs a terminal. */}
                <CommandToRun command="gh auth login" />
                <p className="onboarding__hint">
                  Run it in a terminal, then use the button above again.
                </p>
              </>
            )}
          </div>
        )}

        {!client && ghAvailable === false && (
          <div className="onboarding__oauth">
            <p className="onboarding__hint">
              Shifting can reuse a GitHub CLI login instead of a token — install it
              with <code>brew install gh</code>, run <code>gh auth login</code>, then
              reopen this screen.
            </p>
            <CommandToRun command="brew install gh && gh auth login" />
            <p className="onboarding__hint">
              Prefer a token? Use a <strong>classic</strong> one below. Fine-grained
              tokens can't fork or open issues on repositories you don't own, which
              blocks connecting most repos.
            </p>
          </div>
        )}

        <form className="onboarding__form" onSubmit={submitPat}>
          <label className="onboarding__label" htmlFor="onboarding-pat">
            GitHub personal access token
          </label>
          <input
            id="onboarding-pat"
            type="password"
            className="onboarding__input"
            placeholder="ghp_…"
            value={token}
            onChange={(e) => { setToken(e.target.value); pat.setError(null); }}
            autoComplete="off"
            spellCheck={false}
          />
          <p className="onboarding__hint">
            Required scopes (classic PAT): <code>repo</code>, <code>read:user</code>.
            Stored encrypted on {keptOn()}.
          </p>
          {client && (
            <p className="onboarding__hint">
              Or on your server: <code>docker compose exec host shifting-host sign-in github</code>
            </p>
          )}
          {token.trim().startsWith(FINE_GRAINED_PREFIX) && (
            <p className="onboarding__hint onboarding__hint--warn">
              That's a fine-grained token. It can only reach the repositories it was
              issued for — connecting or filing issues on anyone else's repository
              will fail, even for public ones. A classic token with <code>repo</code>,
              or a GitHub CLI login, avoids that.
            </p>
          )}
          {pat.error !== null && <div className="onboarding__error" role="alert">{pat.error}</div>}
          <Button variant="outline" size="lg" type="submit" className="mt-2" pending={pat.busy} disabled={cli.busy || token.trim() === ''}>Connect with token</Button>
        </form>
      </section>
    </div>
  );
}

/** A shell command the user has to run themselves, with one-click copy. */
function CommandToRun({ command }: { command: string }) {
  return (
    <div className="onboarding__cmd">
      <code>{command}</code>
      <CopyLinkButton value={command} label="command" />
    </div>
  );
}
