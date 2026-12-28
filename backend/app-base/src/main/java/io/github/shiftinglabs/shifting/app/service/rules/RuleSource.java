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
package io.github.shiftinglabs.shifting.app.service.rules;

import io.github.shiftinglabs.shifting.core.domain.RuleRun;

import static io.github.shiftinglabs.shifting.core.domain.Checks.checkText;
import static java.util.Objects.requireNonNull;

/**
 * The rule that sent a task a message.
 *
 * @param event what the rule waits for
 * @param run the time it sent the message, with what the user made of it by now
 */
public record RuleSource(String name, RuleDefinition.Event event, RuleRun run)
{
    public RuleSource
    {
        checkText(name, "name");
        requireNonNull(event, "event is null");
        requireNonNull(run, "run is null");
    }
}
