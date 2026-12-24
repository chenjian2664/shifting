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

/** A rule beside its runs, and those of them in a row that the user did by hand; the newest first in both. */
record CountedRule(AgentRule rule, List<RuleRun> record, List<RuleRun> inRow)
{
    CountedRule
    {
        requireNonNull(rule, "rule is null");
        record = ImmutableList.copyOf(record);
        inRow = ImmutableList.copyOf(inRow);
    }

    /** What the user did not use of its work, when that stopped it. */
    List<RuleRun> unused()
    {
        return RuleCount.unused(rule, record);
    }
}
