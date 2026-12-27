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
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { kept } from '../settings/fixtures/kept';
import { DailyLearningCard } from './DailyLearning';

const render = (cap: number, usedToday: number) => renderToStaticMarkup(<DailyLearningCard learning={kept({ cap, usedToday })} />);

describe('DailyLearningCard', () => {
  it('shows the daily cap and what today used', () => {
    const markup = render(1_000_000, 420_000);
    expect(markup).toContain('Memory learns by itself each day');
    expect(markup).toContain('From the pull requests closed the day before · 420K tokens used today');
    expect(markup).toContain('>Up to 1M<');
  });

  it('shows a number that is none of the sizes', () => {
    expect(render(750_000, 0)).toContain('>Up to 750K<');
  });

  it('says Off at 0', () => {
    const markup = render(0, 0);
    expect(markup).toContain('>Off<');
    expect(markup).not.toContain('used today');
  });
});
