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

import type { ComponentProps } from 'react';
import { JiraIntegration } from './JiraHost';
import TicketPage from './TicketPage';
import WorkspaceTickets from './WorkspaceTickets';
import type { BrowserNotes } from '../types';

/** A workspace's own tickets. */
export default function JiraScreen({ workspace }: { workspace: { id: string } }) {
  return <JiraIntegration><WorkspaceTickets key={workspace.id} workspaceId={workspace.id} /></JiraIntegration>;
}

/** A ticket opened from anywhere, over the page or in its place. */
export function JiraTicketLayer({ browserNotes, ...props }: ComponentProps<typeof TicketPage> & { browserNotes?: BrowserNotes }) {
  return <JiraIntegration browserNotes={browserNotes}><TicketPage {...props} /></JiraIntegration>;
}
