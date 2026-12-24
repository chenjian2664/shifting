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
import { Failure, Loading } from '@shifting/ui/slate';
import { useState, type ReactNode } from 'react';

/** In place of settings that are not read yet: that it takes a while, or why it could not be done. */
export function Unread({ what, error, read, line, children }: {
  /** Such as "your settings". */
  what: string;
  error: string | null;
  read: () => Promise<unknown>;
  /** In a card, beside other settings. */
  line?: boolean;
  /** Quieter ways on once it could not be read. */
  children?: ReactNode;
}) {
  // Another try waits in its own button, also where the page takes the reason away as it starts.
  const [trying, setTrying] = useState<string | null>(null);
  const why = error ?? trying;
  if (why === null) return <Loading>Loading {what}…</Loading>;
  return <Failure title={`Couldn’t load ${what}`} why={why} line={line} onRetry={() => { setTrying(why); return read().finally(() => setTrying(null)); }}>{children}</Failure>;
}

/** Of several parts of one page: those that could not be read, and why, said once for all of them. */
export function UnreadParts({ parts, read }: { parts: { what: string; error: string | null }[]; read: () => Promise<unknown> }) {
  const failed = parts.filter(part => part.error !== null);
  return failed.length > 0 && <Failure line title={`Couldn’t load ${new Intl.ListFormat('en-GB').format(failed.map(part => part.what))}`}
    why={[...new Set(failed.map(part => part.error))].join(' ')} onRetry={read} />;
}
