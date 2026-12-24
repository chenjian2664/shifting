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

import static java.util.Objects.requireNonNull;

/** Published once Shifting itself merged or closed a pull request, before any refresh has seen it. */
public record PullRequestEnded(PullRequestRead route)
{
    public PullRequestEnded
    {
        requireNonNull(route, "route is null");
    }
}
