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

import com.google.common.collect.ImmutableSet;
import io.github.shiftinglabs.shifting.core.domain.PrCheckRunState;
import io.github.shiftinglabs.shifting.core.domain.PullRequestDetail;

import java.util.List;
import java.util.Set;

/** How far a commit's checks are, counted as the pull request page counts them: the latest run of each, without skipped, cancelled or neutral ones. */
public record CheckProgress(int passed, int total)
{
    private static final Set<String> COUNTED = ImmutableSet.of("successful", "failing", "pending");

    public static CheckProgress of(List<PrCheckRunState> checks)
    {
        List<String> counted = PullRequestDetailMapper.toCheckRuns(checks).stream().map(PullRequestDetail.CheckRun::category).filter(COUNTED::contains).toList();
        return new CheckProgress((int) counted.stream().filter("successful"::equals).count(), counted.size());
    }

    /** How many of a commit's checks failed, by the latest run of each. */
    public static int failed(List<PrCheckRunState> checks)
    {
        return (int) PullRequestDetailMapper.toCheckRuns(checks).stream().map(PullRequestDetail.CheckRun::category).filter("failing"::equals).count();
    }
}
