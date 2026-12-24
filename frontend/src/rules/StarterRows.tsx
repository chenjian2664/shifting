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
import { SettingsCard, SettingsRow, Toggle } from '../settings/primitives';
import type { AgentRuleDto } from '../types';
import { ruleJob } from './ruleWords';
import '../css/settings-window.css';

/** The rules to start with, each with its switch. The page or card around them has the button that turns on what is left on. */
export default function StarterRows({ rules, off, disabled, says, onOff }: {
  rules: readonly AgentRuleDto[];
  /** The ones the user switched off, by id. */
  off: readonly string[];
  disabled?: boolean;
  says: (rule: AgentRuleDto) => string;
  onOff: (off: string[]) => void;
}) {
  return (
    <SettingsCard>
      {rules.map(rule => {
        const { icon: Icon } = ruleJob(rule);
        return <SettingsRow key={rule.id} icon={<Icon size={16} aria-hidden="true" />} title={rule.rule.name} subtitle={says(rule)}>
          <Toggle on={!off.includes(rule.id)} label={rule.rule.name} disabled={disabled} onChange={on => onOff(on ? off.filter(id => id !== rule.id) : [...off, rule.id])} />
        </SettingsRow>;
      })}
    </SettingsCard>
  );
}
