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
package io.github.shiftinglabs.shifting.agent.core;

import com.google.common.collect.ImmutableList;
import io.github.shiftinglabs.shifting.core.domain.WorkRef;

import java.util.List;

import static com.google.common.base.Preconditions.checkArgument;

/**
 * What Shifting put before a turn's message, as the task's page shows it. The agent got the same things as text. It is a copy of that
 * moment: a ticket that changes later does not change it.
 *
 * @param from what the work started from, the nearest first
 * @param links what that links to
 * @param more how many other links there are
 * @param earlier earlier tasks on the same thing
 * @param unread what could not be read, each with its reason as its facts
 * @param again whether the conversation had held it before, so it is no news
 */
public record TurnStart(List<WorkRef> from, List<WorkRef> links, int more, List<WorkRef> earlier, List<WorkRef> unread, boolean again)
{
    public TurnStart
    {
        from = ImmutableList.copyOf(from);
        links = ImmutableList.copyOf(links);
        checkArgument(more >= 0, "more is negative");
        earlier = ImmutableList.copyOf(earlier);
        unread = ImmutableList.copyOf(unread);
    }
}
