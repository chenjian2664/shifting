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
package io.github.shiftinglabs.shifting.persistence.sqlite.store;

import com.google.common.collect.ImmutableList;
import io.github.shiftinglabs.shifting.core.domain.RepoRef;
import io.github.shiftinglabs.shifting.core.domain.Workspace;
import jakarta.persistence.EntityManager;
import org.springframework.stereotype.Component;

import java.util.List;
import java.util.Locale;

import static com.google.common.collect.ImmutableList.toImmutableList;
import static java.util.Objects.requireNonNull;

/**
 * The repository names saved with a workspace's work: its tasks, the pull requests they are assigned to, and their CI repairs, cherry-picks,
 * rebases, reviews and latest context build. That work compares them at every step, so they change with the workspace's own when a repository is
 * renamed.
 */
@Component
final class SqliteRepositoryNames
{
    private static final List<String> RENAMES = ImmutableList.of(
            // These two hold a name inside other text, so they go first, while the row still says whose it is. When a newer CI repair has the
            // branch under the new name, it keeps it.
            """
            UPDATE OR IGNORE ci_autofix_run
            SET active_branch_slot = replace(active_branch_slot, lower(:previous) || ':' || head_ref, lower(:owner || '/' || :name) || ':' || head_ref)
            WHERE workspace_id = :workspaceId
              AND lower(coalesce(fork_repository_owner || '/' || fork_repository_name, repository_owner || '/' || repository_name)) = lower(:previous)
            """,
            """
            UPDATE cherry_pick_execution
            SET provider_pull_request_url = replace(provider_pull_request_url, '/' || :previous || '/', '/' || :owner || '/' || :name || '/')
            WHERE workspace_id = :workspaceId AND lower(repository_owner || '/' || repository_name) = lower(:previous)
            """,
            columns("agent_task", "repository"),
            columns("ci_autofix_run", "repository"),
            columns("ci_autofix_run", "fork_repository"),
            columns("ci_autofix_run", "physical_repository"),
            columns("cherry_pick_execution", "repository"),
            columns("cherry_pick_execution", "physical_repository"),
            columns("cherry_pick_execution", "source_repository"),
            """
            UPDATE branch_rebase SET repository_owner = :owner, repository_name = :name
            WHERE agent_task_id IN (SELECT id FROM agent_task WHERE workspace_id = :workspaceId)
              AND lower(repository_owner || '/' || repository_name) = lower(:previous)
            """,
            "UPDATE pull_request_task SET repo = lower(:owner || '/' || :name) WHERE workspace_id = :workspaceId AND repo = lower(:previous)",
            "UPDATE agent_review SET repo = lower(:owner || '/' || :name) WHERE workspace_id = :workspaceId AND repo = lower(:previous)",
            """
            UPDATE app_settings
            SET setting_value = json_set(setting_value, '$.physicalRepository.owner', :owner, '$.physicalRepository.name', :name)
            WHERE setting_key = 'workspace.contextBuild.' || :workspaceId
              AND lower((setting_value ->> '$.physicalRepository.owner') || '/' || (setting_value ->> '$.physicalRepository.name')) = lower(:previous)
            """);

    private final EntityManager entities;
    private final SqliteHostingIdentityStore identities;

    SqliteRepositoryNames(EntityManager entities, SqliteHostingIdentityStore identities)
    {
        this.entities = requireNonNull(entities, "entities is null");
        this.identities = requireNonNull(identities, "identities is null");
    }

    /**
     * Follows a workspace that was just saved. One that watches another repository now, such as its fork's upstream, renames nothing: work for
     * the repository before keeps that one's name and stays refused.
     */
    void follow(Workspace previous, Workspace current)
    {
        if (previous.selectedRepositoryId() == current.selectedRepositoryId()) {
            rename(current, current.selectedRepositoryId(), previous.selectedRepository().fullName(), current.selectedRepository());
        }
        if (previous.monitoredRepositoryId() == current.monitoredRepositoryId()) {
            rename(current, current.monitoredRepositoryId(), previous.monitoredRepository().fullName(), current.monitoredRepository());
        }
        // Then what was saved before a rename that nothing followed. Every task has the name of the clone, and only a fork watches another repository.
        earlierNames(current, current.selectedRepositoryId(), current.selectedRepository().fullName(),
                "SELECT DISTINCT repository_owner || '/' || repository_name FROM agent_task WHERE workspace_id = :workspaceId")
                .forEach(name -> rename(current, current.selectedRepositoryId(), name, current.selectedRepository()));
        if (current.upstreamRepositoryId().isPresent()) {
            earlierNames(current, current.monitoredRepositoryId(), current.monitoredRepository().fullName().toLowerCase(Locale.ROOT), """
                    SELECT repo FROM pull_request_task WHERE workspace_id = :workspaceId
                    UNION SELECT lower(repository_owner || '/' || repository_name) FROM ci_autofix_run WHERE workspace_id = :workspaceId
                    UNION SELECT lower(repository_owner || '/' || repository_name) FROM cherry_pick_execution WHERE workspace_id = :workspaceId
                    UNION SELECT repo FROM agent_review WHERE workspace_id = :workspaceId
                    EXCEPT SELECT lower(repository_owner || '/' || repository_name) FROM agent_task WHERE workspace_id = :workspaceId
                    """)
                    .forEach(name -> rename(current, current.monitoredRepositoryId(), name, current.monitoredRepository()));
        }
    }

    /** The saved names that are not the repository's now and that no other repository has: what it was called before. */
    private List<String> earlierNames(Workspace workspace, long repositoryId, String current, String saved)
    {
        String remoteId = Long.toString(repositoryId);
        List<?> names = entities.createNativeQuery(saved, String.class).setParameter("workspaceId", workspace.id()).getResultList();
        return names.stream().map(String.class::cast)
                .filter(name -> !name.equals(current))
                .filter(name -> identities.findRepositories(workspace.server(), name).stream().allMatch(known -> known.remoteId().equals(remoteId)))
                .collect(toImmutableList());
    }

    private void rename(Workspace workspace, long repositoryId, String previous, RepoRef current)
    {
        if (previous.equals(current.fullName())) {
            return;
        }
        // The words of that work go on naming the repository so.
        identities.calledBefore(workspace.server(), repositoryId, previous);
        for (String statement : RENAMES) {
            entities.createNativeQuery(statement)
                    .setParameter("workspaceId", workspace.id())
                    .setParameter("previous", previous)
                    .setParameter("owner", current.owner())
                    .setParameter("name", current.repo())
                    .executeUpdate();
        }
        // The statements pass by the rows this transaction has read.
        entities.clear();
    }

    /** For a table that saves a name as its owner and its repository. */
    private static String columns(String table, String column)
    {
        return """
                UPDATE %1$s SET %2$s_owner = :owner, %2$s_name = :name
                WHERE workspace_id = :workspaceId AND lower(%2$s_owner || '/' || %2$s_name) = lower(:previous)
                """.formatted(table, column);
    }
}
