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
import type { NativeImage } from 'electron';
import type { AgentDraftAttachmentDto, PastedPicture } from '../types';

export const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;
/** What agents, GitHub and Slack all take. */
export const PICTURE_TYPES = ['image/png', 'image/jpeg', 'image/gif'];
const MAX_ATTACHMENT_PIXELS = 30_000_000;

/** Checks a pasted picture before it is kept or uploaded; the backend verifies its bytes again. */
export function pastedPicture({ name, mediaType, bytes }: PastedPicture, decode: (bytes: Buffer) => Pick<NativeImage, 'isEmpty' | 'getSize'>): Omit<AgentDraftAttachmentDto, 'id'> {
  if (!PICTURE_TYPES.includes(mediaType)) throw new Error(`${name} was not added. Use a PNG, JPEG or GIF picture.`);
  if (bytes.length > MAX_ATTACHMENT_BYTES) throw new Error(`${name} is larger than 10 MiB`);
  // macOS reads no GIF here; the backend does.
  if (mediaType !== 'image/gif') {
    const image = decode(Buffer.from(bytes));
    if (image.isEmpty()) throw new Error(`${name} could not be read`);
    const { width, height } = image.getSize(1);
    if (width * height > MAX_ATTACHMENT_PIXELS) throw new Error(`${name} exceeds 30 million pixels`);
  }
  // What a screenshot is called by the browser.
  return { name: name === 'image.png' ? 'pasted-image.png' : name, mediaType, bytes };
}
