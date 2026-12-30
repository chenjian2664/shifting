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
package io.github.shiftinglabs.shifting.app.service.hosting;

import io.github.shiftinglabs.shifting.core.ci.CiDeliveryChecks;
import io.github.shiftinglabs.shifting.core.ci.CiHeadSnapshot;
import io.github.shiftinglabs.shifting.core.ci.CiRerunResult;
import io.github.shiftinglabs.shifting.core.ci.RerunFailedJobsCommand;
import io.github.shiftinglabs.shifting.core.hosting.HostingTarget;
import io.github.shiftinglabs.shifting.core.hosting.PullRequestCi;

import java.nio.file.Path;
import java.util.List;
import java.util.Optional;
import java.util.Set;

record CheckedPullRequestCi(PullRequestCi delegate, HostingPublication publication)
        implements PullRequestCi
{
    @Override
    public CiHeadSnapshot inspect(HostingTarget target, int number)
    {
        return delegate.inspect(target, number);
    }

    @Override
    public Optional<String> downloadLog(HostingTarget target, int number, long jobId, Path destination)
    {
        return delegate.downloadLog(target, number, jobId, destination);
    }

    @Override
    public List<String> failureNotes(HostingTarget target, int number, long jobId)
    {
        return delegate.failureNotes(target, number, jobId);
    }

    @Override
    public Set<String> failedJobsOnBranch(HostingTarget target, long definitionId, String branch)
    {
        return delegate.failedJobsOnBranch(target, definitionId, branch);
    }

    @Override
    public CiRerunResult rerunFailedJobs(HostingTarget target, int number, RerunFailedJobsCommand command)
    {
        publication.check(target);
        return delegate.rerunFailedJobs(target, number, command);
    }

    @Override
    public CiDeliveryChecks deliveryChecks(HostingTarget target, int number)
    {
        return delegate.deliveryChecks(target, number);
    }
}
