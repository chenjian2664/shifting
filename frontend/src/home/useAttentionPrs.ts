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
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getCached, setCached } from '../dataCache';
import { errorMessage } from '../errorMessage';
import { useMerges } from '../pulls/merges';
import type { PullRequestDto } from '../types';
import { ATTENTION_SEED } from './attention';
import { readAttentionPrs } from './attentionPrs';

/** The pull requests that may ask for the viewer, as stored: read on mount, after a sync, and as main sends changed rows. Null until the first read. */
export function useAttentionPrs(): {
  prs: PullRequestDto[] | null;
  /** Why they could not be read, said only until they were read once. */
  error: string | null;
  read: () => Promise<void>;
} {
  const [prs, setPrs] = useState<PullRequestDto[] | null>(() => getCached<PullRequestDto[]>(ATTENTION_SEED.prs) ?? null);
  const [error, setError] = useState<string | null>(null);
  const request = useRef(0);
  const show = useCallback((rows: PullRequestDto[]) => {
    setCached(ATTENTION_SEED.prs, rows);
    setPrs(rows);
    setError(null);
  }, []);
  const read = useCallback(async () => {
    const current = ++request.current;
    try {
      const rows = await readAttentionPrs();
      if (current === request.current) show(rows);
    }
    catch (failure) { if (current === request.current) setError(errorMessage(failure)); }
  }, [show]);
  useEffect(() => {
    const reload = () => { void read(); };
    const updated = (event: Event) => {
      // A CustomEvent sent without rows carries null, a plain Event none at all.
      const rows = (event as CustomEvent<PullRequestDto[] | null | undefined>).detail;
      if (rows == null) { reload(); return; }
      request.current++;
      show(rows);
    };
    reload();
    const stopSync = window.bridge.onPullRequestsSynced(reload);
    window.addEventListener('shifting:pr-attention-updated', updated);
    window.addEventListener('shifting:pr-monitor-changed', reload);
    return () => {
      request.current += 1;
      stopSync();
      window.removeEventListener('shifting:pr-attention-updated', updated);
      window.removeEventListener('shifting:pr-monitor-changed', reload);
    };
  }, [read, show]);
  const merges = useMerges();
  return { prs: useMemo(() => prs?.map(merges.of) ?? null, [prs, merges]), error: prs === null ? error : null, read };
}
