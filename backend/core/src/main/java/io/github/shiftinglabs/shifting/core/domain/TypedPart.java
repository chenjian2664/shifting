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
package io.github.shiftinglabs.shifting.core.domain;

import static com.google.common.base.Preconditions.checkArgument;

/** Where in a saved message the user's own words are; empty when nobody typed any of it. A copy of the words would double a long message. */
public record TypedPart(int from, int to)
{
    public TypedPart
    {
        checkArgument(from >= 0 && from <= to, "The typed part is not a part of a message");
    }

    public String in(String text)
    {
        return text.substring(from, to);
    }
}
