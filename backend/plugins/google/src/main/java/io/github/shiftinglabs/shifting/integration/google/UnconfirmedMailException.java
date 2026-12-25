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

/** Google's answer to a send got lost, so the mail may be there already. Sending it again could make two. */
public class UnconfirmedMailException
        extends GoogleFailure
{
    private static final String MESSAGE = "Sending could not be confirmed. Check Sent mail and Drafts in Gmail before trying again.";

    public UnconfirmedMailException()
    {
        super(MESSAGE);
    }

    /**
     * @param words what was said in place of an answer. It may be a refusal that Shifting does not know, so the user reads it, too
     */
    public UnconfirmedMailException(String words)
    {
        super(MESSAGE + " Google: " + words);
    }
}
