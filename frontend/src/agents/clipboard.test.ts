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

import { describe, expect, it, vi } from 'vitest';
import { pasteImage, readPictures } from './clipboard';
import { MAX_ATTACHMENT_BYTES } from './clipboardImage';

const picture = (name = 'image.png', type = 'image/png') => new File(['png'], name, { type });

function pasteEvent(files: File[], text = '') {
  return {
    clipboardData: { files, getData: () => text } as unknown as DataTransfer,
    preventDefault: vi.fn(),
  };
}

function paste(files: File[], text = '', enabled = true) {
  const event = pasteEvent(files, text);
  const attach = vi.fn();
  pasteImage(event, enabled, attach);
  return { attach, prevented: event.preventDefault.mock.calls.length > 0 };
}

describe('image paste', () => {
  it('leaves ordinary text and other files alone', () => {
    for (const { attach, prevented } of [paste([], 'Fix this test'), paste([picture('report.pdf', 'application/pdf')])]) {
      expect(attach).not.toHaveBeenCalled();
      expect(prevented).toBe(false);
    }
  });

  it('hands on a screenshot in place of the paste', () => {
    const shot = picture();
    const { attach, prevented } = paste([shot]);
    expect(attach).toHaveBeenCalledOnce();
    expect(attach).toHaveBeenCalledWith([shot]);
    expect(prevented).toBe(true);
  });

  it('hands on pictures copied in Finder without their names as words', () => {
    const files = [picture('before.png'), picture('after.jpg', 'image/jpeg')];
    const { attach, prevented } = paste(files, 'before.png\rafter.jpg');
    expect(attach).toHaveBeenCalledOnce();
    expect(attach).toHaveBeenCalledWith(files);
    expect(prevented).toBe(true);
  });

  it('keeps words that come with a picture', () => {
    const { attach, prevented } = paste([picture()], 'Screenshot details');
    expect(attach).toHaveBeenCalledOnce();
    expect(prevented).toBe(false);
  });

  it('does nothing while the composer cannot take one, or without a clipboard', () => {
    expect(paste([picture()], '', false).attach).not.toHaveBeenCalled();
    const attach = vi.fn();
    pasteImage({ clipboardData: null, preventDefault: vi.fn() }, true, attach);
    expect(attach).not.toHaveBeenCalled();
  });

  it('reads their bytes, but none of a huge one', async () => {
    await expect(readPictures([picture()])).resolves.toEqual([{ name: 'image.png', mediaType: 'image/png', bytes: new TextEncoder().encode('png') }]);
    const huge = picture('huge.png');
    Object.defineProperty(huge, 'size', { value: MAX_ATTACHMENT_BYTES + 1 });
    await expect(readPictures([huge])).rejects.toThrow('huge.png is larger than 10 MiB');
  });
});
