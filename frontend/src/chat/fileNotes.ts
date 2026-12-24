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
import { MOST_FILE_NAME, MOST_START, UNNAMEABLE, type ChatFile } from '@shifting/remote/contracts';

// What a file loses before it leaves this Mac, and what the chat shows of one that's words.

export type Bytes = Uint8Array<ArrayBuffer>;

const letters = (bytes: Bytes, from: number, to: number): string => String.fromCharCode(...bytes.subarray(from, to));
const viewOf = (bytes: Bytes): DataView => new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
const joined = async (parts: Bytes[]): Promise<Bytes> => new Uint8Array(await new Blob(parts).arrayBuffer());

/**
 * A picture without what its camera or an editor wrote about it, such as where it was taken. How it's turned stays, and so do its colors.
 * Null where it isn't built as it should be, so nobody can say what's in it, and where it has to be drawn anew: a PNG says how it's turned
 * in its notes alone. A WebP does too, but Chromium never turns one, so it goes as it's seen here.
 */
export async function withoutNotes(bytes: Bytes, type: string): Promise<Bytes | null> {
  try {
    const parts = type === 'image/jpeg' ? jpegParts(bytes) : type === 'image/png' ? pngParts(bytes) : type === 'image/webp' ? webpParts(bytes) : [bytes];
    return parts && await joined(parts);
  }
  // It says it goes on after its end.
  catch (failure) {
    if (failure instanceof RangeError) return null;
    throw failure;
  }
}

/** Everything up to the picture's end but the notes: after it, phones put a second picture or a video, with notes of their own. */
function jpegParts(bytes: Bytes): Bytes[] | null {
  const view = viewOf(bytes);
  const parts: Bytes[] = [];
  let turned = 1;
  for (let at = 2; at < bytes.length;) {
    const marker = view.getUint8(at + 1);
    if (bytes[at] !== 0xff) return null;
    // A marker can have more than one FF before it.
    if (marker === 0xff) { at++; continue; }
    if (marker === 0xd9) return [bytes.subarray(0, 2), ...turned === 1 ? [] : [onlyTurned(turned)], ...parts, bytes.subarray(at, at + 2)];
    let end = at + 2 + view.getUint16(at + 2);
    // The picture's own data ends at the next marker that isn't part of it.
    if (marker === 0xda) while (end < bytes.length && (bytes[end] !== 0xff || bytes[end + 1] === 0 || bytes[end + 1] >= 0xd0 && bytes[end + 1] <= 0xd7)) end++;
    const note = marker === 0xfe || marker >= 0xe0 && marker <= 0xef && marker !== 0xe0 && marker !== 0xee && !(marker === 0xe2 && letters(bytes, at + 4, at + 15) === 'ICC_PROFILE');
    if (marker === 0xe1) turned = turnOf(bytes.subarray(at + 4, end)) ?? turned;
    if (!note) parts.push(bytes.subarray(at, end));
    at = end;
  }
  return null;
}

/** How its camera was held, which the notes say; only a JPEG's start with their name. */
function turnOf(note: Bytes): number | null {
  const facts = letters(note, 0, 6) === 'Exif\0\0' ? note.subarray(6) : note;
  const order = letters(facts, 0, 2);
  if (order !== 'II' && order !== 'MM') return null;
  const view = viewOf(facts);
  const little = order === 'II';
  const first = view.getUint32(4, little);
  for (let entry = 0; entry < view.getUint16(first, little); entry++) {
    const at = first + 2 + 12 * entry;
    if (view.getUint16(at, little) === 0x0112) return view.getUint16(at + 8, little);
  }
  return null;
}

/** Notes that say only how it's turned. */
const onlyTurned = (turned: number): Bytes => Uint8Array.from([0xff, 0xe1, 0, 34, ...[...'Exif\0\0MM\0*'].map(letter => letter.charCodeAt(0)), 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, turned, 0, 0, 0, 0, 0, 0]);

/** What a PNG and a WebP are drawn from; anything else in one is about it. */
const PNG_PARTS = /^(?:[A-Z]|tRNS|cHRM|gAMA|iCCP|sBIT|sRGB|cICP|mDC[Vv]|cLL[Ii]|bKGD|pHYs|acTL|fcTL|fdAT)/;
const WEBP_PARTS = /^(?:VP8[ LX]|ALPH|ANIM|ANMF|ICCP)/;

function pngParts(bytes: Bytes): Bytes[] | null {
  const view = viewOf(bytes);
  const parts = [bytes.subarray(0, 8)];
  for (let at = 8; at < bytes.length;) {
    const end = at + 12 + view.getUint32(at);
    const name = letters(bytes, at + 4, at + 8);
    if (end > bytes.length || name === 'eXIf' && (turnOf(bytes.subarray(at + 8, end - 4)) ?? 1) !== 1) return null;
    if (PNG_PARTS.test(name)) parts.push(bytes.subarray(at, end));
    if (name === 'IEND') return parts;
    at = end;
  }
  return null;
}

