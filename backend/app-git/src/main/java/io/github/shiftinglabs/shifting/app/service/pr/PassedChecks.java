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
package io.github.shiftinglabs.shifting.app.service.pr;

import static com.google.common.base.Preconditions.checkArgument;

/** How many of a pull request's checks passed, one that was skipped or is neutral among them, as its page counts them. */
public record PassedChecks(int passed, int total)
{
    public PassedChecks
    {
        checkArgument(passed >= 0 && passed <= total, "%s of %s checks passed", passed, total);
    }
}
