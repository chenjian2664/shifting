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

/** Lets the day begin at noon here and go on from there, so today's picks find the same free time whenever this runs. */
export function startAtNoon(): void {
  const RealDate = Date;
  const ahead = new RealDate().setHours(12, 0, 0, 0) - RealDate.now();
  globalThis.Date = class extends RealDate {
    constructor(...parts: unknown[]) { super(...(parts.length === 0 ? [RealDate.now() + ahead] : parts) as [number]); }
    static now() { return RealDate.now() + ahead; }
  } as DateConstructor;
}
