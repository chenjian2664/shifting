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
import CopyLinkButton from '@shifting/ui/CopyLinkButton';
import { Button } from '@shifting/ui/slate';
import { ArrowDown, CodeXml, MessageCircleQuestion, RotateCcw } from 'lucide-react';
import { memo } from 'react';
import { codeLanguage } from '../CodeExcerpt';
import { coloredCode } from '../highlight';
import type { GuideLesson, GuideWorkshop } from './contracts';
import { Citations, SavedAnswers } from './GuideTopic';
import { sourceLabel } from './pages';

type Props = {
  lesson: GuideLesson;
  scene: string;
  workshop: GuideWorkshop;
  revealed: number;
  reveal: (count: number) => void;
  open: (source: string, step: number) => void;
  ask?: (source: string, step: number, question: string) => void;
  onAnswer: (id: string) => void;
};

// The diagram's playback clock can render this topic on every frame. Highlight each suggestion only when it changes.
const Snippet = memo(function Snippet({ code, path }: { code: string; path: string | null }) {
  const html = coloredCode(code, codeLanguage(path) ?? '');
  return <pre><code className="hljs" dangerouslySetInnerHTML={{ __html: html }} /></pre>;
});

export default function GuideExercise({ lesson, scene, workshop, revealed, reveal, open, ask, onAnswer }: Props) {
  const { task, testSource, test, before, steps, verify } = workshop;
  const complete = revealed > steps.length;
  const section = (step: number, { source, code, change }: GuideWorkshop['steps'][number]) => {
    const title = step ? `Change ${step} of ${steps.length}` : 'Write the test';
    const question = step ? `Walk me through implementation step ${step} of the coding exercise. Why does the test need this change?`
      : 'Walk me through the exercise test. Why should it fail before the change?';
    const item = lesson.evidence.find(entry => entry.id === source);
    return <section className={`pg-stack pg-workshop__${step ? 'step' : 'test'}`} key={step} data-exercise-step={step} aria-label={title} tabIndex={-1}>
      <div className="pg-between">
        <strong>{title}</strong>
        <div className="pg-by">
          <CopyLinkButton label={step ? `change ${step}` : 'test'} value={code} />
          {ask && <Button type="button" className="pg-workshop__ask" variant="ghost" size="xs" aria-label={`Ask about ${step ? title.toLowerCase() : 'the test'}`}
            onClick={() => ask(source, step, question + (item ? ` Use ${sourceLabel(item)} as a reference.` : ''))}><MessageCircleQuestion />Ask</Button>}
        </div>
      </div>
      {step > 0 && <p className="pg-words">{change}</p>}
      <div className="pg-by">Reference<Citations lesson={lesson} ids={[source]} open={id => open(id, step)} /></div>
      <Snippet code={code} path={item?.path ?? null} />
      {step === 0 && <p className="pg-words"><strong>Expected failure</strong> · {change}</p>}
      <SavedAnswers lesson={lesson} scene={scene} step={step} onAnswer={onAnswer} />
    </section>;
  };
  return <section className="pg-part pg-workshop" tabIndex={-1} aria-label="Coding exercise">
    <div className="pg-between">
      <h3><CodeXml size={16} />Coding exercise</h3>
      {revealed > 0 && <Button type="button" size="xs" variant="ghost" onClick={() => reveal(0)}><RotateCcw />Start over</Button>}
    </div>
    <p className="pg-words">{task}</p>
    <p className="pg-quiet pg-note">Try it in your checkout. Shifting shows suggested code and does not change files or run tests here.</p>
    {section(0, { source: testSource, code: test, change: before })}
    {steps.slice(0, revealed).map((step, index) => section(index + 1, step))}
    {complete ? <section className="pg-stack pg-workshop__verify" data-exercise-step={revealed} aria-label="Verify your change" tabIndex={-1}>
      <div className="pg-between"><strong>Verify your change</strong>
        {ask && <Button type="button" className="pg-workshop__ask" variant="ghost" size="xs" aria-label="Ask about verification"
          onClick={() => ask(testSource, steps.length + 1, 'How can I verify my solution to this exercise, including a control that should stay unchanged?')}><MessageCircleQuestion />Ask</Button>}
      </div>
      <p className="pg-words">{verify}</p>
      <SavedAnswers lesson={lesson} scene={scene} step={steps.length + 1} onAnswer={onAnswer} />
    </section> : <div>
      <Button type="button" className="pg-workshop__next" variant="outline" size="sm" onClick={() => reveal(revealed + 1)}>
        {revealed === steps.length ? 'Show how to verify' : `Show change ${revealed + 1} of ${steps.length}`}<ArrowDown />
      </Button>
    </div>}
  </section>;
}
