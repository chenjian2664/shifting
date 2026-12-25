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

import { createContext, useContext, type ComponentType, type Dispatch, type ReactNode, type RefObject, type SetStateAction } from 'react';
import type { JiraBridge, JiraIssue, JiraIssueDetail, JiraLocation, JiraSite } from '../contracts';

export type JiraIssueActionsProps = {
  issue: JiraIssue;
  /** Like `onUnlink`, it rejects when it could not be done: its button waits for it, and `onFailed` hears why. */
  onEpic: () => Promise<void>;
  onStart: () => void;
  onFailed: (cause: unknown) => void;
  onAssigned?: (detail: JiraIssueDetail) => void;
  onUnlink?: () => Promise<void>;
};
export type JiraLaunchProps = { issue: JiraIssue; draft?: string; replaces?: string; send?: boolean; onClose: () => void; onChanged: (detail: JiraIssueDetail) => void };
export type JiraHost = {
  bridge: JiraBridge;
  openExternal: (url: string) => Promise<void>;
  openInAppBrowser: (url: string) => Promise<void>;
  settingsUrl: string;
  generalSettingsUrl: string;
  route: (location?: JiraLocation, workspaceId?: string) => string;
  location: (hash: string) => JiraLocation | null;
  openTicket: (location: JiraLocation) => void;
  createLocalChild: (location: JiraLocation, id: string, title: string, description: string) => Promise<{ workspaceId: string; id: string }>;
  openWorkItem: (workspaceId: string, id: string) => void;
  useCovered: () => boolean;
  /** State that waits with a ticket, so what is written and not sent outlasts its page. */
  useUnsent: <T>(at: JiraLocation, key: string, initial: T) => [T, Dispatch<SetStateAction<T>>];
  useTasks: (issues: JiraIssue[], version: string | null) => Record<string, ReactNode>;
  /** After a change to a ticket or a comment on it reached Jira. */
  acted: (action: 'comment' | 'update', issue: JiraIssue) => void;
  IssueActions: ComponentType<JiraIssueActionsProps>;
  Launch: ComponentType<JiraLaunchProps>;
  /** Which repositories may use each site's tickets. */
  Sites: ComponentType<{ sites: JiraSite[] }>;
  Markdown: ComponentType<{ body: string }>;
  BetterWords: ComponentType<{
    text: string; textareaRef: RefObject<HTMLTextAreaElement | null>; workspaceId?: string;
    disabled?: boolean; onError?: (failure: unknown | null) => void;
  }>;
};

const Host = createContext<JiraHost | null>(null);

export function JiraHostProvider({ host, children }: { host: JiraHost; children: ReactNode }) {
  return <Host.Provider value={host}>{children}</Host.Provider>;
}

export function useJiraHost(): JiraHost {
  const host = useContext(Host);
  if (host === null) throw new Error('Jira requires its desktop host.');
  return host;
}
