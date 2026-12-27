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
import type { JiraBridge, JiraIssue, JiraLocation, JiraSite } from '../contracts';

export type JiraHost = {
  bridge: JiraBridge;
  openExternal: (url: string) => Promise<void>;
  openInAppBrowser: (url: string) => Promise<void>;
  settingsUrl: string;
  generalSettingsUrl: string;
  openTicket: (location: JiraLocation) => void;
  createLocalChild: (location: JiraLocation, id: string, title: string, description: string) => Promise<{ workspaceId: string; id: string }>;
  openWorkItem: (workspaceId: string, id: string) => void;
  useCovered: () => boolean;
  /** State that waits with a ticket, so what is written and not sent outlasts its page. */
  useUnsent: <T>(at: JiraLocation, key: string, initial: T) => [T, Dispatch<SetStateAction<T>>];
  /** After a change to a ticket or a comment on it reached Jira. */
  acted: (action: 'comment' | 'update', issue: JiraIssue) => void;
  /** Which repositories may use each site's tickets. */
  Sites: ComponentType<{ sites: JiraSite[] }>;
  Markdown: ComponentType<{ body: string }>;
  /** The settings' dialog, so an account is added as everywhere else. */
  Dialog: ComponentType<{ title: string; children: ReactNode; confirmLabel: string; confirmDisabled?: boolean; pending?: boolean; error?: string | null; danger?: boolean; onConfirm: () => void; onCancel: () => void }>;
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
