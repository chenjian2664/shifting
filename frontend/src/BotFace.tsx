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
import { Asterisk, Bot, Sparkle } from 'lucide-react';

const MARKS = { assistant: Sparkle, dev: Bot, reviewer: Asterisk, automation: Bot, bot: Bot };
export type BotName = keyof typeof MARKS;

/** The mark of a bot beside its name, or, where nothing names it, with its `label`. The model behind an agent has its own: `ProviderAvatar`. */
export default function BotFace({ who, size = 24, label }: { who: BotName; size?: number; label?: string }) {
  const Mark = MARKS[who];
  // The icon alone, no larger than 16px in the room it takes.
  return <Mark className="bot-face" data-bot={who} size={size} style={{ padding: Math.max(0, size - 16) / 2 }}
    {...label === undefined ? { 'aria-hidden': true } : { role: 'img', 'aria-label': label }} />;
}
