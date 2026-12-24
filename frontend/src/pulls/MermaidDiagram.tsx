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
import { useEffect, useState } from 'react';
import './MermaidDiagram.css';

// One after another, so one that has gone by its turn is never drawn.
let drawing = Promise.resolve();

type Diagram = { source: string; image?: string; width?: number; height?: number };

export default function MermaidDiagram({ source }: { source: string }) {
  const [diagram, setDiagram] = useState<Diagram>();

  useEffect(() => {
    let cancelled = false;
    let revision = 0;
    let drawnDark: boolean | undefined;
    const media = matchMedia('(prefers-color-scheme: dark)');
    const render = () => {
      const scheme = getComputedStyle(document.documentElement).colorScheme;
      const dark = scheme === 'dark' || (scheme !== 'light' && media.matches);
      // The root's style also carries layout variables, which Home's dock rewrites on every resize.
      if (dark === drawnDark) return;
      drawnDark = dark;
      const current = ++revision;
      drawing = drawing.then(async () => {
        if (cancelled || current !== revision) return;
        let drawn: Diagram = { source };
        try {
          const svg = await window.bridge.drawDiagram(source, dark);
          if (svg !== null) {
            const bounds = new DOMParser().parseFromString(svg, 'image/svg+xml').documentElement.getAttribute('viewBox')?.split(/\s+/).map(Number);
            // An image keeps diagram links and embedded content inert in the app renderer.
            drawn = { source, image: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`, width: bounds?.[2], height: bounds?.[3] };
          }
        }
        catch { /* It stays code. */ }
        if (!cancelled && current === revision) setDiagram(drawn);
      });
    };
    render();
    media.addEventListener('change', render);
    const observer = new MutationObserver(render);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['style'] });
    return () => { cancelled = true; observer.disconnect(); media.removeEventListener('change', render); };
  }, [source]);

  const result = diagram?.source === source ? diagram : undefined;
  return <div className="md-mermaid">
    {result?.image
      ? <img src={result.image} width={result.width} height={result.height} alt="Mermaid diagram" />
      : <div className="md-code-block">
        <span role="status">{result ? 'Unable to render diagram' : 'Rendering diagram…'}</span>
        <pre><code>{source}</code></pre>
      </div>}
  </div>;
}
