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
import { commandParts } from './ApprovalCard';

const words = (line: string): string[][] => commandParts(line).map(part => part.filter(word => word.trim() !== ''));

it('starts each command of a line anew, with every argument in one piece', () => {
  expect(words('cd "My project" && ./mvnw -pl :jobs verify; git commit -m \'one; two && three\' || true')).toEqual([
    ['cd', '"My project"', '&&'], ['./mvnw', '-pl', ':jobs', 'verify;'], ['git', 'commit', '-m', '\'one; two && three\'', '||'], ['true']]);
  expect(words('find . -name a\\ b -exec rm {} \\; -print')).toEqual([['find', '.', '-name', 'a\\ b', '-exec', 'rm', '{}', '\\;', '-print']]);
});

it('leaves out nothing, so what is copied runs', () => {
  for (const line of ['', '  a  &&   b ', 'echo "it\'s open', 'say don\'t && go', '{"url": "https://example.com/a b"}']) expect(commandParts(line).flat().join('')).toBe(line);
});
