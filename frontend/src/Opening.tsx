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
import { Button } from '@shifting/ui/slate';
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { WindowControls } from './AppSidebar';

/** How long the hand-over's motion takes, with a little room. */
const LEAVING_MS = 400;
const SAYS_WHAT_MS = 4_000;
const SAYS_WHY_MS = 10_000;

const LeaveOpening = createContext<() => void>(() => { /* no opening screen, as in a test page */ });

/** Takes the opening screen away, once what's under it is drawn. */
export function useLeaveOpening(): () => void {
  return useContext(LeaveOpening);
}

/**
 * The opening screen, whose mark index.html draws before this runs, and then the app. The app's pages read the backend as soon as they
 * mount, so they mount once it answers; `drawnAtOnce` is a first screen that reads nothing first and never calls useLeaveOpening.
 */
export default function Opening({ drawnAtOnce, children }: { drawnAtOnce: boolean; children: ReactNode }) {
  const { opening } = window.bridge;
  // Kept outside React's root, so its first frame is there without a script.
  const [screen] = useState(() => document.getElementById('opening'));
  const [left, setLeft] = useState(screen === null);
  const [{ ready, failure }, setState] = useState<{ ready: boolean; failure: string | null }>({ ready: false, failure: null });
  const [words, setWords] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    const read = () => { void opening.state().then(next => { if (live) setState(next); }).catch(error => console.warn('Unable to read the start', error)); };
    const stop = opening.onChanged(read);
    read();
    return () => { live = false; stop(); };
  }, [opening]);

  const failed = failure !== null;
  useEffect(() => { screen?.classList.toggle('is-failed', failed); }, [screen, failed]);
  useEffect(() => {
    if (ready || failed) return;
    // The first start of a new version takes longer every time, so its line needs no waiting.
    if (opening.updatedTo !== null) {
      setWords(`Finishing the update to ${opening.updatedTo}`);
      return;
    }
    const what = setTimeout(() => setWords('Opening your work'), SAYS_WHAT_MS);
    const why = setTimeout(() => {
      void opening.state().then(({ busy }) => setWords(busy ? 'Your Mac is busy, so this takes longer' : 'This takes longer than usual'));
    }, SAYS_WHY_MS);
    return () => {
      clearTimeout(what);
      clearTimeout(why);
      setWords(null);
    };
  }, [opening, ready, failed]);

  const leave = useCallback(() => {
    if (screen === null || screen.classList.contains('is-leaving')) return;
    screen.classList.add('is-leaving');
    document.documentElement.classList.add('is-arriving');
    setLeft(true);
    setTimeout(() => {
      screen.remove();
      document.documentElement.classList.remove('is-arriving');
    }, LEAVING_MS);
  }, [screen]);
  useEffect(() => { if (ready && drawnAtOnce) leave(); }, [ready, drawnAtOnce, leave]);

  return <LeaveOpening.Provider value={leave}>
    {!left && screen !== null && createPortal(<>
      {!window.bridge.titleBar && <div className="opening__lights"><WindowControls /></div>}
      {failure !== null ? <div className="opening__words" role="alert">
        <h1>Shifting could not start</h1>
        <p>{failure}</p>
        <div>
          <Button type="button" size="sm" onClick={() => { void opening.tryAgain(); }}>Try again</Button>
          <Button type="button" size="sm" variant="outline" onClick={() => { void opening.showLog(); }}>Show the log</Button>
        </div>
      </div> : words !== null && !ready && <div className="opening__words" role="status"><p><span className="slate-shimmer">{words}</span></p></div>}
    </>, screen)}
    {ready && children}
  </LeaveOpening.Provider>;
}
