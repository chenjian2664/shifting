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
import { useState, type ReactNode } from 'react';
import { Undo2 } from 'lucide-react';
import { Button, WaitMark, WaitSeconds } from '@shifting/ui/slate';
import { HOLD_MS, type Acting } from './hold';
import '../css/hold-sign.css';

/** Takes an action back while it waits. It is dim for its first moment, when a second press still means the button it came from. */
export function UndoButton({ acting: { at, onUndo }, small = false }: { acting: Acting; /** At the end of a line that stays as tall as its words. */ small?: boolean }) {
  const [delay] = useState(() => at - Date.now());
  return <Button variant="secondary" size={small ? 'xs' : 'sm'} type="button" className="hold-undo" title="Take it back before anything happens" style={{ animationDelay: `${delay}ms` }} onClick={onUndo}>
    <Undo2 className="size-3.5" aria-hidden="true" />Undo</Button>;
}

/**
 * An action that waits, runs or has just run, the same wherever it shows: its mark, what it does, then the seconds left and Undo, which go once it
 * runs.
 */
export function HoldSign({ acting, small, item = '', children = acting.label }: {
  acting: Acting;
  small?: boolean;
  /** What it is about, where the place itself does not say so, such as "mirror #503". */
  item?: string;
  children?: ReactNode;
}) {
  const { phase, at } = acting;
  return <>
    <WaitMark phase={phase} since={at} ms={HOLD_MS} />
    <span className="hold-sign__words">{children}</span>
    {item !== '' && <span className="hold-sign__item">{item}</span>}
    <span className="hold-sign__back" inert={phase !== 'held'}><span><WaitSeconds since={at} ms={HOLD_MS} /><UndoButton key={at} acting={acting} small={small} /></span></span>
  </>;
}

/** "mirror #503" for the short key "mirror#503". */
export const spaced = (key: string): string => key.replace(/(?<=\S)#(?=\d+$)/, ' #');

/** After the agent's name: when it gets the user's answer, that it is on its way, and that it is there. The seconds follow the first. */
export const answerWords = ({ phase }: Acting): string => phase === 'held' ? 'gets your answer in' : phase === 'running' ? 'is getting your answer' : 'has your answer';
