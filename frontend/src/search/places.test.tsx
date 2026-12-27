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
import { describe, expect, it } from 'vitest';
import { railPlaces } from '../RailPlaces';
import type { WorkspaceDto } from '../types';
import { findPlaces } from './places';

const workspace = (id: string, name: string) => ({ id, name, monitoredOwner: name.split('/')[0], monitoredRepo: name.split('/')[1], hostingServer: { provider: 'GITHUB' } }) as WorkspaceDto;
const WORKSPACES = [workspace('ws1', 'northwind/query-engine'), workspace('ws2', 'northwind/calendar-sync')];
const found = (text: string) => findPlaces(text, railPlaces({ githubConnected: true, jiraConnected: false, googleConnected: false }), WORKSPACES).map(({ label, note }) => `${label} · ${note}`);

describe('findPlaces', () => {
  it('finds a place, a workspace and a page of Settings by the first letters of a word, names that begin with them first', () => {
    expect(found('cal')).toEqual(['Calendar · ⌘8', 'northwind/calendar-sync · Workspace']);
    expect(found('query')).toEqual(['northwind/query-engine · Workspace']);
    expect(found('Query-Eng')).toEqual(['northwind/query-engine · Workspace']);
    expect(found('appear')).toEqual(['Appearance · Settings']);
    expect(found('lendar')).toEqual([]);
  });

  it('shows none for one letter, and four at most', () => {
    expect([found('c'), found(' c-')]).toEqual([[], []]);
    expect(found('work')).toEqual(['Workspaces · ⌘3', 'Work items · ⌘6', 'My work · ⌘2', 'Google Workspace · Settings']);
    expect(found('re').length).toBe(4);
  });

  it('finds Settings itself', () => {
    expect(found('set')).toEqual(['Settings · ⌘,']);
    expect(found('settings')).toEqual(['Settings · ⌘,']);
  });

  it('opens a place of the column and Settings as their keys do, and the rest by their address', () => {
    expect(findPlaces('settings', [], [])[0].to).toEqual({ page: 'settings' });
    expect(findPlaces('query', [], WORKSPACES)[0].to).toEqual({ hash: '#/workspaces/ws1' });
    expect(findPlaces('home', railPlaces({ githubConnected: true, jiraConnected: false, googleConnected: false }), [])[0].to).toEqual({ page: 'home' });
  });
});
