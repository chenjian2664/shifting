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
import { Settings } from 'lucide-react';
import type { ReactNode } from 'react';
import type { AppPage } from '../AppSidebar';
import type { RailPlace } from '../RailPlaces';
import RepoAvatar from '../RepoAvatar';
import { SETTINGS_ENTRIES, isWorkspaceSection, settingsRoute } from '../settings/routes';
import type { WorkspaceDto } from '../types';
import { workspaceRoute } from '../workspaces/model';

/** A place in Shifting by its name: one of the column's, a workspace, Settings, or one of its pages. */
export type PlaceMatch = {
  kind: 'place';
  label: string;
  icon: ReactNode;
  /** What it is, or the keys that open it. */
  note: string;
  to: { page: AppPage } | { hash: string };
};

const LIMIT = 4;

/** A name as its words alone, so "query engine" finds northwind/query-engine. */
const wordsOf = (name: string): string => name.toLowerCase().replace(/[\s/-]+/g, ' ').trim();

/** The places with a word that starts with the text, those whose name starts with it first. One letter starts too many to help. */
export function findPlaces(text: string, places: RailPlace[], workspaces: WorkspaceDto[]): PlaceMatch[] {
  const typed = wordsOf(text);
  if (typed.length < 2) return [];
  const all: PlaceMatch[] = [
    ...places.map(({ page, label, glyph }, index): PlaceMatch => ({ kind: 'place', label, icon: glyph, note: index < 9 ? `⌘${index + 1}` : '', to: { page } })),
    ...workspaces.map((each): PlaceMatch => ({ kind: 'place', label: each.name, note: 'Workspace', to: { hash: workspaceRoute(each.id) },
      icon: <RepoAvatar github={each.hostingServer.provider !== 'GITLAB'} owner={each.monitoredOwner} repo={each.monitoredRepo} size={16} /> })),
    { kind: 'place', label: 'Settings', icon: <Settings aria-hidden="true" />, note: '⌘,', to: { page: 'settings' } },
    ...SETTINGS_ENTRIES.filter(({ section }) => !isWorkspaceSection(section))
      .map(({ section, label }): PlaceMatch => ({ kind: 'place', label, note: 'Settings', icon: <Settings aria-hidden="true" />, to: { hash: settingsRoute(section) } })),
  ];
  const first = all.filter(({ label }) => wordsOf(label).startsWith(typed));
  return [...first, ...all.filter(match => !first.includes(match) && wordsOf(match.label).includes(` ${typed}`))].slice(0, LIMIT);
}
