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
import { useAsyncAction } from '../useAsyncAction';

export type Asked = { title: string; body: string; confirm: string; action: ChatAction };

/** Asks before doing what can't be taken back with one click, and stays until it is done. */
export function AskedDialog({ asked, onClose }: { asked: Asked | null; onClose: () => void }) {
  return asked !== null && <Question asked={asked} onClose={onClose} />;
}

function Question({ asked: { title, body, confirm, action }, onClose }: { asked: Asked; onClose: () => void }) {
  const { busy, error, run } = useAsyncAction();
  return <ConfirmDialog title={title} confirmLabel={confirm} destructive pending={busy} error={error} onCancel={onClose}
    onConfirm={() => void run(() => window.bridge.chat(action).then(onClose))}>{body}</ConfirmDialog>;
}
