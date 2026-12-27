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
import { expect, it } from 'vitest';
import { isHeic, isVideo, maySayWhere, nameOf, plain, videoWithoutPlace, withoutNotes, wordsOfFile, type Bytes } from './fileNotes';

const text = (words: string): number[] => [...words].map(letter => letter.charCodeAt(0));
const bytes = (...parts: (string | number[])[]): Bytes => Uint8Array.from(parts.flatMap(part => typeof part === 'string' ? text(part) : part));
const decode = (all: Bytes) => new TextDecoder('latin1').decode(all);
const big = (value: number) => [value >> 24 & 255, value >> 16 & 255, value >> 8 & 255, value & 255];
const little = (value: number) => big(value).reverse();

const segment = (marker: number, ...parts: (string | number[])[]) => { const body = [...bytes(...parts)]; return [0xff, marker, body.length + 2 >> 8, body.length + 2 & 255, ...body]; };
/** An Exif note that says how the camera was held, and where, in either order of bytes. */
const exif = (turned: number, order: 'II' | 'MM') => {
  const two = (value: number) => order === 'II' ? [value & 255, value >> 8] : [value >> 8, value & 255];
  const four = (value: number) => order === 'II' ? little(value) : big(value);
  return segment(0xe1, 'Exif\0\0', order, two(42), four(8), two(2), two(0x8825), two(4), four(1), four(99), two(0x0112), two(3), four(1), two(turned), [0, 0], four(0), 'GPS 37.3349');
};
const SCAN = [0xff, 0xda, 0, 4, 1, 2, 9, 8, 0xff, 0, 7, 0xff, 0xd3, 6];
const photo = (...notes: number[][]) => bytes([0xff, 0xd8], segment(0xe0, 'JFIF\0'), ...notes, segment(0xdb, 'table'), SCAN, segment(0xc4, 'more'), SCAN, [0xff, 0xd9]);

it('takes a photo’s notes out, but how it’s turned and its colors', async () => {
  const taken = photo(exif(6, 'II'), segment(0xe1, 'http://ns.adobe.com/xap/1.0/\0<x:xmpmeta GPSLatitude>'), segment(0xe2, 'ICC_PROFILE\0colors'), segment(0xe2, 'MPF\0second'), segment(0xed, 'Photoshop 3.0'), segment(0xfe, 'by me'), segment(0xee, 'Adobe'));
  // A phone's file goes on with a second picture that has notes of its own.
  const clean = await withoutNotes(bytes([...taken], [...photo(exif(1, 'MM'))]), 'image/jpeg');
  if (clean === null) throw new Error('Expected a cleaned JPEG');
  const contents = decode(clean);
  for (const gone of ['GPS', 'xmpmeta', 'MPF', 'Photoshop', 'by me']) expect(contents).not.toContain(gone);
  for (const stays of ['JFIF', 'ICC_PROFILE\0colors', 'Adobe', 'table', 'more']) expect(contents).toContain(stays);
  expect([...clean.slice(-2)]).toEqual([0xff, 0xd9]);
  // Turned as it was: taking its notes out again changes nothing.
  expect(await withoutNotes(clean, 'image/jpeg')).toEqual(clean);
  expect([...clean.subarray(2, 38)]).toEqual([...segment(0xe1, 'Exif\0\0MM\0*', big(8), [0, 1, 0x01, 0x12, 0, 3], big(1), [0, 6, 0, 0], big(0))]);
  expect(await withoutNotes(photo(exif(1, 'MM')), 'image/jpeg')).toEqual(photo());
  // Cut off, or not what it says.
  for (const odd of [taken.slice(0, -6), taken.slice(0, 40), bytes([0xff, 0xd8, 0xff, 0xe1]), bytes([0xff, 0xd8], 'words')]) expect(await withoutNotes(odd, 'image/jpeg')).toBeNull();
});

it('takes the notes out of a PNG and a WebP', async () => {
  const chunk = (name: string, body: string) => [...big(body.length), ...text(name), ...text(body), 0, 0, 0, 0];
  const png = (...middle: number[][]) => bytes([0x89], 'PNG\r\n\x1a\n', chunk('IHDR', 'size'), ...middle, chunk('IDAT', 'picture'), chunk('IEND', ''));
  expect(await withoutNotes(bytes([...png(chunk('eXIf', 'GPS'), chunk('tEXt', 'me'), chunk('iTXt', 'xmp'), chunk('zTXt', 'z'), chunk('caBX', 'who made it'), chunk('iCCP', 'colors'))], 'after it'), 'image/png')).toEqual(png(chunk('iCCP', 'colors')));
  expect(await withoutNotes(png().slice(0, 30), 'image/png')).toBeNull();
  // Without its notes nobody would know it's turned, so it's drawn anew.
  const facts = (turned: number) => String.fromCharCode(...exif(turned, 'MM').slice(10));
  expect([await withoutNotes(png(chunk('eXIf', facts(1))), 'image/png'), await withoutNotes(png(chunk('eXIf', facts(6))), 'image/png')]).toEqual([png(), null]);

  const part = (name: string, body: number[]) => [...text(name), ...little(body.length), ...body, ...body.length % 2 ? [0] : []];
  const webp = (...parts: number[][]) => bytes('RIFF', little(4 + parts.flat().length), 'WEBP', ...parts);
  expect(await withoutNotes(webp(part('VP8X', [0b11100, 0, 0]), part('VP8 ', text('picture')), part('EXIF', text('GPS')), part('XMP ', text('xm')), part('C2PA', text('me'))), 'image/webp')).toEqual(webp(part('VP8X', [0b10000, 0, 0]), part('VP8 ', text('picture'))));
  expect(await withoutNotes(webp(part('VP8 ', text('picture')), part('EXIF', text(facts(6)))), 'image/webp')).toEqual(webp(part('VP8 ', text('picture'))));
});

