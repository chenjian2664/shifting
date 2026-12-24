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
import { useEffect, useState } from 'react';
import { errorMessage } from './errorMessage';
import Toast, { toastStack } from './Toast';

const SAID = 'shifting:said';

/** One short line for what the user just asked for, where nothing else on the page shows that it is done or why it isn't. Work in the background stays silent. */
export function say(text: string): void {
  window.dispatchEvent(new CustomEvent(SAID, { detail: text }));
}

/** Copies something and says so, or why not; whether it did. `what` is null where the page itself shows what was copied. */
export const copied = (text: string, what: string | null = 'Link copied'): Promise<boolean> =>
  navigator.clipboard.writeText(text).then(() => { if (what !== null) say(what); return true; }, (failure: unknown) => { say(`Couldn’t copy. ${errorMessage(failure)}`); return false; });

/** Says it, once for the whole app. A new line takes the place of the last. */
export default function Said() {
  const [last, setLast] = useState<{ id: number; text: string } | null>(null);
  useEffect(() => {
    // There before the first words, or a screen reader would miss those.
    toastStack();
    const hear = (event: Event) => setLast(now => ({ id: (now?.id ?? 0) + 1, text: (event as CustomEvent<string>).detail }));
    window.addEventListener(SAID, hear);
    return () => window.removeEventListener(SAID, hear);
  }, []);
  return last && <Toast key={last.id} text={last.text} onDismiss={() => setLast(null)} />;
}
