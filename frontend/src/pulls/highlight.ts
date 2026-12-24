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
import hljs from 'highlight.js/lib/common';
import java from 'highlight.js/lib/languages/java';

// highlight.js leaves Java method calls and constants plain, so a line of calls showed no color where GitHub colors both.
// Code views import highlight.js from here so this grammar is registered before their first highlight.
hljs.registerLanguage('java', api => {
  const language = java(api);
  return {
    ...language,
    contains: [
      ...language.contains ?? [],
      // Last, because the earlier mode wins a tie: declarations, `new Type(` and `return (` keep their own colors.
      { scope: 'title.function.invoke', match: /\b(?!(?:if|for|while|switch|catch|synchronized|try|return|throw|assert|yield|case|this|super)\b)[A-Za-z_$][\w$]*(?=\s*\()/, relevance: 0 },
      { scope: 'variable.constant', match: /\b[A-Z][A-Z\d_]+\b/, relevance: 0 },
    ],
  };
});

/**
 * How much is colored at once. The time it takes grows with the square of that, or its cube, and nothing else in the window moves meanwhile: a
 * message of 8,000 characters somebody made for it took nine seconds in one piece, and a longer one an hour.
 */
const PIECE = 1_000;

/**
 * Code in its language's colors, as HTML that hljs escaped; without a language it's plain, or `guess` finds one. A long text is colored a piece
 * after the other, each up to an empty line if there is one, so a comment or string that goes on past it reads as code. A line longer than a
 * piece stays plain.
 */
export function coloredCode(text: string, language: string, guess = false): string {
  let known = language !== '' && hljs.getLanguage(language) !== undefined ? language : undefined;
  if (known === undefined && guess) {
    const guessed = hljs.highlightAuto(text.slice(0, PIECE));
    if (text.length <= PIECE) return guessed.value;
    known = guessed.language;
  }
  const color = (piece: string, as = 'plaintext') => hljs.highlight(piece, { language: as, ignoreIllegals: true }).value;
  let html = '';
  for (let at = 0; at < text.length;) {
    let end = at + PIECE;
    let as = known;
    if (end < text.length) {
      const line = text.lastIndexOf('\n', end - 1);
      const empty = text.lastIndexOf('\n\n', end - 2);
      if (line < at) as = undefined;
      end = empty >= at ? empty + 2 : line >= at ? line + 1 : text.indexOf('\n', end) + 1 || text.length;
    }
    html += color(text.slice(at, end), as);
    at = end;
  }
  return html;
}

export default hljs;
