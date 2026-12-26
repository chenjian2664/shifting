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
package io.github.shiftinglabs.shifting.app.agent;

import com.google.common.collect.ImmutableList;
import com.google.common.collect.ImmutableSet;
import io.github.shiftinglabs.shifting.agent.core.AgentTask;
import io.github.shiftinglabs.shifting.agent.core.AgentTaskDefaults;
import io.github.shiftinglabs.shifting.agent.core.RepositoryIdentity;
import io.github.shiftinglabs.shifting.agent.core.TaskId;
import io.github.shiftinglabs.shifting.agent.core.TaskWorktree;
import io.github.shiftinglabs.shifting.agent.core.TitleSource;
import io.github.shiftinglabs.shifting.agent.core.store.AgentTaskStore;
import io.github.shiftinglabs.shifting.agent.spi.AgentLaneId;
import io.github.shiftinglabs.shifting.agent.spi.AgentPermissionPolicy;
import io.github.shiftinglabs.shifting.agent.spi.AgentSessionRef;
import io.github.shiftinglabs.shifting.app.agent.runtime.AgentProperties;
import io.github.shiftinglabs.shifting.app.service.settings.ClaudeAccount;
import io.github.shiftinglabs.shifting.app.service.settings.ClaudeAccounts;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.attribute.FileTime;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.Optional;
import java.util.UUID;
import java.util.stream.Stream;

import static io.github.shiftinglabs.shifting.agent.core.AgentTaskFixtures.created;
import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

class TestClaudeTranscriptRetention
{
    @Test
    void protectsNestedActivityAndRemovesOnlyExpiredProjects(@TempDir Path home)
            throws IOException
    {
        Path projects = Files.createDirectories(home.resolve("projects"));
        Path resumed = Files.createDirectories(projects.resolve("resumed/thread/subagents")).resolve("child.jsonl");
        Path stale = Files.createDirectories(projects.resolve("expired/thread/subagents")).resolve("child.jsonl");
        Files.writeString(resumed, "started");
        Files.writeString(stale, "finished");
        Instant cutoff = Instant.now().minusSeconds(60);
        try (Stream<Path> entries = Files.walk(projects)) {
            for (Path entry : entries.toList()) {
                Files.setLastModifiedTime(entry, FileTime.from(cutoff.minusSeconds(60)));
            }
        }
        Files.writeString(resumed, "recent child output");

        ClaudeTranscriptRetention.pruneHome(home, cutoff, ImmutableSet.of());

        assertThat(resumed).hasContent("recent child output");
        assertThat(projects.resolve("expired")).doesNotExist();
    }

    @Test
    void keepsLinkedProjectsAndTargets(@TempDir Path root)
            throws IOException
    {
        Path home = root.resolve("profile");
        Path projects = Files.createDirectories(home.resolve("projects"));
        Path outside = Files.createDirectories(root.resolve("other"));
        Path evidence = Files.writeString(outside.resolve("child.jsonl"), "keep");
        Path link = Files.createSymbolicLink(projects.resolve("linked"), outside);
        Path project = Files.createDirectory(projects.resolve("real"));
        Path nested = Files.createSymbolicLink(project.resolve("subagent"), evidence);

        ClaudeTranscriptRetention.pruneHome(home, Instant.now().plusSeconds(60), ImmutableSet.of());

        assertThat(link).isSymbolicLink();
        assertThat(nested).isSymbolicLink();
        assertThat(evidence).hasContent("keep");
    }

