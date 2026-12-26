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
package io.github.shiftinglabs.shifting.app.resources;

import com.google.common.collect.ImmutableList;
import com.google.common.collect.ImmutableMap;
import io.github.shiftinglabs.shifting.agent.core.AgentTask;
import io.github.shiftinglabs.shifting.agent.core.AgentTaskDefaults;
import io.github.shiftinglabs.shifting.agent.core.RepositoryIdentity;
import io.github.shiftinglabs.shifting.agent.core.TaskId;
import io.github.shiftinglabs.shifting.agent.core.TaskWorktree;
import io.github.shiftinglabs.shifting.agent.core.TitleSource;
import io.github.shiftinglabs.shifting.agent.core.WorktreeMutationClaim;
import io.github.shiftinglabs.shifting.agent.core.impl.AgentRuntimeRegistry;
import io.github.shiftinglabs.shifting.agent.core.store.AgentTaskStore;
import io.github.shiftinglabs.shifting.agent.spi.AgentLaneId;
import io.github.shiftinglabs.shifting.agent.spi.AgentPermissionPolicy;
import io.github.shiftinglabs.shifting.app.agent.runtime.AgentProperties;
import io.github.shiftinglabs.shifting.app.agent.runtime.AgentServingGate;
import io.github.shiftinglabs.shifting.app.git.command.GitCommandRunner;
import io.github.shiftinglabs.shifting.app.review.IdeRuntimeService;
import io.github.shiftinglabs.shifting.app.workspace.OldWorkspaceFolderService;
import io.github.shiftinglabs.shifting.app.workspace.WorkspacePaths;
import io.github.shiftinglabs.shifting.core.domain.Workspace;
import io.github.shiftinglabs.shifting.core.store.WorkspaceStore;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.mockito.MockMakers;

import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.attribute.FileTime;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Optional;
import java.util.concurrent.TimeUnit;
import java.util.stream.Stream;

import static io.github.shiftinglabs.shifting.agent.core.AgentTaskFixtures.created;
import static org.assertj.core.api.Assertions.assertThat;
import static org.junit.jupiter.api.Assumptions.assumeTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;
import static org.mockito.Mockito.withSettings;

final class TestBuildOutputCleaner
{
    private static final String WORKSPACE = "w1";
    private static final Instant NOW = Instant.parse("2026-12-20T10:00:00Z");
    private static final Instant LONG_AGO = NOW.minus(BuildOutputCleaner.UNUSED).minusSeconds(60);

    private final TaskId taskId = TaskId.random();
    private final AgentTaskStore tasks = mock(AgentTaskStore.class);
    private final IdeRuntimeService editors = mock(IdeRuntimeService.class);
    private final AgentServingGate gate = mock(AgentServingGate.class, withSettings().mockMaker(MockMakers.INLINE));
    private final AgentRuntimeRegistry agents = new AgentRuntimeRegistry(tasks, ignored -> {}, ignored -> false, true);
    private Path worktree;
    private Path repository;
    private BuildOutputCleaner cleaner;

    @BeforeEach
    void setUp(@TempDir Path temporary)
            throws IOException
    {
        Path root = temporary.toRealPath().resolve("workspaces");
        WorkspacePaths paths = new WorkspacePaths(root.toString());
        repository = Files.createDirectories(paths.repository(WORKSPACE));
        GitCommandRunner git = new GitCommandRunner();
        run(git, repository, "init", "-q");
        run(git, repository, "-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-q", "--allow-empty", "-m", "start");
        worktree = paths.worktrees(WORKSPACE).resolve(taskId.toString());
        run(git, repository, "worktree", "add", "-q", "-b", "shifting/task/" + taskId, worktree.toString());
        write(".gitignore", "target/\nnode_modules/\n.env\nnotes/\n");
        write("module/pom.xml", "<project/>");
        write("module/target/classes/Main.class", "x");
        write("web/node_modules/lib/index.js", "x");
        write("web/build/kept.txt", "not ignored");
        write("notes/plan.md", "mine");
        write(".env", "mine");
        write("src/Main.java", "changed, not committed");
        age(LONG_AGO);

        Workspace workspace = mock(Workspace.class, withSettings().mockMaker(MockMakers.INLINE));
        when(workspace.id()).thenReturn(WORKSPACE);
        WorkspaceStore workspaces = mock(WorkspaceStore.class);
        when(workspaces.findAll()).thenReturn(ImmutableList.of(workspace));
        when(tasks.find(any())).thenReturn(Optional.empty());
        when(editors.serverProcesses()).thenReturn(ImmutableMap.of());
        when(gate.isReady()).thenReturn(true);
        Clock clock = Clock.fixed(NOW, ZoneOffset.UTC);
        AgentProperties properties = new AgentProperties(temporary.resolve("runtime"), Duration.ofHours(1), "test-session", "codex", temporary.resolve("codex"), "claude",
                temporary.resolve("claude"));
        ResourceDiskService disk = new ResourceDiskService(tasks, workspaces, paths, editors, mock(OldWorkspaceFolderService.class), git, properties, "", clock);
        cleaner = new BuildOutputCleaner(tasks, workspaces, paths, editors, disk, agents, gate, clock);
        saved(task(taskId, true, LONG_AGO));
    }

