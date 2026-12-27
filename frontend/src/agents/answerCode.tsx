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
import { Fragment, type CSSProperties, type ReactNode } from 'react';
import CopyLinkButton from '@shifting/ui/CopyLinkButton';
import { coloredCode } from '../pulls/highlight';

/** What highlight.js writes for the characters HTML keeps for itself. */
const ENTITIES: Record<string, string> = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#x27;': '\'' };
/** As wide as the style sheet draws one. */
const TAB = 4;
/** A deep line keeps room for its words. */
const DEEPEST = 24;
/** Where a line may wrap besides its spaces: after an opening bracket and before the next call of a chain, so no name is cut in two. */
const WRAPS = /(?<=\()(?=[^)\s])|(?<=\))(?=\.)/;

/** How far a line that wraps goes on to the right of the pane: a bit further than it starts. After tabs it is a tab, or their stops would not fit. */
export function hang(line: string): number {
  const indent = /^\s*/.exec(line)?.[0] ?? '';
  return Math.min(indent.replace(/\t/g, ' '.repeat(TAB)).length, DEEPEST) + (indent.includes('\t') ? TAB : 2);
}

/**
 * Colored markup as elements, line by line, each with the break that ends it, so a copy is the code to the letter. They are real elements, because
 * a discussion marks its passage in them.
 */
function lines(html: string): ReactNode[][] {
  const rows: ReactNode[][] = [[]], within: string[] = [];
  let before = '';
  for (const [, opens, closes, text] of html.matchAll(/<span class="([^"]*)">|(<\/span>)|([^<]+)/g)) {
    if (opens !== undefined) within.push(opens);
    else if (closes !== undefined) within.pop();
    else for (const part of text.replace(/&(?:amp|lt|gt|quot|#x27);/g, entity => ENTITIES[entity]).split(/(?<=\n)/)) {
      const row = rows[rows.length - 1];
      // A place to wrap can lie between two colors.
      const pieces = (before + part).split(WRAPS).map((piece, at) => at === 0 ? piece.slice(before.length) : <Fragment key={at}><wbr />{piece}</Fragment>);
      row.push(<span className={within.at(-1)} key={row.length}>{pieces}</span>);
      before = part.slice(-1);
      if (before === '\n') rows.push([]);
    }
  }
  return rows;
}

/** Code an agent shows, in its language's colors, once it is all there: what is still being written changes with every word. */
export function answerCode(text: string, language: string, key: number, finished: boolean): ReactNode {
  const source = text.split('\n');
  return <div className="agt-codebox" key={key}>
    <pre className="agt-code hljs">{(finished ? colored(text, language.toLowerCase()) : source.map((line, index) => [index < source.length - 1 ? `${line}\n` : line])).map((row, index) =>
      <span className="agt-code__line" key={index} style={{ '--hang': `${hang(source[index])}ch` } as CSSProperties}>{row}</span>)}</pre>
    <CopyLinkButton value={text} label="code" />
  </div>;
}

// ponytail: an answer is drawn again with every word that comes, so its finished blocks keep their colors. All are let go of at once.
const kept = new Map<string, ReactNode[][]>();
function colored(text: string, language: string): ReactNode[][] {
  const name = `${language}\n${text}`, rows = kept.get(name) ?? lines(coloredCode(text, language));
  if (kept.size > 200) kept.clear();
  kept.set(name, rows);
  return rows;
}
