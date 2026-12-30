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

import com.google.common.collect.ImmutableList;
import io.github.shiftinglabs.shifting.core.domain.HostedIssuePreview;
import io.github.shiftinglabs.shifting.core.domain.HostedIssueSource;
import io.github.shiftinglabs.shifting.core.domain.IssueStanding;
import io.github.shiftinglabs.shifting.core.domain.PrTimelineEvent;
import io.github.shiftinglabs.shifting.core.domain.RepositoryIssue;
import io.github.shiftinglabs.shifting.core.domain.RepositoryIssueDetail;
import io.github.shiftinglabs.shifting.core.hosting.ChildIssues;
import io.github.shiftinglabs.shifting.core.hosting.HostingTarget;
import io.github.shiftinglabs.shifting.core.hosting.IssueActivity;
import io.github.shiftinglabs.shifting.core.hosting.IssueClient;
import io.github.shiftinglabs.shifting.core.hosting.IssueMetadata;
import io.github.shiftinglabs.shifting.core.hosting.IssueSyncPage;

import java.time.Instant;
import java.util.List;
import java.util.Optional;

record CheckedIssueClient(IssueClient delegate, HostingPublication publication)
        implements IssueClient
{
    @Override
    public IssueSyncPage list(HostingTarget target, Optional<Instant> since, int page)
    {
        return delegate.list(target, since, page);
    }

    @Override
    public Optional<RepositoryIssue> find(HostingTarget target, int number)
    {
        return delegate.find(target, number);
    }

    @Override
    public HostedIssuePreview preview(HostingTarget target, int number)
    {
        return delegate.preview(target, number);
    }

    @Override
    public RepositoryIssueDetail detail(HostingTarget target, int number)
    {
        return delegate.detail(target, number);
    }

    @Override
    public HostedIssueSource source(HostingTarget target, int number, boolean requireOpen)
    {
        return delegate.source(target, number, requireOpen);
    }

    @Override
    public HostedIssueSource create(HostingTarget target, String title, String body)
    {
        publication.check(target, title, body);
        return delegate.create(target, title, body);
    }

    @Override
    public PrTimelineEvent comment(HostingTarget target, int number, String body)
    {
        publication.check(target, body);
        return delegate.comment(target, number, body);
    }

    @Override
    public void close(HostingTarget target, int number)
    {
        publication.check(target);
        delegate.close(target, number);
    }

    @Override
    public IssueStanding updateStatus(HostingTarget target, int number, String status, Optional<Integer> duplicateOf)
    {
        publication.check(target, status);
        return delegate.updateStatus(target, number, status, duplicateOf);
    }

    @Override
    public String updateType(HostingTarget target, int number, String type)
    {
        publication.check(target, type);
        return delegate.updateType(target, number, type);
    }

    @Override
    public IssueMetadata updateMetadata(HostingTarget target, int number, List<String> assignees, List<String> labels)
    {
        publication.check(target, ImmutableList.<String>builder().addAll(assignees).addAll(labels).build());
        return delegate.updateMetadata(target, number, assignees, labels);
    }

    @Override
    public IssueActivity activity(HostingTarget target, int number)
    {
        return delegate.activity(target, number);
    }

    @Override
    public ChildIssues children(HostingTarget target, int number)
    {
        return delegate.children(target, number);
    }
}
