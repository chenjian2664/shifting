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
import { FileText, GitCommitHorizontal, GitPullRequest, ShieldCheck } from 'lucide-react';
import type { AgentTurnDto } from '../types';
import type { Instruction } from './instruction';

/**
 * What Shifting asks a development task as its next step. Its trusted origin is the only thing that says so: both the accepted automation and
 * the panel's button start the same backend-built turn, and a person who types the same words authorizes nothing.
 */
export function developmentTurnRequest(turn: AgentTurnDto | null | undefined, prompt: string, generatedBranch: string | null): Instruction | null {
  switch (turn?.developmentOrigin?.kind) {
    case 'PRIVACY_REPAIR':
      return { icon: ShieldCheck, title: 'Take out private information', from: 'shifting', because: 'The check before publishing found something private' };
    case 'AUTO_COMMIT':
      return { icon: GitCommitHorizontal, title: 'Commit the changes', from: 'shifting', because: 'The agent left changes that are not committed' };
    case 'REFINE_SUMMARY':
      return { icon: FileText, title: 'Bring the summary up to date', from: 'shifting' };
    case 'CREATE_DRAFT_PR': {
      const { number, base } = publication(prompt);
      return { icon: GitPullRequest, title: number === null ? 'Open a draft pull request' : `Update pull request${number === '' ? '' : ` #${number}`}`, from: 'shifting',
        about: [generatedBranch, base === null ? null : `→ ${base}`].filter(Boolean).join(' ') || undefined };
    }
    default:
      return null;
  }
}

/**
 * Where the backend's publication prompt publishes to. Publishing into a pull request that is already open opens nothing, so that one is an
 * update: its number, empty where the address has none, or null for a new one.
 */
export function publication(prompt: string): { number: string | null; base: string | null } {
  // ponytail: parses the one prompt template, so rewording it drops only "→ base".
  // The backend shell-quotes the base, so a quote inside the branch name arrives as '"'"'.
  const base = /^Base repository\/branch: \S+ \/ '((?:[^']|'"'"')+)'\./m.exec(prompt)?.[1]?.replace(/'"'"'/g, "'") ?? null;
  const existing = /Pull request (\S+) already tracks this branch;/.exec(prompt)?.[1];
  return { number: existing === undefined ? null : /\/(\d+)$/.exec(existing)?.[1] ?? '', base };
}
