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
/** What can be asked of a pull request that breaks something in the fork that copies it. */
export type BackportAsk = 'KEEP_BESIDE' | 'KEEP_BEHAVIOR' | 'MAKE_PUBLIC' | 'OPEN_TO_SUBCLASSES';

/** One public change that breaks something here. `files` and `what` never leave this repository. */
export type BackportCause = { id: string; name: string; what: string; files: string[]; ask: BackportAsk; /** Asking there spares more than one fix here. */ suggested: boolean;
  choices: { ask: BackportAsk; sentence: string }[] };

/** An open pull request that is copied into a fork before it merges, as one of its two sides sees it. */
export type EarlyBackportDto = {
  id: string;
  /** Whether this is the copied pull request's own side, which hears only how much is open. */
  source: boolean;
  state: 'ACTIVE' | 'STOPPED';
  reason: string | null;
  sourceWorkspaceId: string; sourceRepository: string; number: number;
  /** Whether what landed was given to the fork's task. */
  merged: boolean;
  targetWorkspaceId: string; targetRepository: string; targetTaskId: string;
  pullRequest: number | null; draft: boolean | null;
  work: 'CHECKING' | 'WORKING' | 'NEEDS_YOU' | 'RESTING';
  /** How many changes the user could still ask for. */
  open: number;
  check: { head: string; current: boolean; causes: BackportCause[]; own: number } | null;
  asked: string[];
  waitsForAnswer: boolean;
};

export type EarlyBackportPage = { backports: EarlyBackportDto[]; destinations: { workspaceId: string; repository: string }[] };
/** What the user sends; `head` is the one the list was made for. */
export type BackportQuestion = { head: string; picks: { cause: string; ask: BackportAsk }[]; words: string | null };
/** A form that the pull request's own task put in its conversation. */
export type EarlyBackportOffer = { turnId: string; number: number; destination: string | null };
