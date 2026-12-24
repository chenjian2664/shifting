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
import { useCallback, useEffect, useRef, useState } from 'react';
import { errorMessage } from '../errorMessage';
import type { RepositoryMetadataDto } from '../types';

export type Contributor = RepositoryMetadataDto['contributors'][number];

/** The people an account's watched repositories have, to pick for a circle: null until they were read, with why they could not be, and `read` to ask again. */
export function useContributors(accountId: number | null): { contributors: Contributor[] | null; error: string | null; read: () => Promise<void> } {
  const [contributors, setContributors] = useState<Contributor[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  // An answer for the account before is not this one's.
  const here = useRef(accountId);
  here.current = accountId;
  const read = useCallback(async () => {
    if (accountId === null) return;
    try {
      const next = await window.bridge.fetchTeamContributors(accountId);
      if (here.current !== accountId) return;
      setContributors(next);
      setError(null);
    }
    catch (failure) { if (here.current === accountId) setError(errorMessage(failure)); }
  }, [accountId]);
  useEffect(() => { void read(); }, [read]);
  return { contributors, error, read };
}
