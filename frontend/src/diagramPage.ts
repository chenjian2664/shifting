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
import mermaid from 'mermaid';

// Agents write ';' in sequence-diagram messages and notes, where Mermaid reads it as the end of a statement.
const escapeSequenceSemicolons = (source: string) => /^\s*sequenceDiagram\b/m.test(source)
  ? source.replace(/^([^:\n]*:)(.*)$/gm, (_, head: string, text: string) => head + text.replaceAll(';', '#59;'))
  : source;

/** Draws one diagram for the main process's `Diagrams`, which calls it here: its SVG, or null when the source has a mistake. */
async function drawDiagram(source: string, dark: boolean): Promise<string | null> {
  // Mermaid wraps an HTML label only when its measured width equals the limit exactly, which page zoom
  // breaks and clips long labels; SVG text labels wrap by their measured length instead.
  mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', suppressErrorRendering: true, htmlLabels: false, theme: dark ? 'dark' : 'neutral' });
  for (const text of new Set([source, escapeSequenceSemicolons(source)])) {
    const host = document.createElement('div');
    host.style.cssText = 'position: fixed; top: 0; left: 0;';
    document.body.append(host);
    try { return (await mermaid.render('diagram', text, host)).svg; }
    catch { /* The next text, or none. */ }
    finally { host.remove(); }
  }
  return null;
}

Object.assign(window, { drawDiagram });