function webpParts(bytes: Bytes): Bytes[] | null {
  const view = viewOf(bytes);
  const parts: Bytes[] = [];
  const all = Math.min(bytes.length, 8 + view.getUint32(4, true));
  for (let at = 12; at < all;) {
    const size = view.getUint32(at + 4, true);
    const end = at + 8 + size + size % 2;
    const name = letters(bytes, at, at + 4);
    if (at + 8 + size > bytes.length) return null;
    if (WEBP_PARTS.test(name)) parts.push(bytes.slice(at, end));
    at = end;
  }
  // Its head also says whether notes follow.
  if (parts.length > 0 && letters(parts[0], 0, 4) === 'VP8X') parts[0][8] &= ~0b1100;
  const head = Uint8Array.from(bytes.subarray(0, 12));
  viewOf(head).setUint32(4, 4 + parts.reduce((sum, part) => sum + part.length, 0), true);
  return [head, ...parts];
}

/** A photo as iPhones take them, which few apps draw. */
export const isHeic = (bytes: Bytes): boolean => /^[^]{4}ftyp(?:hei[cxms]|hev[cxms]|mif1|msf1|avi[fs])/.test(letters(bytes, 0, 12));
// eslint-disable-next-line no-control-regex -- it's bytes, not words
export const isVideo = (bytes: Bytes): boolean => /^(?:[^]{4}(?:ftyp|moov|mdat|wide|free|skip)|\x1aE\xdf\xa3|RIFF[^]{4}AVI )/.test(letters(bytes, 0, 12)) && !isHeic(bytes);

/** Where a video was taken, as cameras write it: +37.3349-122.0090+010.000/ */
const PLACE = /[+-]\d{2,6}(?:\.\d+)?[+-]\d{3,7}(?:\.\d+)?(?:[+-]\d+(?:\.\d+)?)?(?:CRS[\w:]{1,20})?\//g;

/** A video whose place is all zeros. It's as long as it was, since the video says by position where each of its parts is. */
export function videoWithoutPlace(bytes: Bytes): Bytes {
  for (const { 0: place, index } of new TextDecoder('latin1').decode(bytes).matchAll(PLACE)) {
    bytes.set([...place].map(sign => (/\d/.test(sign) ? '0' : sign).charCodeAt(0)), index);
  }
  return bytes;
}

/** Pictures whose notes can't be taken out here, such as a camera's raw ones, by how they start. */
// eslint-disable-next-line no-control-regex -- it's bytes, not words
const OTHER_PICTURE = /^(?:GIF8|II\*\0|MM\0\*|IIR[OS]|MMOR|IIU\0|FUJIFILM|8BPS|\0{3}\x0c(?:JXL |jP {2})|[^]{4}ftypcrx )/;
/**
 * What says in one of those, or in a video, where it was taken: the entry for it among its camera's notes, whose number 0x8825 reads as ˆ%
 * here; an editor's name for it; and what cameras write beside a film.
 */
// eslint-disable-next-line no-control-regex -- it's bytes, not words
const SAYS_WHERE = /%\u02c6[\x04\r]\0\x01\0{3}|\u02c6%\0[\x04\r]\0{3}\x01|:GPSL|:City|:Location|CMT4II\*|brob(?:Exif|xml )|loci\0{4}|(?:gpmd|djmd|rtmd|camm)\0{6}/;
/** Whether a file may still say where it was taken, though {@link videoWithoutPlace} saw it. */
export const maySayWhere = (bytes: Bytes): boolean => (OTHER_PICTURE.test(letters(bytes, 0, 12)) || isVideo(bytes)) && SAYS_WHERE.test(new TextDecoder('latin1').decode(bytes));

// eslint-disable-next-line no-control-regex -- a terminal's color codes start with one
const COLORS = /\u001b\[[\d;?]*[A-Za-z]/g;
/** Words as a chat shows them: a log's colors are codes among them, and the server takes no control characters. */
export const plain = (text: string): string => text.replace(COLORS, '').replace(/[^\P{Cc}\n\t]|\p{Cs}/gu, '');

/** This many of a file's lines go with its message. */
const LINES = 8;
/** On average, past which nobody reads them as lines: a script or data made small. */
const LONG_LINE = 400;

/** The first lines of a file that's words, and how many it has; null for any other, and for one with nothing to read there. */
export function wordsOfFile(bytes: Bytes): ChatFile['words'] | null {
  if (bytes.subarray(0, 8192).includes(0)) return null;
  let text: string;
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
  catch { return null; }
  let lines = text.endsWith('\n') ? 0 : 1;
  for (let at = text.indexOf('\n'); at >= 0; at = text.indexOf('\n', at + 1)) lines++;
  const start = plain(text.slice(0, 10 * MOST_START)).split('\n').slice(0, LINES).map(line => line.slice(0, LONG_LINE)).join('\n').slice(0, MOST_START).replace(/\p{Cs}/gu, '').trimEnd();
  return start.trim() === '' || text.length / lines > LONG_LINE ? null : { start, lines };
}

/** A file's name as the server takes it. */
export const nameOf = (name: string): string => name.replace(UNNAMEABLE, '').trim().slice(0, MOST_FILE_NAME) || 'file';
