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
package io.github.shiftinglabs.shifting.core.hosting;

import java.util.Optional;

import static java.util.Objects.requireNonNull;

public interface PullRequestReader
{
    /** One-based pages of repository requests, ordered by most recently updated first. */
    PullRequestListPage list(HostingTarget target, boolean openOnly, int page, int pageSize);

    /** The validator belongs to this account, repository and request; it is never a cross-account cache key. */
    PullRequestFetch fetch(HostingTarget target, int number, Optional<String> validator);

    /** Reads a request of a repository known only by its path, when the provider's answer for a request describes its repository too. */
    default Optional<FirstRead> fetchByPath(HostingAccess access, String repositoryPath, int number)
    {
        return Optional.empty();
    }

    record FirstRead(RemoteHostingRepository repository, PullRequestFetch request)
    {
        public FirstRead
        {
            requireNonNull(repository, "repository is null");
            requireNonNull(request, "request is null");
        }
    }
}
