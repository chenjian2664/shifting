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

import com.fasterxml.jackson.annotation.JsonUnwrapped;
import com.google.common.collect.ImmutableList;
import io.github.shiftinglabs.shifting.core.domain.PullRequest;

import java.util.List;
import java.util.Optional;

import static java.util.Objects.requireNonNull;

/**
 * A pull request as a list draws it, with what its stored detail says of its checks and its reviews: nothing here reads the provider.
 *
 * @param checks empty unless the pull request is open and its stored runs are those its CI status tells of.
 * @param approvedBy who approves it by their latest verdict, the oldest approval first; empty until its reviews have been read once.
 */
public record ListedPullRequest(@JsonUnwrapped PullRequest pullRequest, Optional<PassedChecks> checks, List<String> approvedBy)
{
    public ListedPullRequest
    {
        requireNonNull(pullRequest, "pullRequest is null");
        requireNonNull(checks, "checks is null");
        approvedBy = ImmutableList.copyOf(approvedBy);
    }
}
