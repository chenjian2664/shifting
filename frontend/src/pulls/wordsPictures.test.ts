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
import { beforeEach, expect, it, vi } from 'vitest';
import { asPosted, insertPictures, keepPictures, picturesIn, showPictures, withoutPicture, withPictures, wordsPicture } from './wordsPictures';

const png = (name: string) => new File([new Uint8Array([1, 2])], name, { type: 'image/png' });
const keep = (...names: string[]) => keepPictures(names.map(png)).names;
const post = vi.fn(async (words: string) => words);
const stored = new Map<string, string>();
vi.stubGlobal('window', { localStorage: { getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => { stored.set(key, value); } } });
beforeEach(() => { post.mockClear(); });

it('puts pictures in lines of their own, with the caret where the first is described', () => {
  expect(insertPictures('Before after', 7, 7, ['a.png', 'b.png'])).toEqual({ value: 'Before\n\n![](a.png)\n![](b.png)\n\nafter', start: 10, end: 10 });
  expect(insertPictures('![](a.png)\n\n', 2, 2, ['b.png'])).toEqual({ value: '![](a.png)\n\n![](b.png)\n\n', start: 14, end: 14 });
  expect(insertPictures('', 0, 0, ['a.png'])).toEqual({ value: '![](a.png)\n\n', start: 2, end: 2 });
});

it('takes a picture out with its lines and leaves the words around it', () => {
  expect(withoutPicture('One\n\n![x](a.png)\n\nTwo\n\n\n\nThree', 'a.png')).toBe('One\n\nTwo\n\n\n\nThree');
  expect(withoutPicture('![](a.png)\n\nTwo', 'a.png')).toBe('Two');
  expect(withoutPicture('One\n\n![](a.png)\n\n', 'a.png')).toBe('One');
  expect(withoutPicture('![](a.png)\n![](b.png)', 'b.png')).toBe('![](a.png)');
  expect(withoutPicture('see ![](a.png) here', 'a.png')).toBe('see  here');
});

it('gives each picture a name that fits an address and that no other one has', () => {
  expect(keep('image.png', 'image.png', 'my shot (1).png', '..png')).toEqual(['pasted-image.png', 'pasted-image-2.png', 'my-shot-1-.png', 'png']);
});

it('sends every picture once, then the words with their addresses', async () => {
  const [name] = keep('once.png'), calls: string[] = [];
  const add = async (picture: { name: string; bytes: Uint8Array }) => { calls.push(`${picture.name} ${picture.bytes.length}`); return `https://github.com/user-attachments/assets/${calls.length}`; };
  const words = `![A row](${name}) and ![](${name}) and ![](https://example.com/x.png)`;
  showPictures(words);
  await expect(withPictures(words, 'owner/repo', add, async () => { throw new Error('offline'); })).rejects.toThrow('offline');
  expect(await withPictures(words, 'owner/repo', add, post)).toBe('![A row](https://github.com/user-attachments/assets/1) and ![](https://github.com/user-attachments/assets/1) and ![](https://example.com/x.png)');
  expect(calls).toEqual(['once.png 2']);
  // Another repository's readers may not see what belongs to this one.
  showPictures(asPosted(words));
  await withPictures(asPosted(words), 'owner/other', add, post);
  expect(calls).toHaveLength(2);
});

it('posts nothing when a picture was refused or did not outlast a restart', async () => {
  const [name] = keep('refused.png');
  showPictures(`![](${name})`);
  await expect(withPictures(`![](${name})`, 'owner/repo', async () => { throw new Error('GitHub did not take the picture.'); }, post)).rejects.toThrow('GitHub did not take the picture.');
  vi.resetModules();
  const later = await import('./wordsPictures');
  await expect(later.withPictures(`![](${name})`, 'owner/repo', async () => '', post)).rejects.toThrow('refused.png is no longer on this Mac. Paste it again, or take it out.');
  expect(later.keepPictures([png('refused.png')]).names).toEqual(['refused-2.png']);
  expect(post).not.toHaveBeenCalled();
  // An example, and a picture of the repository, are the user's words.
  for (const words of [`Write \`![](${name})\``, `\`\`\`\n![](${name})\n\`\`\``, '![](docs/logo.png)', '![](logo.png)']) expect(await later.withPictures(words, 'owner/repo', async () => '', post)).toBe(words);
});

it('sends no picture along with words whose box did not show it', async () => {
  const [name] = keep('private.png'), add = vi.fn(async () => 'https://github.com/user-attachments/assets/private'), others = `As the picture says: ![](${name})`;
  showPictures(`Mine: ![](${name})\n\n`);
  expect(await withPictures(others, 'owner/repo', add, post)).toBe(others);
  expect(add).not.toHaveBeenCalled();
  expect(await withPictures(`Mine: ![](${name})`, 'owner/repo', add, post)).toBe('Mine: ![](https://github.com/user-attachments/assets/private)');
  // It has an address by now, which does not go into them either.
  expect(await withPictures(others, 'owner/repo', add, post)).toBe(others);
});

it('draws a picture only where the words are the user’s own, or show its address', async () => {
  const [name] = keep('own.png');
  showPictures(`![](${name})`);
  await withPictures(`![](${name})`, 'owner/repo', async () => 'https://github.com/user-attachments/assets/own', post);
  expect([wordsPicture(name, false), wordsPicture(name, true)]).toEqual([expect.stringMatching(/^blob:/), undefined]);
  expect(wordsPicture('https://github.com/user-attachments/assets/own', true)).toMatch(/^blob:/);
  expect(picturesIn('![](unknown.png)')).toEqual([]);
});
