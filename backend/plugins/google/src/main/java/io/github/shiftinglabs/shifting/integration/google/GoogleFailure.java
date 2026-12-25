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

import static java.util.Objects.requireNonNull;

/** Why Google was not read, or did not do what was asked. Its message is a sentence for the user. */
public class GoogleFailure
        extends IllegalStateException
{
    public GoogleFailure(String message)
    {
        super(requireNonNull(message, "message is null"));
    }

    public GoogleFailure(String message, RuntimeException cause)
    {
        super(requireNonNull(message, "message is null"), requireNonNull(cause, "cause is null"));
    }
}
