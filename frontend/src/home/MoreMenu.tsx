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
import { Ellipsis } from 'lucide-react';
import { Button } from '@shifting/ui/slate';
import { ChoiceMenu } from './AttentionList';

/** `run` gets where the menu's button is, for a choice that opens something beside it. */
export type MoreChoice = { id: string; label: string; icon: ReactNode; hint: string; run: (anchor?: DOMRect) => void; disabled?: boolean; /** It is on its way, which its button waits for. */ pending?: boolean };

/** What else a card can do, behind its "…", such as a queue card's Not interested, which keeps it out for a year. */
export function MoreMenu({ options, sign }: {
  options: MoreChoice[];
  /** How something picked here is going, over the button's dots. */
  sign?: ReactNode;
}) {
  // While it is open no choice joins it, which would move the others under the pointer; what they say and whether they are off stays current.
  const [menu, setMenu] = useState<{ anchor: DOMRect; ids: string[] } | null>(null);
  return <>
    <Button variant="ghost" size="icon-sm" type="button" className="upfront-button is-icon" aria-label="More" title="More" aria-haspopup="menu" aria-expanded={menu !== null}
      onClick={event => setMenu(menu === null ? { anchor: event.currentTarget.getBoundingClientRect(), ids: options.map(option => option.id) } : null)}>{sign}<Ellipsis size={16} aria-hidden="true" /></Button>
    {menu !== null && <ChoiceMenu anchor={menu.anchor} label="More" options={options.filter(option => menu.ids.includes(option.id))} hint={option => option.hint}
      onPick={option => { setMenu(null); option.run(menu.anchor); }} onClose={() => setMenu(null)} />}
  </>;
}
