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
package io.github.shiftinglabs.shifting.app.notices;

import static com.google.common.base.Preconditions.checkArgument;
import static java.util.Objects.requireNonNull;

/**
 * How the user's reviewer left a pull request.
 *
 * @param comments how many comments it left to check, as the pull request's page counts them; none unless it read all of it
 */
public record ReviewerStand(State state, int comments)
{
    public ReviewerStand
    {
        requireNonNull(state, "state is null");
        checkArgument(comments == 0 || comments > 0 && state == State.READ, "only a pull request that was read has comments");
    }

    public enum State
    {
        READ,
        /** It ended without a whole read. */
        FAILED,
        /** The user stopped it. */
        STOPPED
    }
}
