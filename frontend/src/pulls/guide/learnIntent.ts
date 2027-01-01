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
const command = /^\/learn(?=\s|$)/i;
const polite = /^(?:(?:can|could|would|will) you )?(?:please[ ,]+)?/i;
const request = /^(?:teach me|help me (?:learn|understand|get up to speed)|walk me through|guide me (?:through|on|to learn)|get me up to speed)\b/i;
const lesson = /^(?:start|give me|create|build|i want|i['’]d like)(?: an?)? (?:guided |interactive )?(?:lesson|tutorial|walkthrough)\b/i;
const learner = /^(?:i (?:want|need|would like) to|i['’]d (?:like|love) to|let['’]s) (?:learn|understand|start learning|get up to speed)\b/i;
const explanation = /^(?:explain|show me)\b.*\b(?:from scratch|from (?:the )?(?:basics|first principles)|step[ -]by[ -]step|like i['’]m (?:new|a beginner))\b/i;
const chinese = /^(?:请|能否|可以|能不能)?(?:你)?(?:教我|带我(?:学习|了解|理解|看懂)|帮我(?:学习|理解|看懂)|给我讲解|我想(?:要)?学习|我想学|我想了解|怎么学习)/;

/** Only the learner's own request can start a lesson. Quoted examples and ordinary questions stay in chat. */
export function learnIntent(text: string): string | null {
  const goal = text.trim();
  if (command.test(goal)) return goal.replace(command, '').trim();
  if (!goal || /^[/@>"“'\x60]/.test(goal)) return null;
  const opening = goal.split(/\n\s*\n|\n\s*[\x60>]/, 1)[0].replace(/\s+/g, ' ');
  const clauses = opening.split(/[.!?]\s+|[。！？]\s*/);
  for (const sentence of clauses) {
    const words = sentence.trim().replace(/^(?:before |to |as |i['’]m |i am |i know |i only know )[^,]+,\s*/i, '').replace(polite, '');
    if (request.test(words) || lesson.test(words) || learner.test(words) || explanation.test(words) || chinese.test(words)) return goal;
  }
  return null;
}
