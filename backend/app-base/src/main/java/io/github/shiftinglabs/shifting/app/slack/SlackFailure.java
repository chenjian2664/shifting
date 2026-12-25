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
package io.github.shiftinglabs.shifting.app.slack;

import static java.util.Objects.requireNonNull;

/** Why something was not read from Slack or not surely posted there. Its message is a sentence for the user. */
public final class SlackFailure
        extends RuntimeException
{
    public enum Kind
    {
        /** Slack cannot be asked now: no window has a Slack page, none is signed in to that workspace, or Slack asks to wait. Nothing happened. */
        UNREACHABLE,
        /** Slack said no to this. Nothing happened. */
        REFUSED,
        /** Slack may have been asked, and nobody heard what it said. A message may be there. */
        NO_ANSWER
    }

    private final Kind kind;

    public SlackFailure(Kind kind, String message)
    {
        super(requireNonNull(message, "message is null"));
        this.kind = requireNonNull(kind, "kind is null");
    }

    public Kind kind()
    {
        return kind;
    }
}
