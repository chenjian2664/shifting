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
import { Button } from '@shifting/ui/slate';
import { ArrowRight, Check, ChevronRight, MessageCircleQuestion, RotateCcw } from 'lucide-react';
import type { ReactNode } from 'react';
import type { GuideCue, GuideLesson, GuideMoment } from './contracts';
import GuideDiagram from './GuideDiagram';
import MaterialFrame from './MaterialFrame';
import { ideaTitle, materialVersions, sourceLabel } from './pages';
import { lastOpenIdea, type GuideEvent, type GuidePlayer } from './player';

const basis: Record<GuideCue['basis'], string> = {
  code: 'Code', author: 'Source material', 'test-source': 'Test source', example: 'Example', counterfactual: 'What if?', opinion: 'Assessment',
};

export function Citations({ lesson, ids, open }: { lesson: GuideLesson; ids: string[]; open: (id: string) => void }) {
  return <>{ids.map(id => {
    const item = lesson.evidence.find(each => each.id === id);
    return item && <button type="button" className="pg-link" key={id} title={item.path} onClick={() => open(id)}>{sourceLabel(item)}</button>;
  })}</>;
}

export function SavedAnswers({ lesson, scene, step, onAnswer }: { lesson: GuideLesson; scene: string; step: string | number; onAnswer: (id: string) => void }) {
  const answers = lesson.exchanges.filter(({ moment }) => moment.scene === scene && (moment.exerciseStep ?? moment.cue) === step);
  return <>{answers.map(exchange => <button type="button" className="pg-saved pg-link" key={exchange.id} onClick={() => onAnswer(exchange.id)}>
    <MessageCircleQuestion size={14} />Saved answer · {exchange.question}</button>)}</>;
}

type Props = {
  lesson: GuideLesson;
  player: GuidePlayer;
  voice: boolean;
  translate: (cue: GuideCue) => string | undefined;
  language: string;
  onSource: (id: string, index: number) => void;
  onAsk?: (index: number, anchor?: Pick<GuideMoment, 'selected'>, question?: string) => void;
  onIdea: (index: number, reveal?: boolean) => void;
  onPredict: (index: number, choice: string) => void;
  onRetry: (index: number) => void;
  onAnswer: (id: string) => void;
  onKeep?: (text: string) => void;
  controls: ReactNode;
  active: boolean;
  onChangeRequest?: () => void;
  onVersion: (id: string) => void;
  onControls: (event: Extract<GuideEvent, { type: 'controls' }>) => void;
};

function InteractiveExample({ player, active, versions, onVersion, onControls, onAnswer, onChangeRequest }: Pick<Props, 'player' | 'active' | 'onVersion' | 'onControls' | 'onAnswer' | 'onChangeRequest'> & {
  versions: ReturnType<typeof materialVersions>;
}) {
  const { scene, material } = player;
  const page = versions.find(item => item.id === material?.id);
  if (!page || !material) return <div><Button variant="outline" size="sm" onClick={() => onVersion(versions[versions.length - 1].id)}>Open interactive example</Button></div>;
  return <section className="pg-material" aria-label="Interactive example" tabIndex={-1}>
    <div className="pg-between pg-material__bar">
      <h3 aria-live="polite">{page.title}</h3>
      <div className="pg-by">
        {versions.length === 1 ? <span>Interactive example</span> : <select aria-label="Example version" value={page.id} onChange={event => onVersion(event.target.value)}>
          {versions.map((item, i) => <option key={item.id} value={item.id} title={item.title}>Version {i + 1}</option>)}
        </select>}
        {onChangeRequest && <Button variant="outline" size="xs" onClick={onChangeRequest}>Ask for a change</Button>}
      </div>
    </div>
    {active && <MaterialFrame key={scene.key + ':' + page.id} id={page.id} html={page.html} values={material.values}
      onChange={(values, initial) => onControls({ type: 'controls', scene: scene.key, id: page.id, values, initial })} />}
    {(onChangeRequest || page.id !== 'original') && <div className="pg-by pg-material__foot">
      {onChangeRequest && <span>Inputs are saved and shared with your questions.</span>}
      {page.id !== 'original' && <button type="button" className="pg-link" onClick={() => onAnswer(page.id)}>View question<ChevronRight /></button>}
    </div>}
  </section>;
}

