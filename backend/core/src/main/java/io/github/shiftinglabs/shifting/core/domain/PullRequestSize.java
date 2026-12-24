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

import static io.github.shiftinglabs.shifting.core.domain.Checks.checkText;

/**
 * How big a pull request is and how much was said on it, for lists too long to read whole rows for.
 */
public record PullRequestSize(String repo, int number, int comments, int additions, int deletions)
{
    public PullRequestSize
    {
        checkText(repo, "repo", 300);
    }
}
