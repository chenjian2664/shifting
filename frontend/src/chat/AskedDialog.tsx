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
import type { ChatAction } from '@shifting/remote/contracts';
import { ConfirmDialog } from '../ConfirmDialog';

export type Asked = { title: string; body: string; confirm: string; action: ChatAction };

/** Asks before doing what can't be taken back with one click. */
export function AskedDialog({ asked, act, onClose }: { asked: Asked | null; act: (action: ChatAction) => Promise<boolean>; onClose: () => void }) {
  return asked !== null && <ConfirmDialog title={asked.title} confirmLabel={asked.confirm} destructive onCancel={onClose}
    onConfirm={() => { onClose(); void act(asked.action); }}>{asked.body}</ConfirmDialog>;
}
