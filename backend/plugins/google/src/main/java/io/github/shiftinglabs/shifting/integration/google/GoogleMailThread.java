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
package io.github.shiftinglabs.shifting.integration.google;

import com.google.common.collect.ImmutableList;

import java.util.List;

/**
 * A message with the answers to it, in plain text. A draft, and what is in spam or in the trash, is not among them.
 *
 * @param messages oldest first; empty when the mailbox has none of them any more
 * @param leftOut how many between the first one and the next one here were not read
 * @param more whether there may be older answers that nobody found, because very many emails have the same subject
 */
public record GoogleMailThread(List<GoogleMessage> messages, int leftOut, boolean more)
{
    public GoogleMailThread
    {
        messages = ImmutableList.copyOf(messages);
    }
}
