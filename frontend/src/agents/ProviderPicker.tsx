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
import { CircleCheck, CircleX } from 'lucide-react';
import React, { useId, useState } from 'react';
import { Chevron } from '../Chevron';
import { ProviderIcon } from './ProviderIcon';
import { isDeepSeekKeyLane, laneLabel, providerAvailable, providerRemedy, providerStatusLabel } from '../settings/model';
import type { ModelProviderDto } from '../types';
import { useMenu } from '@shifting/ui/useMenu';

/** Provider/account choice shared by task creation and configurable conversations. */
export function ProviderPicker({ providers, selectedId, onSelect, onOpenSettings, disabled = false }: {
  providers: ModelProviderDto[];
  disabled?: boolean;
  selectedId: string;
  onSelect: (laneId: string) => void;
  onOpenSettings?: (laneId: string) => void;
}): React.JSX.Element {
  const [open, setOpen] = useState(false);
  const menu = useMenu(() => setOpen(false), true);
  const cardId = useId();
  const selected = providers.find((provider) => provider.id === selectedId);
  const label = selected?.label ?? (selectedId === '' ? 'Select provider' : laneLabel(selectedId));

  return (
    <div className="agt-picker agt-provider-picker" onMouseDown={(event) => event.stopPropagation()}>
      <button
        type="button"
        className="agt-compose__chip"
        aria-label={`Provider: ${label}`}
        title={label}
        disabled={disabled}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? cardId : undefined}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown') {
            event.preventDefault();
            setOpen(true);
          }
        }}
        onClick={() => setOpen((value) => !value)}
      >
        <ProviderIcon id={selectedId} size={14} /><span className="agt-compose__word is-last">{label}</span><Chevron open size={12} />
      </button>
      {open && (
        <div
          ref={menu}
          id={cardId}
          className="agt-picker__card agt-provider-picker__card slate-menu"
          data-soft="menu"
          role="dialog"
          aria-label="Choose an agent provider"
        >
          <div className="slate-menu__heading">Provider</div>
          {providers.map((provider) => {
            const available = providerAvailable(provider.readiness);
            const status = providerStatusLabel(provider.readiness, false, provider.id);
            const StatusIcon = available ? CircleCheck : CircleX;
            const remedy = providerRemedy(provider.readiness, provider.id);
            return (
              <div className={`agt-provider-picker__row${available ? '' : ' is-unavailable'}`} key={provider.id}>
                <button
                  type="button"
                  className="slate-menu__item"
                  aria-pressed={provider.id === selectedId}
                  disabled={!available}
                  onClick={() => {
                    onSelect(provider.id);
                    setOpen(false);
                  }}
                >
                  <ProviderIcon id={provider.id} size={16} />
                  <span className="slate-menu__label">{provider.label || laneLabel(provider.id)}</span>
                  <StatusIcon className={`agt-provider-picker__status${available ? ' is-ok' : ' is-danger'}`} size={16} role="img" aria-label={status.label} data-tip={status.label} />
                </button>
                {!available && (
                  <div className="agt-provider-picker__remedy">
                    <span>{remedy.title}. {remedy.detail}</span>
                    {onOpenSettings !== undefined && (
                      <Button variant="outline" size="sm"
                        type="button"
                        className="agt-action"
                        onClick={() => {
                          setOpen(false);
                          onOpenSettings(provider.id);
                        }}
                      >
                        Open {isDeepSeekKeyLane(provider.id) ? 'Models' : 'workspace'} settings
                      </Button>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
