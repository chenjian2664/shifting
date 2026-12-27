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

import com.google.common.collect.ImmutableList;

import java.util.List;

/** One stored page of pull requests as a list draws them. */
public record ListedPullRequestPage(List<ListedPullRequest> pullRequests, int page, int pageSize, long totalPullRequests, long openPullRequests, boolean hasMore)
{
    public ListedPullRequestPage
    {
        pullRequests = ImmutableList.copyOf(pullRequests);
    }
}
