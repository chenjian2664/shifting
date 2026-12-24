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
import { afterEach, describe, expect, it, vi } from 'vitest';
import hljs, { coloredCode } from './highlight';

const java = (code: string) => hljs.highlight(code, { language: 'java', ignoreIllegals: true }).value;

describe('Java highlighting', () => {
  it('colors method calls and constants as GitHub does', () => {
    const html = java('assertThat(factory.create(ID, Map.of(PREFIX_KEY + "a")));');
    for (const call of ['assertThat', 'create', 'of']) expect(html).toContain(`<span class="hljs-title function_ invoke__">${call}</span>`);
    expect(html).toContain('<span class="hljs-variable constant_">PREFIX_KEY</span>');
    expect(html).toContain('<span class="hljs-variable constant_">ID</span>');
    expect(html).toContain('<span class="hljs-string">&quot;a&quot;</span>');
  });

  it('keeps keywords, declarations and constructors in their own colors', () => {
    const html = java('if (x) { for (int i = 0; i < n; i++) try (var r = open()) { this(1); return (y); } catch (E e) { throw new Failure(e); } }');
    for (const keyword of ['if', 'for', 'try', 'return', 'catch', 'throw', 'new']) expect(html).toContain(`<span class="hljs-keyword">${keyword}</span>`);
    expect(html).toContain('<span class="hljs-built_in">this</span>');
    expect(html).toContain('<span class="hljs-title class_">Failure</span>');
    expect(java('public void run(String a) {}')).toContain('<span class="hljs-title function_">run</span>');
  });
});

describe('coloring a whole text', () => {
  afterEach(() => { vi.restoreAllMocks(); });

  const read = (html: string) => html.replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#x27;/g, "'");

  it('never colors much at once, as the time grows with its square or cube', () => {
    const colored = vi.spyOn(hljs, 'highlight');
    const guessed = vi.spyOn(hljs, 'highlightAuto');
    const texts = ['[]('.repeat(3_000), '[](\n'.repeat(3_000), `${'a'.repeat(1_500)}\nint a = 1;\n`.repeat(5), 'int a = 1;\n\nint b = 2;\n'.repeat(500), '\n'.repeat(3_000), 'a'.repeat(1_000) + '\n', '\n\n'];
    for (const text of texts) {
      for (const [language, guess] of [['markdown', false], ['java', false], ['', true], ['', false]] as const) expect(read(coloredCode(text, language, guess))).toBe(text);
    }
    for (const [code, options] of colored.mock.calls) {
      if ((options as unknown as { language: string }).language !== 'plaintext') expect(code.length).toBeLessThanOrEqual(1_000);
    }
    for (const [code] of guessed.mock.calls) expect(code.length).toBeLessThanOrEqual(1_000);
  });

  it('colors a long text all the way, and reads a comment whole when an empty line stands before it', () => {
    const method = '/*\n * One.\n */\nprivate int one() { return 1; }\n\n';
    const html = coloredCode(method.repeat(100), 'java');
    expect(html.match(/<span class="hljs-comment">/g)).toHaveLength(100);
    expect(html.match(/<span class="hljs-keyword">return<\/span>/g)).toHaveLength(100);
    expect(coloredCode(method.repeat(100), '', true).match(/<span class="hljs-comment">/g)).toHaveLength(100);
    expect(coloredCode(method, '')).not.toContain('<span');
  });
});