/** The example and its diagram have a single playhead. Restoring a question restores both. */
export default function GuideTopic({ lesson, player, voice, translate, language, onSource, onAsk, onIdea, onPredict, onRetry, onAnswer, onKeep, controls, ...material }: Props) {
  const { scene, index, choices } = player;
  const { cues, example } = scene;
  const cue = cues[index];
  const active = example?.cases.find(item => item.cue === cue.id);
  const last = lastOpenIdea(player);
  const versions = materialVersions(scene, lesson.exchanges);
  const counts = new Map<string, number>();
  for (const { moment } of lesson.exchanges) {
    if (moment.scene === scene.key && moment.selected) counts.set(moment.selected, (counts.get(moment.selected) ?? 0) + 1);
  }
  return <>
    {versions.length > 0 ? <>
      <h2>{scene.title}</h2>
      <InteractiveExample {...material} versions={versions} player={player} onAnswer={onAnswer} />
      <div className="pg-between pg-heading"><h3>Walkthrough</h3>{controls}</div>
    </> : <div className="pg-between pg-heading">
      <h2>{scene.title}</h2>
      {controls}
    </div>}
    <div className="pg-lab">
      {example && <>
        <div className="pg-by pg-lab__cases"><span>Try a case</span>
          {example.cases.map(item => <Button key={item.cue} className="h-auto whitespace-normal" variant={active === item ? 'secondary' : 'outline'} size="sm"
            aria-pressed={active === item} onClick={() => onIdea(cues.findIndex(step => step.id === item.cue), true)}>{item.label}</Button>)}
          {active && onAsk && <button type="button" className="pg-link" onClick={() => onAsk(index, {},
            'Check this exact input and result against the evidence. Compare the closest passing and failing tests. Which assumptions differ, and what would disprove the result?')}>
            Check this case</button>}
        </div>
        {(active || index === 0) && <div className="pg-io" key={active?.cue}>
          <code>{active?.input ?? example.input}</code>
          {active && <><ArrowRight size={16} /><code aria-live="polite">
            {cue.basis === 'counterfactual' && <span className="pg-quiet">Hypothetical result<br /></span>}
            {active.result}
          </code></>}
        </div>}
      </>}
      <GuideDiagram player={player} voice={voice} counts={counts} onSelect={onAsk && (selected => onAsk(index, { selected }))} />
      <div className="pg-lab__caption">
        <div className="pg-between">
          <span className="pg-quiet">{active ? 'Illustration' : basis[cue.basis]} · {index + 1} of {cues.length}</span>
          <div className="pg-by pg-steps">{cues.slice(0, last + 1).map((item, i) =>
            <button className="pg-icon" key={item.id} type="button" aria-label={`Step ${i + 1}, ${ideaTitle(item)}`} title={ideaTitle(item)}
              aria-current={i === index ? 'step' : undefined} onClick={() => onIdea(i)}>{i + 1}</button>)}</div>
        </div>
        <p className="pg-words">{active?.why ?? translate(cue) ?? cue.caption}</p>
      </div>
    </div>
    <div className="pg-stack">{cues.slice(0, last + 1).map((item, i) => {
      const selected = i === index;
      const translated = translate(item);
      const chosen = choices.get(item.id);
      const prediction = item.predict;
      return <section className="pg-idea" key={item.id} data-idea={item.id} aria-current={selected ? 'step' : undefined}>
        <div className="pg-between">
          <button type="button" className="pg-idea__title" title="Show in diagram" onClick={() => onIdea(i)}>
            <span>{i + 1}</span>{ideaTitle(item)}</button>
          {onAsk && <Button variant="ghost" size="xs" aria-label={`Ask about ${ideaTitle(item)}`} onClick={() => onAsk(i)}><MessageCircleQuestion />Ask</Button>}
        </div>
        <p className="pg-words">{translated ? <><span lang={language}>{translated}</span><br /><span className="pg-original">{item.caption}</span></> : item.caption}</p>
        <div className="pg-by"><span>{basis[item.basis]}</span>
          <Citations lesson={lesson} ids={item.sources} open={id => onSource(id, i)} /></div>
        <SavedAnswers lesson={lesson} scene={scene.key} step={item.id} onAnswer={onAnswer} />
        {prediction && <div className="pg-question">
          {item.values.filter(value => scene.nodes.find(node => node.id === value.node)?.role !== 'output').map(value =>
            <code className="pg-given" key={value.node}>{value.text}</code>)}
          <h3>{prediction.question}</h3>
          <div className="pg-by">{prediction.choices.map(option => <Button key={option.id} type="button" className="h-auto whitespace-normal" size="sm" variant={chosen === option.id ? 'secondary' : 'outline'}
            disabled={chosen !== undefined && chosen !== option.id} aria-pressed={chosen === option.id} onClick={() => { if (!chosen) onPredict(i, option.id); }}>{option.label}</Button>)}
            {!chosen && i < cues.length - 1 && <Button size="sm" variant="ghost" onClick={() => onIdea(i + 1, true)}>Show outcome<ChevronRight /></Button>}
          </div>
          {chosen && <>
            <div className="pg-feedback" role="status">{chosen === prediction.expected ? <Check size={16} /> : <RotateCcw size={16} />}
              <p>{prediction.choices.find(option => option.id === chosen)?.feedback}</p></div>
            <div><Button variant="outline" size="xs" onClick={() => onRetry(i)}>Try again</Button></div>
          </>}
        </div>}
      </section>;
    })}</div>
    {scene.takeaway && last === cues.length - 1 && <div className="pg-part">
      <div className="pg-between"><h3>Key point</h3>
        {onKeep && !lesson.recall.includes(scene.takeaway) && <Button size="sm" variant="outline" onClick={() => onKeep(scene.takeaway ?? '')}>Add to recall</Button>}
      </div>
      <p className="pg-words">{scene.takeaway}</p>
    </div>}
  </>;
}
