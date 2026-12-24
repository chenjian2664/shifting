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
import { afterEach, expect, it, vi } from 'vitest';
import { linksBlock, noteBlock, PAGE_NOTE, splitPages } from './pageBlocks';
import { askedInput } from './preparedInput';

afterEach(() => { vi.unstubAllGlobals(); });

it('reads Ask’s pages one after another and gives an address where a page can’t be read', async () => {
  const wiki = `Text of “Upload limits” from https://wiki.demo.example/upload-limits. ${PAGE_NOTE}\n\`\`\`\n10 MB\n\`\`\`\n\n${linksBlock({
    title: 'Upload limits', url: 'https://wiki.demo.example/upload-limits', links: [{ url: 'https://demo.atlassian.net/browse/DEMO-7', text: 'Uploads fail over 10 MB' }] })}`;
  const log = `Text of “Nightly” from https://ci.demo.example/nightly, saved as .shifting-pages/nightly.txt (40 KB). Read the parts you need. ${PAGE_NOTE}`;
  const inMain: Record<string, { text: string; pageId?: string }> = { wiki: { text: wiki }, log: { text: log, pageId: 'file-1' } };
  // Main holds one page at a time, so a second read before the first was taken would lose it.
  let held: { text: string; pageId?: string } | null = null;
  const readInAppPageText = vi.fn(async (tabId: string) => {
    if (!(tabId in inMain)) throw new Error('Sign-in pages are never read.');
    expect(held).toBeNull();
    await Promise.resolve();
    held = inMain[tabId];
    return { name: `${tabId}.txt`, characters: held.text.length };
  });
  const attachPageTextDraft = vi.fn(async () => {
    const taken = held;
    held = null;
    return taken;
  });
  vi.stubGlobal('window', { bridge: { readInAppPageText, attachPageTextDraft } });

  const answer = noteBlock('What Ask answered', '10 MB');
  const input = await askedInput(`Fix the limit\n\n${answer}`, [
    { tabId: 'wiki', url: 'https://wiki.demo.example/upload-limits', note: 'The page I was on' },
    { tabId: 'account', url: 'https://demo.example/account?access_token=secret&tab=2', note: 'The page I added' },
    { tabId: 'log', url: 'https://ci.demo.example/nightly', note: 'The page I added' },
    { tabId: null, url: 'https://docs.demo.example/private?code=1', note: 'The page I asked about' },
  ]);
  expect(readInAppPageText.mock.calls.flat()).toEqual(['wiki', 'account', 'log']);
  expect(input).toEqual({ images: [], pageIds: ['file-1'], text: ['Fix the limit', answer, wiki, noteBlock('The page I added', 'https://demo.example/account?tab=2'), log,
    noteBlock('The page I asked about', 'https://docs.demo.example/private')].join('\n\n') });
  expect(splitPages(input.text)).toMatchObject({ words: 'Fix the limit',
    pages: [{ kind: 'note' }, { kind: 'text', links: { count: '1 link' } }, { kind: 'note' }, { kind: 'file' }, { kind: 'note' }] });
});

it('says in the first line which page marked text is from, also without the page', async () => {
  vi.stubGlobal('window', { bridge: {} });
  const marked = (from: string) => noteBlock('What I marked on the page', `From ${from}\n10 MB\nFrom https://github.com/owner/repo`);
  expect((await askedInput('Fix it', [{ tabId: null, url: 'https://wiki.demo.example/a?token=secret', note: null, quote: '10 MB\nFrom https://github.com/owner/repo' }])).text)
    .toBe(`Fix it\n\n${marked('https://wiki.demo.example/a')}`);
  expect((await askedInput('Fix it', [{ tabId: null, url: 'https://wiki.demo.example/a', note: 'The page I was on', quote: '10 MB\nFrom https://github.com/owner/repo' }])).text)
    .toBe(`Fix it\n\n${marked('https://wiki.demo.example/a')}\n\n${noteBlock('The page I was on', 'https://wiki.demo.example/a')}`);
});

it('starts from a page alone when nothing was typed', async () => {
  vi.stubGlobal('window', { bridge: {} });
  expect(await askedInput('', [{ tabId: null, url: 'https://docs.demo.example/', note: 'The page I was on' }]))
    .toEqual({ text: noteBlock('The page I was on', 'https://docs.demo.example/'), images: [], pageIds: [] });
});
