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

export type BrowserCommand =
  | { action: 'open'; url: string }
  | { action: 'snapshot' }
  | { action: 'click'; target: string }
  | { action: 'type'; target: string; text: string }
  | { action: 'press'; key: 'Enter' | 'Tab' | 'Escape' | 'ArrowUp' | 'ArrowDown' | 'ArrowLeft' | 'ArrowRight' | 'Space' | 'Backspace' }
  | { action: 'scroll'; direction: 'up' | 'down' };

export type BrowserRequest = {
  id: string;
  taskId: string;
  turnId: string;
  expiresAt: number;
  command: BrowserCommand;
};

export type BrowserRequests = { version: number; pending: string[]; requests: BrowserRequest[] };
export type TaskBrowserState = {
  id: string;
  taskId: string;
  origin: string;
  url: string;
  title?: string;
  loading: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
  mode: 'asking' | 'agent' | 'manual';
  message: string;
};
export type BrowserBounds = { x: number; y: number; width: number; height: number };
export type BrowserControl = 'allow' | 'takeOver' | 'resume' | 'close' | 'back' | 'forward' | 'reload';

export type TaskBrowserBridge = {
  taskBrowsers(): Promise<TaskBrowserState[]>;
  onTaskBrowsers(callback: (states: TaskBrowserState[]) => void): () => void;
  openTaskBrowser(taskId: string, url: string, id?: string): Promise<TaskBrowserState>;
  placeTaskBrowser(taskId: string, turnId: string | null, bounds: BrowserBounds | null, id: string): Promise<void>;
  controlTaskBrowser(taskId: string, action: BrowserControl, id: string): Promise<void>;
};
