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
import com.google.common.collect.ImmutableMap;
import io.github.shiftinglabs.shifting.core.domain.RepoRef;
import io.github.shiftinglabs.shifting.core.domain.Workspace;
import jakarta.persistence.EntityManager;
import jakarta.persistence.Query;
import org.springframework.stereotype.Component;

import java.util.List;
import java.util.Locale;
import java.util.Map;

import static com.google.common.collect.ImmutableList.toImmutableList;
import static java.util.Objects.requireNonNull;

/**
 * The repository names saved with a workspace's work: its tasks, the pull requests they are assigned to and the issues they were started from,
 * their CI repairs, cherry-picks, rebases, reviews, private comments, talks about a review comment, prepared answers to reviewers, pull requests
 * linked by hand and latest context build, and what other workspaces asked for here. That work compares them at every step, so they change with
 * the workspace's own when a repository is renamed. The pull requests and issues stored for the repository take its new name, too.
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
            // The answers that wait for the user's click go to the pull request by this name.
            """
            UPDATE review_fix_reply SET repo = :owner || '/' || :name
            WHERE task_id IN (SELECT id FROM agent_task WHERE workspace_id = :workspaceId) AND lower(repo) = lower(:previous)
            """,
            """
            UPDATE OR IGNORE review_fix_approval
            SET repo = :owner || '/' || :name, id = task_id || ':' || lower(:owner || '/' || :name) || '#' || number || ':' || comment_id
            WHERE task_id IN (SELECT id FROM agent_task WHERE workspace_id = :workspaceId) AND lower(repo) = lower(:previous)
            """,
            // One that was linked by hand is looked up by it, and has it in its key. When the user linked it again by the new name, that one stays.
            """
            UPDATE OR IGNORE task_pull_request_link
            SET repo = lower(:owner || '/' || :name), id = task_id || ':' || lower(:owner || '/' || :name) || '#' || number
            WHERE task_id IN (SELECT id FROM agent_task WHERE workspace_id = :workspaceId) AND repo = lower(:previous)
            """,
            // An issue whose address is another repository's cannot be read.
            """
            UPDATE issue_task
            SET repo = lower(:owner || '/' || :name), url = replace(lower(url), lower(host) || '/' || repo || '/', host || '/' || :owner || '/' || :name || '/')
            WHERE workspace_id = :workspaceId AND repo = lower(:previous)
            """,
            // These two are written back whole, so the new version refuses a copy that was read before.
            """
            UPDATE local_review_thread
            SET repo = lower(:owner || '/' || :name), payload = json_set(payload, '$.repo', lower(:owner || '/' || :name)), version = version + 1
            WHERE task_id IN (SELECT id FROM agent_task WHERE workspace_id = :workspaceId) AND repo = lower(:previous)
            """,
            """
            UPDATE task_discussion
            SET payload = json_set(payload, '$.comment.repo', :owner || '/' || :name), version = version + 1
            WHERE task_id IN (SELECT id FROM agent_task WHERE workspace_id = :workspaceId) AND lower(payload ->> '$.comment.repo') = lower(:previous)
            """,
            // What an agent was already given of a talk is found by the talk's name, which has the repository's in it.
            """
            UPDATE talk_share
            SET talk = replace(talk, ':' || lower(:previous) || '#', ':' || lower(:owner || '/' || :name) || '#'),
                payload = json_set(payload, '$.talk', replace(talk, ':' || lower(:previous) || '#', ':' || lower(:owner || '/' || :name) || '#'))
            WHERE instr(talk, 'comment:' || :workspaceId || ':' || lower(:previous) || '#') = 1
            """,
            // A workspace keeps the work it asked others for, with the name of their repository.
            """
            UPDATE app_settings
            SET setting_value = (
                SELECT json_group_array(json(iif(
                    link.value ->> '$.request.workspaceId' = :workspaceId AND lower(link.value ->> '$.repository') = lower(:previous),
                    json_set(link.value, '$.repository', :owner || '/' || :name), link.value)) ORDER BY link.key)
                FROM json_each(setting_value) link)
            WHERE setting_key LIKE 'workspace.linked-work.%'
            """,
            """
            UPDATE app_settings
            SET setting_value = json_set(setting_value, '$.physicalRepository.owner', :owner, '$.physicalRepository.name', :name)
            WHERE setting_key = 'workspace.contextBuild.' || :workspaceId
              AND lower((setting_value ->> '$.physicalRepository.owner') || '/' || (setting_value ->> '$.physicalRepository.name')) = lower(:previous)
            """,
            // A sync reads only the pull requests and issues again that changed since, so the others would keep the old name. They belong to the
            // repository by its id, which has the new name already.
            """
            UPDATE pull_requests SET repo = :owner || '/' || :name
            WHERE lower(repo) = lower(:previous)
              AND hosting_repository_id IN (SELECT id FROM hosting_repositories WHERE full_path = :owner || '/' || :name)
            """,
            """
            UPDATE hosting_issue_rows
            SET html_url = replace(lower(html_url), lower(host.web_base_url || '/' || :previous || '/'), host.web_base_url || '/' || :owner || '/' || :name || '/')
            FROM hosting_repositories repository JOIN hosting_instances host ON host.id = repository.instance_id
            WHERE repository.id = repository_id AND repository.full_path = :owner || '/' || :name
              AND instr(lower(html_url), lower(host.web_base_url || '/' || :previous || '/')) = 1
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
        // A fork that takes its upstream's old name goes last: the upstream takes every row along that has this name.
        boolean upstreamFirst = current.selectedRepository().fullName().equalsIgnoreCase(previous.monitoredRepository().fullName());
        if (upstreamFirst) {
            renameWatched(previous, current);
        }
        if (previous.selectedRepositoryId() == current.selectedRepositoryId()) {
            rename(current, current.selectedRepositoryId(), previous.selectedRepository().fullName(), current.selectedRepository());
        }
        if (!upstreamFirst) {
            renameWatched(previous, current);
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
                    UNION SELECT repo FROM issue_task WHERE workspace_id = :workspaceId
                    UNION SELECT repo FROM local_review_thread WHERE task_id IN (SELECT id FROM agent_task WHERE workspace_id = :workspaceId)
                    UNION SELECT lower(repo) FROM review_fix_reply WHERE task_id IN (SELECT id FROM agent_task WHERE workspace_id = :workspaceId)
                    UNION SELECT lower(repo) FROM review_fix_approval WHERE task_id IN (SELECT id FROM agent_task WHERE workspace_id = :workspaceId)
                    UNION SELECT lower(payload ->> '$.comment.repo') FROM task_discussion
                        WHERE turn_id = 'review-comment' AND task_id IN (SELECT id FROM agent_task WHERE workspace_id = :workspaceId)
                    UNION SELECT lower(link.value ->> '$.repository') FROM app_settings, json_each(setting_value) link
                        WHERE setting_key LIKE 'workspace.linked-work.%' AND link.value ->> '$.request.workspaceId' = :workspaceId
                    EXCEPT SELECT lower(repository_owner || '/' || repository_name) FROM agent_task WHERE workspace_id = :workspaceId
                    """)
                    .forEach(name -> rename(current, current.monitoredRepositoryId(), name, current.monitoredRepository()));
        }
    }

    private void renameWatched(Workspace previous, Workspace current)
    {
        if (previous.monitoredRepositoryId() == current.monitoredRepositoryId()) {
            rename(current, current.monitoredRepositoryId(), previous.monitoredRepository().fullName(), current.monitoredRepository());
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
        Map<String, String> values = ImmutableMap.of("workspaceId", workspace.id(), "previous", previous, "owner", current.owner(), "name", current.repo());
        for (String statement : RENAMES) {
            Query query = entities.createNativeQuery(statement);
            query.getParameters().forEach(parameter -> query.setParameter(parameter.getName(), values.get(parameter.getName())));
            query.executeUpdate();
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