it('zeroes a video’s place, and knows a video and an iPhone’s photo', () => {
  const film = () => bytes([0, 0, 0, 24], 'ftypqt  ', [0, 200, 255], 'mdat 1+1/2 ', '+37.3349-122.0090+010.000/', [0], '+3734.5-12200.9/', 'end');
  const clean = videoWithoutPlace(film());
  expect(clean).toHaveLength(film().length);
  expect(decode(clean)).toContain('mdat 1+1/2 +00.0000-000.0000+000.000/\0+0000.0-00000.0/end');
  expect([isVideo(film()), isHeic(film())]).toEqual([true, false]);
  expect([bytes([0x1a, 0x45, 0xdf, 0xa3], 'matroska'), bytes('RIFF', little(9), 'AVI LIST')].map(isVideo)).toEqual([true, true]);
  const heic = bytes([0, 0, 0, 24], 'ftypheic');
  expect([isVideo(heic), isHeic(heic), isVideo(bytes('some words here'))]).toEqual([false, true, false]);
});

it('knows a picture or a video that may still say where it was taken', () => {
  // What a camera's notes start with is all of a TIFF, and of most raw photos; one that names no place has no entry for it.
  const notes = (order: 'II' | 'MM', where: boolean) => { const all = exif(1, order).slice(10); return where ? all : all.map((byte, at) => at === 10 || at === 11 ? 1 : byte); };
  const [canon, movie] = [bytes([0, 0, 0, 24], 'ftypcrx '), bytes([0, 0, 0, 24], 'ftypmp42')];
  for (const [what, file] of Object.entries({ tiff: bytes(notes('II', true)), dng: bytes(notes('MM', true)), layered: bytes('8BPS', [0, 1], notes('MM', true)), named: bytes('8BPS<photoshop:City>'), canon: bytes([...canon], 'CMT4II*\0'),
    jxl: bytes([0, 0, 0, 12], 'JXL \r\n', [0, 0, 0, 9], 'brobExif', [1]), gif: bytes('GIF89a', [1, 0], 'XMP DataXMP<exif:GPSLatitude>'), phone: bytes([...movie], [0, 0, 0, 40], 'loci', [0, 0, 0, 0], 'where'),
    action: bytes([...movie], 'gpmd', [0, 0, 0, 0, 0, 0, 0, 1]) })) expect(maySayWhere(file), what).toBe(true);
  // Anything else may talk of places, and a kind that's cleaned has none left.
  for (const [what, file] of Object.entries({ tiff: bytes(notes('II', false)), dng: bytes(notes('MM', false)), gif: bytes('GIF89a', [1, 0], 'NETSCAPE2.0'), movie: bytes([...movie], 'moov'), code: bytes('const at = photo[":GPSLatitude"]'), png: bytes([0x89], 'PNG:GPSL') })) {
    expect(maySayWhere(file), what).toBe(false);
  }
});

it('shows a log’s first lines, and none of what isn’t words', () => {
  const log = (words: string) => wordsOfFile(new TextEncoder().encode(words));
  expect(log('\u001b[31mfailed\u001b[0m\r\n  at retry\r\n')).toEqual({ start: 'failed\n  at retry', lines: 2 });
  expect(log(Array.from({ length: 214 }, (_, index) => `try ${index + 1}`).join('\n'))).toEqual({ start: 'try 1\ntry 2\ntry 3\ntry 4\ntry 5\ntry 6\ntry 7\ntry 8', lines: 214 });
  expect(log(`${'👍'.repeat(150)}\n`.repeat(20))?.start.length).toBeLessThanOrEqual(1000);
  // A line is never cut within a sign: main takes no half of one.
  expect(log(`${'a'.repeat(399)}👍👍\nnext\n`)).toEqual({ start: `${'a'.repeat(399)}\nnext`, lines: 2 });
  for (const none of ['', ' \n\n', `{"nodes":[${'1,'.repeat(3000)}1]}`]) expect(log(none)).toBeNull();
  for (const none of [bytes('words', [0], 'more'), Uint8Array.from([0xff, 0xfe, 65, 66])]) expect(wordsOfFile(none)).toBeNull();
  expect(plain('a\u0007b\tc\n[INFO] d')).toBe('ab\tc\n[INFO] d');
});

it('names a file as the server takes it', () => {
  expect(['Screenshot 10.08.png', '../../run.sh', 'gnp.\u202eexe', 'gpj.\u200f.\u061cexe', ' \n'].map(nameOf)).toEqual(['Screenshot 10.08.png', '....run.sh', 'gnp.exe', 'gpj..exe', 'file']);
});
