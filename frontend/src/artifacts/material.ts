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
/** This validation also runs inside the trusted reader before anything from a sandbox reaches main. */
export function materialValues(value: unknown): Record<string, string> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const entries = Object.entries(value as Record<string, unknown>).filter((item): item is [string, string] =>
    /^[a-zA-Z][a-zA-Z0-9_-]{0,39}$/.test(item[0]) && typeof item[1] === 'string');
  return Object.fromEntries(entries.slice(0, 16).map(([name, text]) => [name, text.slice(0, 200)]));
}

export function materialReader(): string {
  return `<!doctype html><style>html{scrollbar-width:none}body{margin:0;height:calc(100vh + 2048px)}
    iframe{position:fixed;inset:0;border:0;width:100vw;height:100vh}</style>
    <iframe title="Interactive lesson" sandbox="allow-scripts" src="page/"></iframe>
    <script>(${readControls.toString()})(${materialValues.toString()})</script>`;
}

export function materialPage(html: string, values: unknown): string {
  const data = JSON.stringify(materialValues(values)).replaceAll('<', '\\u003c');
  return `${html}<script>(${watchControls.toString()})(${data}, ${materialValues.toString()})</script>`;
}

// These functions are serialized. The parent never executes a string or reads a property from the child document.
function readControls(sanitize: typeof materialValues): void {
  const frame = document.querySelector('iframe');
  let revision = 0;
  // Chromium chains unused scroll from the iframe into this reader. Pass it on to the lesson under the native view.
  const middle = 1024;
  scrollTo(0, middle);
  window.addEventListener('scroll', () => {
    const delta = scrollY - middle;
    if (delta === 0) return;
    scrollTo(0, middle);
    document.title = 'scroll-' + ++revision + ':' + delta;
  });
  window.addEventListener('message', (event: MessageEvent<unknown>) => {
    if (event.source !== frame?.contentWindow || !event.data || typeof event.data !== 'object') return;
    const message = event.data as Record<string, unknown>;
    if (message.type === 'lesson-height' && typeof message.height === 'number' && Number.isFinite(message.height)) {
      document.title = 'height:' + Math.min(800, Math.max(160, Math.ceil(message.height)));
      return;
    }
    if (message.type !== 'lesson-controls') return;
    const values = JSON.stringify(sanitize(message.values));
    if (document.body.dataset.values === values) return;
    // Titles can truncate or normalize user-entered text. Use one only to signal the change.
    document.body.dataset.values = values;
    document.title = 'lesson-' + ++revision;
  });
}

function watchControls(saved: Record<string, string>, sanitize: typeof materialValues): void {
  const controls = () => [...document.querySelectorAll<HTMLInputElement | HTMLSelectElement>('input[name],select[name]')]
    .filter(input => ['checkbox', 'radio', 'select-one', 'number', 'range', 'text'].includes(input.type));
  const report = () => {
    const values = Object.fromEntries(controls().filter(input => input.type !== 'radio' || (input as HTMLInputElement).checked)
      .map(input => [input.name, input.type === 'checkbox' ? String((input as HTMLInputElement).checked) : input.value]));
    parent.postMessage({ type: 'lesson-controls', values: sanitize(values) }, '*');
  };
  window.addEventListener('load', () => {
    new ResizeObserver(() => {
      const body = document.body.getBoundingClientRect();
      const height = body.bottom + scrollY + parseFloat(getComputedStyle(document.body).marginBottom);
      parent.postMessage({ type: 'lesson-height', height }, '*');
    }).observe(document.body);
    const restored = controls().filter(input => Object.hasOwn(saved, input.name));
    for (const input of restored) {
      const value = saved[input.name];
      if (input instanceof HTMLInputElement && input.type === 'checkbox') input.checked = value === 'true';
      else if (input instanceof HTMLInputElement && input.type === 'radio') input.checked = value === input.value;
      else input.value = value;
    }
    // Restore the whole example before asking its own scripts to recompute any dependent diagrams.
    for (const input of restored) {
      if (input.type === 'radio' && !(input as HTMLInputElement).checked) continue;
      for (const type of ['input', 'change']) input.dispatchEvent(new Event(type, { bubbles: true }));
    }
    report();
    let pending = false;
    const schedule = () => {
      if (pending) return;
      pending = true;
      setTimeout(() => { pending = false; report(); }, 0);
    };
    for (const type of ['input', 'change', 'click', 'reset']) document.addEventListener(type, schedule, true);
  });
}
