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
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { compile } from '@tailwindcss/node';
import { Scanner } from '@tailwindcss/oxide';
import type { GlobalSetupContext } from 'vitest/node';

declare module 'vitest' {
  interface ProvidedContext {
    browserStyles: string;
  }
}

/** Vitest isolates each test file. Scan the app once and share only the compiled CSS across workers. */
export default async function setup({ provide }: GlobalSetupContext): Promise<void> {
  const base = join(__dirname, '../css');
  const compiler = await compile(await readFile(join(base, 'tailwind.css'), 'utf8'), { base, onDependency: () => {} });
  provide('browserStyles', compiler.build(new Scanner({ sources: compiler.sources }).scan()));
}
