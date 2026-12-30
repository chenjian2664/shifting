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
package io.github.shiftinglabs.shifting.core.store;

import io.github.shiftinglabs.shifting.core.hosting.HostingAccount;
import io.github.shiftinglabs.shifting.core.hosting.HostingInstance;
import io.github.shiftinglabs.shifting.core.hosting.HostingRepository;
import io.github.shiftinglabs.shifting.core.hosting.HostingServer;
import io.github.shiftinglabs.shifting.core.hosting.HostingVersion;
import io.github.shiftinglabs.shifting.core.hosting.RemoteHostingAccount;
import io.github.shiftinglabs.shifting.core.hosting.RemoteHostingRepository;
import io.github.shiftinglabs.shifting.core.hosting.RepositoryVisibility;

import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Optional;

/** Retained local identities. Remote IDs are scoped to an installation; paths and logins are metadata. */
public interface HostingIdentityStore
{
    HostingInstance upsertInstance(HostingServer server);

    Optional<HostingInstance> findInstance(long id);

    List<HostingInstance> listInstances();

    /** The release last read from this server; empty until an account on it is verified, or for a provider that reports none. */
    Optional<HostingVersion> findVersion(HostingServer server);

    void updateVersion(long instanceId, Optional<HostingVersion> version);

    HostingAccount upsertAccount(long instanceId, RemoteHostingAccount remote);

    Optional<HostingAccount> findAccount(long id);

    List<HostingAccount> listAccounts(long instanceId);

    HostingRepository upsertRepository(long instanceId, RemoteHostingRepository remote);

    Optional<HostingRepository> findRepository(long id);

    /** Who can read the repository, as its host last said; unknown when it never did. */
    RepositoryVisibility visibility(long repositoryId);

    /** Current and former paths of retained repositories whose visibility is private, internal or unknown. */
    List<String> protectedPaths();

    /** The repository with this remote id on this server, as last read from the provider. */
    Optional<HostingRepository> findRepository(HostingServer server, String remoteId);

    /** All retained identities at these coordinates, including a path later assigned to another remote repository. */
    List<HostingRepository> findRepositories(HostingServer server, String fullPath);

    /**
     * The repositories that had these coordinates before their host gave them others, each with when Shifting learned of that. It is the epoch
     * when nobody knows, as for a name that only older work still has.
     */
    Map<HostingRepository, Instant> findFormerRepositories(HostingServer server, String fullPath);
}
