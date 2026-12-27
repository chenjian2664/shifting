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
import { MAX_ATTACHMENT_BYTES, pastedPicture } from './clipboardImage';

const decoded = (width: number, height: number) => () => ({ isEmpty: () => width === 0, getSize: () => ({ width, height }) });
const bytes = new Uint8Array([1]);

describe('a pasted picture', () => {
  it('is kept as it came, a screenshot by a name that says what it is', () => {
    expect(pastedPicture({ name: 'image.png', mediaType: 'image/png', bytes }, decoded(5000, 6000))).toEqual({ name: 'pasted-image.png', mediaType: 'image/png', bytes });
    expect(pastedPicture({ name: 'photo.jpg', mediaType: 'image/jpeg', bytes }, decoded(1, 1))).toEqual({ name: 'photo.jpg', mediaType: 'image/jpeg', bytes });
    expect(pastedPicture({ name: 'steps.gif', mediaType: 'image/gif', bytes }, decoded(0, 0)).name).toBe('steps.gif');
  });

  it('says why it was not added', () => {
    expect(() => pastedPicture({ name: 'photo.heic', mediaType: 'image/heic', bytes }, decoded(1, 1))).toThrow('photo.heic was not added. Use a PNG, JPEG or GIF picture.');
    expect(() => pastedPicture({ name: 'broken.png', mediaType: 'image/png', bytes }, decoded(0, 0))).toThrow('broken.png could not be read');
    expect(() => pastedPicture({ name: 'wall.png', mediaType: 'image/png', bytes }, decoded(5001, 6000))).toThrow('30 million pixels');
    expect(() => pastedPicture({ name: 'big.gif', mediaType: 'image/gif', bytes: new Uint8Array(MAX_ATTACHMENT_BYTES + 1) }, decoded(1, 1))).toThrow('10 MiB');
  });
});
