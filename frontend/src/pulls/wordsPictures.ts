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
import { MAX_ATTACHMENT_BYTES, PICTURE_TYPES } from '../agents/clipboardImage';
import { fileSize } from '../agents/pageBlocks';
import { keptMap } from '../home/keptMap';
import type { PastedPicture } from '../types';

/**
 * A picture in words that are not posted yet. The words show it as `![](name)`, and it waits here until they go out: then it is kept with the
 * repository first, and they go out with its address there.
 */
type WordsPicture = {
  name: string;
  file: Blob;
  /** Draws it on this Mac. */
  url: string;
  size: string;
  /** Where it was kept last, so a second try does not send it again. */
  at: { repo: string; address: string } | null;
  posted: boolean;
  /** The words under which a box showed it. With any others it stays here: an agent can write its name too, also where nobody looks. */
  shownWith: Set<string>;
};

const SHOWN = /!\[([^\]]*)\]\(([^()\s]+)\)/g;

/** By their name in the words, and by each address they got. */
// ponytail: each stays until the window reloads, at most 10 MB; let go of those that no words show if they pile up.
const pictures = new Map<string, WordsPicture>();
/** The names that words not posted yet may show, also after a restart, which leaves the words without their picture. */
const given = keptMap('shifting.words-pictures', 200, (value): value is true => value === true);

function freeName(file: File): string {
  // What a screenshot is called by the browser.
  const name = file.name === 'image.png' ? 'pasted-image.png' : file.name.replace(/[^\w.-]+/g, '-').slice(-120).replace(/^[.]+/, '') || 'picture.png';
  const dot = name.lastIndexOf('.'), stem = dot > 0 ? name.slice(0, dot) : name, ending = dot > 0 ? name.slice(dot) : '';
  let free = name;
  for (let copy = 2; pictures.has(free) || given.get(free); copy++) free = `${stem}-${copy}${ending}`;
  return free;
}

/** Keeps pictures for words, and says why one was not kept. */
export function keepPictures(files: readonly File[]): { names: string[]; refused: string | null } {
  for (const [key, picture] of pictures) {
    if (!picture.posted || key !== picture.name) continue;
    pictures.delete(key);
    given.delete(key);
  }
  const names: string[] = [];
  let refused: string | null = null;
  for (const file of files) {
    if (!PICTURE_TYPES.includes(file.type)) refused = `${file.name} was not added. Use a PNG, JPEG or GIF picture.`;
    else if (file.size > MAX_ATTACHMENT_BYTES) refused = `${file.name} is larger than 10 MB, so it was not added.`;
    else {
      const name = freeName(file);
      pictures.set(name, { name, file, url: URL.createObjectURL(file), size: fileSize(file.size), at: null, posted: false, shownWith: new Set() });
      given.set(name, true);
      names.push(name);
    }
  }
  return { names, refused };
}

/** The pictures that words show, each once, under what they show it by. */
export function picturesIn(words: string): { shown: string; picture: WordsPicture }[] {
  return [...new Set([...words.matchAll(SHOWN)].map(([, , shown]) => shown))].flatMap(shown => {
    const picture = pictures.get(shown);
    return picture === undefined ? [] : [{ shown, picture }];
  });
}

/** The user sees the pictures that go with these words, which they can post now. */
export function showPictures(words: string): void {
  for (const { picture: { shownWith } } of picturesIn(words)) {
    shownWith.delete(words.trim());
    shownWith.add(words.trim());
    // Every letter makes other words, and a few boxes can show the same picture.
    const [oldest] = shownWith;
    if (shownWith.size > 50) shownWith.delete(oldest);
  }
}

/** Draws a picture of the user's own words. In words of others a name means nothing here, but an address is this picture's alone. */
export function wordsPicture(shown: string, others: boolean): string | undefined {
  return others && !shown.includes('/') ? undefined : pictures.get(shown)?.url;
}

/** The words as their host has them: a picture that is kept there stands with its address. */
export const asPosted = (words: string): string =>
  words.replace(SHOWN, (whole, about: string, shown: string) => {
    const picture = pictures.get(shown);
    return picture?.at == null || !picture.shownWith.has(words.trim()) ? whole : `![${about}](${picture.at.address})`;
  });

/** Posts words once every picture they show is kept with the repository, or posts nothing. */
export async function withPictures<T>(words: string, repo: string, add: (picture: PastedPicture) => Promise<string>, post: (words: string) => Promise<T>): Promise<T> {
  const shown = picturesIn(words).map(each => each.picture).filter(each => each.shownWith.has(words.trim()));
  // Shown as an example in code, it is no picture.
  const lost = [...words.replace(/(`{3,})[^]*?\1|`[^`\n]*`/g, '').matchAll(SHOWN)].map(([, , name]) => name).find(name => given.get(name) && !pictures.has(name));
  if (lost !== undefined) throw new Error(`${lost} is no longer on this Mac. Paste it again, or take it out.`);
  for (const picture of shown) {
    if (picture.at?.repo === repo) continue;
    const address = await add({ name: picture.name, mediaType: picture.file.type, bytes: new Uint8Array(await picture.file.arrayBuffer()) });
    picture.at = { repo, address };
    pictures.set(address, picture);
  }
  const answer = await post(asPosted(words));
  for (const picture of shown) picture.posted = true;
  return answer;
}

/** Puts pictures at the selection, in lines of their own, with the caret where the first one can be described. */
export function insertPictures(value: string, start: number, end: number, names: readonly string[]): { value: string; start: number; end: number } {
  // The caret stands in the one just added, where the next goes under it.
  const within = [...value.matchAll(SHOWN)].find(({ index, 0: shown }) => index < end && start < index + shown.length);
  if (within !== undefined) start = end = Math.max(end, within.index + within[0].length);
  const before = value.slice(0, start).trimEnd(), opening = before === '' ? '' : `${before}\n\n`, caret = opening.length + '!['.length;
  return { value: `${opening}${names.map(name => `![](${name})`).join('\n')}\n\n${value.slice(end).trimStart()}`, start: caret, end: caret };
}

/** The words without a picture and the lines that were there for it. */
export function withoutPicture(words: string, name: string): string {
  const found = [...words.matchAll(SHOWN)].find(([, , shown]) => shown === name);
  if (found === undefined) return words;
  const [, before, over] = /^([^]*?)(\n*)$/.exec(words.slice(0, found.index)) ?? ['', '', ''], [, under, after] = /^(\n*)([^]*)$/.exec(words.slice(found.index + found[0].length)) ?? ['', '', ''];
  return withoutPicture(before === '' || after === '' ? before + after : before + (over.length > under.length ? over : under) + after, name);
}

/** Posts a comment on an issue with the pictures its words show. */
export const commentIssue = (workspaceId: string, repo: string, number: number, body: string) =>
  withPictures(body, repo, picture => window.bridge.addPicture(repo, number, picture, workspaceId), words => window.bridge.commentWorkspaceIssue(workspaceId, number, words));
