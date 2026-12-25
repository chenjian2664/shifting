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
package io.github.shiftinglabs.shifting.agent.spi;

import com.google.common.collect.ImmutableList;

import java.util.List;

import static com.google.common.base.Preconditions.checkArgument;
import static io.github.shiftinglabs.shifting.core.domain.Checks.checkText;

/**
 * The one decision a not-ready development turn waits on, as the user reads it on a card: a question that stands on its
 * own, and the short answers the user can click when the answer is a choice.
 */
public record DevelopmentQuestion(String text, List<String> options)
{
    public static final int MAXIMUM_TEXT_LENGTH = 200;
    public static final int MAXIMUM_OPTIONS = 3;
    public static final int MAXIMUM_OPTION_LENGTH = 40;
    /** An answer that opens something names it, and that can be the link to a thread in Slack. The phone's button shows no more than this. */
    public static final int MAXIMUM_OPENING_LENGTH = 200;

    public DevelopmentQuestion
    {
        checkText(text, "text", MAXIMUM_TEXT_LENGTH);
        options = ImmutableList.copyOf(options);
        checkArgument(options.size() <= MAXIMUM_OPTIONS, "a question has at most %s options", MAXIMUM_OPTIONS);
        options.forEach(option -> checkText(option, "option", option.startsWith("Open ") ? MAXIMUM_OPENING_LENGTH : MAXIMUM_OPTION_LENGTH));
    }
}
