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
import assistant from './bots/assistant.svg';
import automation from './bots/automation.svg';
import bot from './bots/bot.svg';
import dev from './bots/dev.svg';
import reviewer from './bots/reviewer.svg';

/** `bot` is any other: one on GitHub that has no picture of its own. */
const FACES = { assistant, dev, reviewer, automation, bot };
export type BotName = keyof typeof FACES;

/** The face of a bot beside its name, or, where nothing names it, with its `label`. The same in light and dark. */
export default function BotFace({ who, size = 24, label = '', className }: { who: BotName; size?: number; label?: string; className?: string }) {
  return <img className={['bot-face', className].filter(Boolean).join(' ')} data-bot={who} src={FACES[who]} width={size} height={size} alt={label} title={label === '' ? undefined : label} draggable={false} />;
}
