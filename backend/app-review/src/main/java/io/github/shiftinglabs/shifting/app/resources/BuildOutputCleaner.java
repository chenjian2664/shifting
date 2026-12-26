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

import com.google.common.collect.ImmutableSet;
import io.github.shiftinglabs.shifting.agent.core.AgentTask;
import io.github.shiftinglabs.shifting.agent.core.TaskWorktree;
import io.github.shiftinglabs.shifting.agent.core.impl.AgentRuntimeRegistry;
import io.github.shiftinglabs.shifting.agent.core.store.AgentTaskStore;
import io.github.shiftinglabs.shifting.app.agent.runtime.AgentServingGate;
import io.github.shiftinglabs.shifting.app.review.IdeRuntimeService;
import io.github.shiftinglabs.shifting.app.utils.BackgroundWorker;
import io.github.shiftinglabs.shifting.app.workspace.WorkspacePaths;
import io.github.shiftinglabs.shifting.core.domain.Workspace;
import io.github.shiftinglabs.shifting.core.store.WorkspaceStore;
import jakarta.annotation.PreDestroy;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;

import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Stream;

import static com.google.common.collect.ImmutableList.toImmutableList;
import static io.github.shiftinglabs.shifting.app.utils.Directories.children;
import static io.github.shiftinglabs.shifting.app.utils.Directories.deleteAtLowPriority;
import static io.github.shiftinglabs.shifting.app.utils.Directories.modifiedAt;
import static java.nio.file.LinkOption.NOFOLLOW_LINKS;
import static java.nio.file.StandardCopyOption.ATOMIC_MOVE;
import static java.util.Objects.requireNonNull;

/**
 * Frees the build output of worktrees that nothing has used for three days. On a large project it is most of what a task holds, and the next
 * build makes it again. Only whole folders that Git ignores and that carry a build tool's own name go; any other ignored file may be the user's.
 */
@Service
public class BuildOutputCleaner
{
    static final Duration UNUSED = Duration.ofDays(3);
    private static final Logger log = LoggerFactory.getLogger(BuildOutputCleaner.class);
    private static final Set<String> BUILD_FOLDERS = ImmutableSet.of("target", "build", "node_modules", ".gradle", ".bun");
    private static final Duration DELETE_TIMEOUT = Duration.ofMinutes(30);

    private final AgentTaskStore tasks;
    private final WorkspaceStore workspaces;
    private final WorkspacePaths paths;
    private final IdeRuntimeService editors;
    private final ResourceDiskService disk;
    private final AgentRuntimeRegistry agents;
    private final AgentServingGate gate;
    private final Clock clock;
    private final BackgroundWorker worker = new BackgroundWorker("build-output-cleaner", log);

    public BuildOutputCleaner(AgentTaskStore tasks, WorkspaceStore workspaces, WorkspacePaths paths, IdeRuntimeService editors, ResourceDiskService disk,
            AgentRuntimeRegistry agents, AgentServingGate gate, Clock clock)
    {
        this.tasks = requireNonNull(tasks, "tasks is null");
        this.workspaces = requireNonNull(workspaces, "workspaces is null");
        this.paths = requireNonNull(paths, "paths is null");
        this.editors = requireNonNull(editors, "editors is null");
        this.disk = requireNonNull(disk, "disk is null");
        this.agents = requireNonNull(agents, "agents is null");
        this.gate = requireNonNull(gate, "gate is null");
        this.clock = requireNonNull(clock, "clock is null");
    }

    @Scheduled(initialDelayString = "PT10M", fixedDelayString = "PT6H", scheduler = "backgroundJobScheduler")
    public void clearUnused()
    {
        worker.runUnlessBusy("Unused build output could not be cleared", this::pass);
    }

    void pass()
    {
        // Until the last run's processes are accounted for, one of them may still be building.
        if (!gate.isReady()) {
            return;
        }
        for (Workspace workspace : workspaces.findAll()) {
            // On the worktrees' volume, invisible to Git, and gone with the repository when the workspace is deleted.
            Path cleared = paths.repository(workspace.id()).resolve(".git").resolve("shifting-cleared");
            tasks.listByWorkspace(workspace.id()).stream()
                    .filter(task -> task.ownsWorktree() && task.worktreeRemovedAt().isEmpty())
                    .flatMap(task -> task.taskWorktree().stream())
                    .forEach(worktree -> worker.attempt("Build output of task " + worktree.taskId() + " was kept", () -> clear(worktree, cleared)));
            // Also what an earlier pass had moved here when Shifting quit.
            if (Files.exists(cleared, NOFOLLOW_LINKS)) {
                if (!deleteAtLowPriority(cleared, DELETE_TIMEOUT)) {
                    log.warn("Some cleared build output is left in {} and goes in the next pass", cleared);
                }
                disk.invalidate();
            }
        }
    }

    private void clear(TaskWorktree worktree, Path cleared)
    {
        Instant before = clock.instant().minus(UNUSED);
        if (!unused(worktree, before)) {
            return;
        }
        List<Path> folders = disk.ignored(worktree.canonicalWorktree()).stream()
                .filter(folder -> BUILD_FOLDERS.contains(folder.getFileName().toString()) && Files.isDirectory(folder, NOFOLLOW_LINKS))
                .collect(toImmutableList());
        // A build or a shell that the user started in the worktree is on no task's record.
        if (folders.isEmpty() || folders.stream().anyMatch(folder -> writtenSince(folder, before)) || worksIn(worktree.canonicalWorktree())) {
            return;
        }
        synchronized (agents.taskLock(worktree.taskId())) {
            // Asked again under the lock that a turn takes to start, so nothing begins while the folders go.
            if (!unused(worktree, before)) {
                return;
            }
            try {
                Files.createDirectories(cleared);
                for (Path folder : folders) {
                    // Moved whole and deleted later: a half-deleted folder would mislead the next build, and the lock is held only for the moves.
                    Files.move(folder, cleared.resolve(UUID.randomUUID().toString()), ATOMIC_MOVE);
                }
            }
            catch (IOException failure) {
                throw new UncheckedIOException(failure);
            }
        }
        log.info("Cleared {} build folders of task {}, unused for {} days", folders.size(), worktree.taskId(), UNUSED.toDays());
    }

    /** Whether no task on the checkout, such as a review of it, has worked since then, and no editor has it open. */
    private boolean unused(TaskWorktree worktree, Instant before)
    {
        List<AgentTask> users = tasks.listByWorkspace(worktree.workspaceId()).stream()
                .filter(task -> task.worktreeRemovedAt().isEmpty() && task.taskWorktree().map(TaskWorktree::taskId).filter(worktree.taskId()::equals).isPresent())
                .collect(toImmutableList());
        return !users.isEmpty() && !editors.serverProcesses().containsKey(worktree.taskId())
                && users.stream().allMatch(task -> task.updatedAt().isBefore(before) && task.worktreeMutationClaim().isEmpty() && !task.developmentContinuationUnfinished());
    }

    private static boolean writtenSince(Path folder, Instant before)
    {
        return Stream.concat(Stream.of(folder), children(folder).stream()).anyMatch(path -> !modifiedAt(path).isBefore(before));
    }

    private static boolean worksIn(Path worktree)
    {
        try (Stream<ProcessHandle> processes = ProcessHandle.allProcesses()) {
            return processes.map(process -> WorkingDirectories.of(process.pid())).flatMap(Optional::stream).anyMatch(directory -> directory.startsWith(worktree));
        }
    }

    @PreDestroy
    public void close()
    {
        worker.close();
    }
}
