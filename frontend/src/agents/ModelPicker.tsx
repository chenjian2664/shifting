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

import { Check, Zap } from 'lucide-react';
import React, { useId, useState } from 'react';
import { Chevron } from '../Chevron';
import { displayModelName, effortLabel } from '../settings/model';
import type { ModelOptionDto } from '../types';
import { useMenu } from '@shifting/ui/useMenu';

type PickerView = 'menu' | 'models' | 'effort';

/**
 * The composer's model control: the chip opens a floating card with two rows, Model and Effort,
 * each opening the list it names under a heading, with the current choice checked. Choosing
 * returns to the rows; the chip opens straight onto the model list while nothing is chosen.
 */
export function ModelPicker({ models, selectedModel, selectedEffort, selectedServiceTier = null, provider = '', disabled = false, ariaLabel, onSelect }: {
  models: ModelOptionDto[];
  selectedModel: string;
  selectedEffort?: string;
  selectedServiceTier?: string | null;
  provider?: string;
  disabled?: boolean;
  ariaLabel: string;
  onSelect: (model: string, effort: string | null, serviceTier: string | null) => void;
}): React.JSX.Element {
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<PickerView>('menu');
  const current = models.find((model) => model.id === selectedModel);
  const fastTier = current?.serviceTiers?.find((tier) => tier.name.toLowerCase() === 'fast');
  const fast = fastTier !== undefined && selectedServiceTier === fastTier.id;
  const menu = useMenu(() => setOpen(false), true);
  const cardId = useId();

  return (
    <div className="agt-picker" onMouseDown={(event) => event.stopPropagation()}>
      {fastTier !== undefined && (
        <button
          type="button"
          className="agt-compose__chip is-icon agt-fast-mode"
          aria-label="Fast mode"
          aria-pressed={fast}
          title={`Fast mode ${fast ? 'on' : 'off'}${fastTier.description === '' ? '' : ` — ${fastTier.description}`}`}
          disabled={disabled}
          onClick={() => onSelect(selectedModel, selectedEffort ?? null, fast ? null : fastTier.id)}
        >
          <Zap size={16} aria-hidden="true" />
        </button>
      )}
      <button
        type="button"
        className="agt-compose__chip agt-picker__chip"
        aria-label={ariaLabel}
        aria-haspopup={current === undefined ? 'listbox' : 'menu'}
        aria-expanded={open}
        aria-controls={open ? cardId : undefined}
        disabled={disabled}
        onKeyDown={(event) => {
          if (event.key !== 'ArrowDown') return;
          event.preventDefault();
          setView(current === undefined ? 'models' : 'menu');
          setOpen(true);
        }}
        onClick={() => {
          setView(current === undefined ? 'models' : 'menu');
          setOpen((value) => !value);
        }}
      >
        {current === undefined ? 'Select model' : displayModelName(current.name)}
        {current !== undefined && selectedEffort !== undefined && (
          <span className="agt-picker__effort">{effortLabel(selectedEffort)}</span>
        )}
        <Chevron open size={12} />
      </button>
      {open && (
        <ModelPickerCard
          ref={menu}
          view={view}
          models={models}
          provider={provider}
          selectedModel={selectedModel}
          selectedEffort={selectedEffort}
          selectedServiceTier={selectedServiceTier}
          cardId={cardId}
          onSelect={onSelect}
          onView={setView}
        />
      )}
    </div>
  );
}

/** The floating card itself, one of three views; split out so each view can be rendered on its own. */
export function ModelPickerCard({ ref, view, models, provider = '', selectedModel, selectedEffort, selectedServiceTier = null, cardId, onSelect, onView }: {
  ref?: React.Ref<HTMLDivElement>;
  view: PickerView;
  models: ModelOptionDto[];
  provider?: string;
  selectedModel: string;
  selectedEffort?: string;
  selectedServiceTier?: string | null;
  cardId?: string;
  onSelect: (model: string, effort: string | null, serviceTier: string | null) => void;
  onView: (view: PickerView) => void;
}): React.JSX.Element {
  const current = models.find((model) => model.id === selectedModel);
  const card = { ref, id: cardId, className: 'agt-picker__card slate-menu', 'data-soft': 'menu' };
  if (view === 'models' || current === undefined) {
    return (
      <div {...card} role="listbox" aria-label="Models">
        {provider !== '' && <div className="slate-menu__heading">{provider}</div>}
        {models.map((model) => (
          <button
            type="button"
            role="option"
            key={model.id}
            className="slate-menu__item"
            aria-selected={model.id === selectedModel}
            onClick={() => {
              // A change of model keeps the effort when the new model offers it, else takes its default.
              onSelect(
                model.id,
                selectedEffort !== undefined && model.efforts.includes(selectedEffort) ? selectedEffort : model.defaultEffort ?? null,
                selectedServiceTier !== null && model.serviceTiers?.some((tier) => tier.id === selectedServiceTier) ? selectedServiceTier : null,
              );
              onView('menu');
            }}
          >
            <span className="slate-menu__label">{displayModelName(model.name)}</span>
            <span className="slate-menu__check">{model.id === selectedModel && <Check aria-hidden="true" />}</span>
          </button>
        ))}
      </div>
    );
  }
  if (view === 'effort') {
    return (
      <div {...card} role="listbox" aria-label={`Effort for ${displayModelName(current.name)}`}>
        <div className="slate-menu__heading">Effort</div>
        {current.efforts.map((effort) => (
          <button
            type="button"
            role="option"
            key={effort}
            className="slate-menu__item"
            aria-selected={effort === selectedEffort}
            onClick={() => {
              onSelect(current.id, effort, selectedServiceTier);
              onView('menu');
            }}
          >
            <span className="slate-menu__label">{effortLabel(effort)}</span>
            <span className="slate-menu__check">{effort === selectedEffort && <Check aria-hidden="true" />}</span>
          </button>
        ))}
        {current.efforts.length === 0 && <div className="slate-menu__about">This model has no effort setting.</div>}
      </div>
    );
  }
  return (
    <div {...card} role="menu" aria-label="Model and effort">
      <button type="button" role="menuitem" className="slate-menu__item" onClick={() => onView('models')}>
        <span className="slate-menu__label">Model</span>
        <span className="slate-menu__note">{displayModelName(current.name)}</span>
        <Chevron size={12} />
      </button>
      <button type="button" role="menuitem" className="slate-menu__item" disabled={current.efforts.length === 0} onClick={() => onView('effort')}>
        <span className="slate-menu__label">Effort</span>
        <span className="slate-menu__note">{selectedEffort === undefined ? 'None' : effortLabel(selectedEffort)}</span>
        <Chevron size={12} />
      </button>
    </div>
  );
}
