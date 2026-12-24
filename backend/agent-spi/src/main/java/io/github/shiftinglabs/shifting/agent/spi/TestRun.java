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

import java.util.Optional;

import static com.google.common.base.Preconditions.checkArgument;
import static io.github.shiftinglabs.shifting.core.domain.Checks.checkOptionalText;
import static java.util.Objects.requireNonNull;

/**
 * How the tests that cover a turn's change ended, as its agent ran them on this Mac.
 *
 * @param failing one test that fails, only when some do
 */
public record TestRun(Result result, Optional<String> failing)
{
    public static final int MAXIMUM_NAME_LENGTH = 200;

    public TestRun
    {
        requireNonNull(result, "result is null");
        checkOptionalText(failing, "failing", MAXIMUM_NAME_LENGTH);
        checkArgument(failing.isEmpty() || result == Result.FAILED, "only a failed test run names a failing test");
    }

    public enum Result { PASSED, FAILED, NOT_RUN }
}
