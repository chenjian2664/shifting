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

import com.google.common.collect.ImmutableList;
import io.github.shiftinglabs.shifting.core.domain.RuleRun;

import java.util.List;

import static java.util.Objects.requireNonNull;

/**
 * What Shifting asks the user about a rule.
 *
 * @param step what a yes does
 * @param cases the times it is asked on, newest first; none for a rule to start with
 */
public record RuleAsk(AgentRuleView rule, Step step, List<RuleRun> cases)
{
    public RuleAsk
    {
        requireNonNull(rule, "rule is null");
        requireNonNull(step, "step is null");
        cases = ImmutableList.copyOf(cases);
    }

    public enum Step
    {
        /** The rule is one to start with, or the user did its job by hand often enough in a row: whether Shifting does it from now on. */
        TURN_ON,
        /** The user sent what it prepared as it was often enough in a row, so it is asked whether Shifting pushes it from now on, with its replies. */
        PUSH,
        /** The user did not use the last things it prepared, so it stopped, and is asked whether it goes on as it was. */
        KEEP
    }
}
