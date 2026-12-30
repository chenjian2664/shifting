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
import io.github.shiftinglabs.shifting.app.access.RepositoryDisclosure;
import io.github.shiftinglabs.shifting.core.domain.RepoRef;
import io.github.shiftinglabs.shifting.core.hosting.HostingIntegration;
import io.github.shiftinglabs.shifting.core.hosting.HostingRepository;
import io.github.shiftinglabs.shifting.core.hosting.HostingTarget;
import io.github.shiftinglabs.shifting.core.hosting.RemoteHostingRepository;
import io.github.shiftinglabs.shifting.core.store.HostingIdentityStore;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

import java.util.List;

import static com.google.common.base.Preconditions.checkArgument;
import static java.util.Objects.requireNonNull;

/** Checks what leaves Shifting through the hosting ports, including writes made without a task or a watched workspace. */
@Service
public class HostingPublication
{
    private final HostingIntegrations integrations;
    private final HostingIdentityStore identities;
    private final ObjectProvider<RepositoryDisclosure> disclosure;

    public HostingPublication(HostingIntegrations integrations, HostingIdentityStore identities, ObjectProvider<RepositoryDisclosure> disclosure)
    {
        this.integrations = requireNonNull(integrations, "integrations is null");
        this.identities = requireNonNull(identities, "identities is null");
        this.disclosure = requireNonNull(disclosure, "disclosure is null");
    }

    public HostingIntegration guard(HostingIntegration host)
    {
        return new HostingIntegration(host.provider(), host.since(), host.capabilities(), host.accounts(), host.repositories(), host.pullRequests(), host.contents(),
                new CheckedPullRequestWriter(host.writer(), this), new CheckedIssueClient(host.issues(), this), host.metadata(), host.discovery(),
                new CheckedPullRequestCi(host.ci(), this), host.team());
    }

    public void check(HostingTarget target, String... content)
    {
        check(target, ImmutableList.copyOf(content));
    }

    void check(HostingTarget target, List<String> content)
    {
        HostingRepository repository = target.repository();
        RemoteHostingRepository current = current(target, repository.fullPath());
        checkArgument(current.remoteId().equals(repository.remoteId()), "The repository changed. Refresh before publishing.");
        // An account-only PR can have a temporary local ID even when the same remote is already watched.
        HostingRepository stored = identities.findRepository(target.access().server(), current.remoteId()).orElse(repository);
        checkArgument(stored.instanceId() == repository.instanceId(), "The hosting server changed. Refresh before publishing.");
        check(stored, current, content);
    }

    // A replacement branch can be created on the author's fork, under the base repository's account.
    void checkBranch(HostingTarget target, RepoRef repository, String branch)
    {
        if (target.repository().fullPath().equalsIgnoreCase(repository.fullName())) {
            check(target, branch);
            return;
        }
        RemoteHostingRepository current = current(target, repository.fullName());
        HostingRepository fork = identities.upsertRepository(target.repository().instanceId(), current);
        check(fork, current, ImmutableList.of(branch));
    }

    private void check(HostingRepository repository, RemoteHostingRepository current, List<String> content)
    {
        try {
            disclosure.getObject().checkPublish(repository, current.visibility(), content);
        }
        catch (IllegalArgumentException refused) {
            // Review and issue drafts release their reservations on a definite refusal. No mutation has run yet.
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, refused.getMessage(), refused);
        }
    }

    private RemoteHostingRepository current(HostingTarget target, String path)
    {
        RemoteHostingRepository current = integrations.of(target).repositories().findByPath(target.access(), path);
        checkArgument(current.fullPath().equalsIgnoreCase(path), "The repository moved. Refresh before publishing.");
        return current;
    }
}
