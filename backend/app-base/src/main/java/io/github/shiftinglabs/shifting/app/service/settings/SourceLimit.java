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
package io.github.shiftinglabs.shifting.app.service.settings;

import com.google.common.collect.ImmutableList;

import java.util.List;

import static com.google.common.base.Preconditions.checkArgument;
import static io.github.shiftinglabs.shifting.core.domain.Checks.checkText;
import static java.util.Objects.requireNonNull;

/**
 * Which repositories may use one source. A source without a line is open to all of them.
 *
 * @param id a Jira site's cloud id, or a web domain with everything under it
 * @param host the site's own address without its scheme, or the domain once more
 * @param workspaceIds the chosen repositories; none of them when it is empty and not open to all
 */
public record SourceLimit(Kind kind, String id, String host, boolean allRepositories, List<String> workspaceIds)
{
    public enum Kind { JIRA, WEB }

    public SourceLimit
    {
        requireNonNull(kind, "kind is null");
        checkText(id, "Source", 253);
        checkText(host, "Source address", 253);
        workspaceIds = ImmutableList.copyOf(workspaceIds);
        checkArgument(!allRepositories || workspaceIds.isEmpty(), "Choose all repositories or a repository list");
        workspaceIds.forEach(workspaceId -> checkText(workspaceId, "Repository ID", 200));
        checkArgument(workspaceIds.stream().distinct().count() == workspaceIds.size(), "Duplicate repository");
    }

    public boolean allows(String workspaceId)
    {
        return allRepositories || workspaceIds.contains(workspaceId);
    }

    /** Whether a web page on this host falls under the domain. */
    public boolean covers(String pageHost)
    {
        return pageHost.equals(host) || pageHost.endsWith("." + host);
    }

    boolean names(Kind otherKind, String otherId)
    {
        return kind == otherKind && id.equals(otherId);
    }
}
