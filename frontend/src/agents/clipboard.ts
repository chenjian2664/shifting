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
import type { PastedPicture } from '../types';
import { MAX_ATTACHMENT_BYTES } from './clipboardImage';

/** Hands on the pictures of a paste, a screenshot's or files copied in Finder; words of its own stay with the input's ordinary paste behavior. */
export function pasteImage(
  event: Pick<ClipboardEvent, 'clipboardData' | 'preventDefault'>,
  enabled: boolean,
  attach?: (pictures: File[]) => void,
): void {
  if (!enabled || attach === undefined || event.clipboardData === null) return;
  const clipboard = event.clipboardData;
  const pictures = [...clipboard.files].filter(file => file.type.startsWith('image/'));
  if (pictures.length === 0) return;
  // A copied file brings its name as words, which nobody means to paste.
  const names = new Set(pictures.map(file => file.name));
  if (clipboard.getData('text/plain').split(/[\r\n]+/).every(line => line === '' || names.has(line))) event.preventDefault();
  attach(pictures);
}

/** The pictures of a paste as the native process takes them, which checks them again. */
export const readPictures = (pictures: File[]): Promise<PastedPicture[]> => Promise.all(pictures.map(async file => {
  if (file.size > MAX_ATTACHMENT_BYTES) throw new Error(`${file.name} is larger than 10 MiB`);
  return { name: file.name, mediaType: file.type, bytes: new Uint8Array(await file.arrayBuffer()) };
}));