    @AfterEach
    void close()
    {
        cleaner.close();
        agents.close();
    }

    @Test
    void clearsOnlyBuildFoldersThatGitIgnores()
    {
        // What a pass had moved away when Shifting quit.
        write(repository.resolve(".git/shifting-cleared/left/old.class"), "x");

        cleaner.pass();

        assertThat(worktree.resolve("module/target")).doesNotExist();
        assertThat(worktree.resolve("web/node_modules")).doesNotExist();
        assertThat(worktree.resolve("web/build/kept.txt")).exists();
        assertThat(worktree.resolve("notes/plan.md")).exists();
        assertThat(worktree.resolve(".env")).exists();
        assertThat(worktree.resolve("src/Main.java")).hasContent("changed, not committed");
        assertThat(repository.resolve(".git/shifting-cleared")).doesNotExist();
    }

    @Test
    void keepsTheBuildOfATaskUsedInTheLastThreeDaysOrStillAtWork()
    {
        saved(task(taskId, true, NOW.minus(BuildOutputCleaner.UNUSED)));
        cleaner.pass();
        assertKept();

        saved(task(taskId, true, LONG_AGO).claimWorktreeMutation(WorktreeMutationClaim.localRun("run", LONG_AGO), LONG_AGO));
        cleaner.pass();
        assertKept();
    }

    @Test
    void keepsTheBuildWhileAReviewOfTheSameCheckoutIsInUse()
    {
        saved(task(taskId, true, LONG_AGO), task(TaskId.random(), false, NOW));

        cleaner.pass();

        assertKept();
    }

    @Test
    void keepsTheBuildWhileItsEditorIsOpenOrBeforeTheAppServes()
    {
        when(editors.serverProcesses()).thenReturn(ImmutableMap.of(taskId, 1L));
        cleaner.pass();
        assertKept();

        when(editors.serverProcesses()).thenReturn(ImmutableMap.of());
        when(gate.isReady()).thenReturn(false);
        cleaner.pass();
        assertKept();
    }

    @Test
    void keepsABuildTheUserRanByHand()
            throws IOException
    {
        write("module/target/app.jar", "x");
        Files.setLastModifiedTime(worktree.resolve("module/target/app.jar"), FileTime.from(NOW.minusSeconds(60)));
        Files.setLastModifiedTime(worktree.resolve("module/target"), FileTime.from(LONG_AGO));

        cleaner.pass();

        assertKept();
    }

    @Test
    void keepsTheBuildWhileAProcessWorksInTheWorktree()
            throws Exception
    {
        Process shell = new ProcessBuilder("/bin/sleep", "60").directory(worktree.resolve("src").toFile()).start();
        try {
            assumeTrue(WorkingDirectories.of(shell.pid()).isPresent());
            cleaner.pass();
            assertKept();
        }
        finally {
            shell.destroyForcibly().waitFor(10, TimeUnit.SECONDS);
        }

        cleaner.pass();
        assertThat(worktree.resolve("module/target")).doesNotExist();
    }

    private void assertKept()
    {
        assertThat(worktree.resolve("module/target/classes/Main.class")).exists();
        assertThat(worktree.resolve("web/node_modules/lib/index.js")).exists();
    }

    private void saved(AgentTask... stored)
    {
        when(tasks.listByWorkspace(WORKSPACE)).thenReturn(ImmutableList.copyOf(stored));
    }

    private AgentTask task(TaskId id, boolean interactive, Instant updatedAt)
    {
        TaskWorktree checkout = new TaskWorktree(taskId, WORKSPACE, new RepositoryIdentity("owner", "repo"), worktree, "shifting/task/" + taskId, "a".repeat(40));
        return created(id, interactive, "Task", TitleSource.USER, AgentLaneId.CLAUDE_CLI, checkout, AgentTaskDefaults.forPermission(AgentPermissionPolicy.AUTO), updatedAt);
    }

    private void write(String file, String content)
    {
        write(worktree.resolve(file), content);
    }

    private static void write(Path file, String content)
    {
        try {
            Files.createDirectories(file.getParent());
            Files.writeString(file, content);
        }
        catch (IOException failure) {
            throw new UncheckedIOException(failure);
        }
    }

    private void age(Instant modifiedAt)
            throws IOException
    {
        List<Path> files;
        try (Stream<Path> walked = Files.walk(worktree)) {
            files = walked.toList();
        }
        for (Path file : files) {
            Files.setLastModifiedTime(file, FileTime.from(modifiedAt));
        }
    }

    private static void run(GitCommandRunner git, Path directory, String... arguments)
    {
        assertThat(git.run(directory, arguments).successful()).isTrue();
    }
}
