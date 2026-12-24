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
 * What a review comment asks that only the user can decide, with the two answers they pick from, the recommended one first. The agent
 * changes nothing for such a comment until the user has picked.
 *
 * @param question what the reviewer asks, in plain words that read after "name asks:"
 */
public record ReviewDecision(String question, List<Choice> choices)
{
    public static final int MAXIMUM_QUESTION_LENGTH = 160;
    public static final int MAXIMUM_LABEL_LENGTH = 40;
    public static final int MAXIMUM_REASON_LENGTH = 160;
    public static final int CHOICES = 2;

    public ReviewDecision
    {
        checkText(question, "question", MAXIMUM_QUESTION_LENGTH);
        choices = ImmutableList.copyOf(choices);
        checkArgument(choices.size() == CHOICES, "a decision offers exactly two choices");
    }

    /**
     * One answer the user can pick.
     *
     * @param label the answer in a few words, such as "Yes, retry it once"
     * @param reason what speaks for it, in one short sentence
     * @param reply what the reviewer reads once the user picked it
     * @param change whether the code must still change for it
     */
    public record Choice(String label, String reason, String reply, boolean change)
    {
        public Choice
        {
            checkText(label, "label", MAXIMUM_LABEL_LENGTH);
            checkText(reason, "reason", MAXIMUM_REASON_LENGTH);
            checkText(reply, "reply", ReviewThreadReply.MAXIMUM_BODY_LENGTH);
        }
    }
}