    @Test
    void removesFreshConversationsOfCheckoutsThatAreGone(@TempDir Path root)
            throws IOException
    {
        Path home = root.resolve("profile");
        Path kept = Files.createDirectories(root.resolve("workspaces/kept"));
        Path gone = root.resolve("workspaces/gone");
        Path open = conversation(home, kept, "open");
        Path finished = conversation(home, gone, "finished");
        Files.writeString(Files.createDirectories(finished.resolveSibling("finished/subagents")).resolve("child.jsonl"), "child");
        // Its checkout moved or its disk is away: the task goes on with this conversation.
        Path continued = conversation(home, root.resolve("workspaces/moved"), "continued");
        // One helper of the same checkout says where it ran and another does not, so nothing shows that the checkout is gone.
        Path unclear = conversation(home, root.resolve("workspaces/unclear"), "clear");
        Files.writeString(unclear.resolveSibling("cut.jsonl"), "{\"cwd\":");

        ClaudeTranscriptRetention.pruneHome(home, Instant.now().minus(Duration.ofDays(30)), ImmutableSet.of("continued"));

        assertThat(open).exists();
        assertThat(finished.getParent()).doesNotExist();
        assertThat(continued).exists();
        assertThat(unclear).exists();
    }

    @Test
    void removesACheckoutsConversationsFromEveryAccountAsItGoes(@TempDir Path root)
            throws IOException
    {
        Path home = root.resolve("claude-home");
        Path gone = root.resolve("workspaces/task.one two");
        Path standing = Files.createDirectories(root.resolve("workspaces/standing"));
        Path other = root.resolve("workspaces/other");
        String id = UUID.randomUUID().toString();
        ClaudeAccount account = new ClaudeAccount(id, "Work", Optional.empty(), Optional.empty(), Optional.empty());
        ClaudeAccounts accounts = mock(ClaudeAccounts.class);
        when(accounts.list()).thenReturn(ImmutableList.of(account));
        AgentTaskStore tasks = mock(AgentTaskStore.class);
        TaskId taskId = TaskId.random();
        TaskWorktree worktree = new TaskWorktree(taskId, "workspace", new RepositoryIdentity("owner", "repo"), root.resolve("workspaces").resolve(taskId.toString()),
                "shifting/task/" + taskId, "a".repeat(40));
        AgentTask live = created(taskId, true, "Unfinished", TitleSource.USER, AgentLaneId.CLAUDE_CLI, worktree,
                AgentTaskDefaults.forPermission(AgentPermissionPolicy.AUTO), Instant.EPOCH)
                .withSessionReference(new AgentSessionRef(AgentLaneId.CLAUDE_CLI, 1, "live"), Instant.EPOCH);
        when(tasks.listLive()).thenReturn(ImmutableList.of(live));
        ClaudeTranscriptRetention retention = new ClaudeTranscriptRetention(
                new AgentProperties(root, Duration.ZERO, "token", "", root.resolve("codex-home"), "claude", home), accounts, tasks, Clock.systemUTC());
        Path main = conversation(home, gone, "main");
        Path named = conversation(home.resolve("accounts").resolve(id), gone, "named");
        Path elsewhere = conversation(home, other, "elsewhere");
        Path inUse = conversation(home, standing, "in-use");
        Path moved = conversation(home, root.resolve("workspaces/moved"), "live");

        retention.checkoutRemoved(gone);
        retention.checkoutRemoved(standing);
        retention.checkoutRemoved(root.resolve("workspaces/moved"));
        retention.checkoutRemoved(root.resolve("workspaces/never-used"));

        assertThat(main.getParent()).doesNotExist();
        assertThat(named.getParent()).doesNotExist();
        assertThat(elsewhere).exists();
        assertThat(inUse).exists();
        assertThat(moved).exists();
    }

    /** As Claude writes one: a folder named after the checkout, and the checkout itself a few lines into the file. */
    private static Path conversation(Path home, Path checkout, String session)
            throws IOException
    {
        Path project = Files.createDirectories(home.resolve("projects").resolve(checkout.toString().replaceAll("[^A-Za-z0-9]", "-")));
        return Files.writeString(project.resolve(session + ".jsonl"), """
                {"type":"queue-operation"}
                {"type":"user","cwd":"%s"}
                """.formatted(checkout));
    }
}
