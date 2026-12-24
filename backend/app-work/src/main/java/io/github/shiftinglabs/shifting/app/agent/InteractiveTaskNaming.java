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

import io.github.shiftinglabs.shifting.agent.core.AgentEventOutboxEntry;
import io.github.shiftinglabs.shifting.agent.core.AgentEventPayload;
import io.github.shiftinglabs.shifting.agent.core.AgentEventService;
import io.github.shiftinglabs.shifting.agent.core.AgentTask;
import io.github.shiftinglabs.shifting.agent.core.AgentTaskDefaults;
import io.github.shiftinglabs.shifting.agent.core.AgentTaskTitleService;
import io.github.shiftinglabs.shifting.agent.core.EventId;
import io.github.shiftinglabs.shifting.agent.core.SendTiming;
import io.github.shiftinglabs.shifting.agent.core.SentWords;
import io.github.shiftinglabs.shifting.agent.core.TaskId;
import io.github.shiftinglabs.shifting.agent.core.TaskState;
import io.github.shiftinglabs.shifting.agent.core.TaskTitles;
import io.github.shiftinglabs.shifting.agent.core.TitleSource;
import io.github.shiftinglabs.shifting.agent.core.TurnId;
import io.github.shiftinglabs.shifting.agent.core.impl.AgentRuntimeRegistry;
import io.github.shiftinglabs.shifting.agent.core.store.AgentEventOutboxStore;
import io.github.shiftinglabs.shifting.agent.core.store.AgentTaskStore;
import io.github.shiftinglabs.shifting.agent.core.store.AgentUnitOfWork;
import io.github.shiftinglabs.shifting.agent.spi.AgentLaneId;
import io.github.shiftinglabs.shifting.app.agent.runtime.TaskRequests;
import io.github.shiftinglabs.shifting.app.composer.ComposerItems;
import io.github.shiftinglabs.shifting.app.workspace.WorkspaceHostingService;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.stereotype.Component;

import java.time.Clock;
import java.time.Instant;
import java.util.Optional;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.Executor;
import java.util.stream.Stream;

import static com.google.common.base.Preconditions.checkArgument;
import static io.github.shiftinglabs.shifting.app.config.AsyncConfig.IO_EXECUTOR;
import static java.util.Objects.requireNonNull;
import static java.util.stream.Collectors.joining;

/** Optional naming starts only after a turn has been accepted; it never delays Send. */
@Component
public class InteractiveTaskNaming
{
    private static final Logger log = LoggerFactory.getLogger(InteractiveTaskNaming.class);

    private final AgentTaskTitleService names;
    private final AgentTaskStore tasks;
    private final TaskRequests requests;
    private final AgentRuntimeRegistry runtime;
    private final ObjectProvider<DevelopmentBranchService> branches;
    private final WorkspaceHostingService hosting;
    private final Executor executor;
    private final Clock clock;
    private final AgentUnitOfWork unitOfWork;
    private final AgentEventOutboxStore outbox;
    private final AgentEventService events;
    private final Set<TaskId> running = ConcurrentHashMap.newKeySet();

    public InteractiveTaskNaming(AgentTaskTitleService names, AgentTaskStore tasks, TaskRequests requests, AgentRuntimeRegistry runtime,
            ObjectProvider<DevelopmentBranchService> branches, WorkspaceHostingService hosting, @Qualifier(IO_EXECUTOR) Executor executor, Clock clock,
            AgentUnitOfWork unitOfWork, AgentEventOutboxStore outbox, AgentEventService events)
    {
        this.names = requireNonNull(names, "names is null");
        this.tasks = requireNonNull(tasks, "tasks is null");
        this.requests = requireNonNull(requests, "requests is null");
        this.runtime = requireNonNull(runtime, "runtime is null");
        this.branches = requireNonNull(branches, "branches is null");
        this.hosting = requireNonNull(hosting, "hosting is null");
        this.executor = requireNonNull(executor, "executor is null");
        this.clock = requireNonNull(clock, "clock is null");
        this.unitOfWork = requireNonNull(unitOfWork, "unitOfWork is null");
        this.outbox = requireNonNull(outbox, "outbox is null");
        this.events = requireNonNull(events, "events is null");
    }

    /**
     * Names the task and its branch after {@code context}. Everyone sees the branch of a public repository, so there only the user's own
     * {@code words} name it, and only when they hold no picked item, whose title other people wrote.
     */
    public void schedule(TaskId taskId, AgentLaneId laneId, AgentTaskDefaults defaults, String context, String words)
    {
        if (!running.add(taskId)) {
            return;
        }
        try {
            executor.execute(() -> generate(taskId, laneId, defaults, context, words));
        }
        catch (RuntimeException failure) {
            running.remove(taskId);
            log.debug("Keeping the provisional name for task {}", taskId, failure);
        }
    }

    /** What a public branch may be named by: a message from an older app does not say what the user typed, and may hold a page. */
    static String typed(SentWords message)
    {
        return message.typed().isPresent() ? message.words() : "";
    }

    /** A later message retries background naming that failed or never finished; like the first attempt, it never fails Send. */
    public void retry(TaskId taskId, SentWords message)
    {
        try {
            tasks.find(taskId)
                    .filter(task -> task.titleSource() == TitleSource.PROVISIONAL && branches.getObject().hasInitialBranch(task))
                    .ifPresent(task -> schedule(taskId, task.laneId(), task.defaults(), "Earlier request: " + task.title() + "\n\nLatest request:\n" + message.text(),
                            Stream.concat(requests.read(taskId).stream().map(TaskRequests.Request::message), Stream.of(message)).map(InteractiveTaskNaming::typed)
                                    .filter(words -> !words.isBlank()).distinct().collect(joining("\n\n"))));
        }
        catch (RuntimeException failure) {
            log.debug("Keeping the provisional name for task {}", taskId, failure);
        }
    }

    /** The agent may name the task in any user turn until both its title and its own branch have left their initial names. */
    public boolean renamable(AgentTask task)
    {
        return task.titleSource() == TitleSource.PROVISIONAL || branches.getObject().hasInitialBranch(task);
    }

    private void generate(TaskId taskId, AgentLaneId laneId, AgentTaskDefaults defaults, String context, String words)
    {
        try {
            Optional<AgentTask> unnamed = tasks.find(taskId).filter(task -> task.state() == TaskState.OPEN && task.titleSource() == TitleSource.PROVISIONAL);
            if (unnamed.isEmpty()) {
                return;
            }
            boolean publicBranch = unnamed.flatMap(AgentTask::workspaceId).filter(hosting::publishesPublicly).isPresent();
            boolean typed = !words.isBlank() && ComposerItems.picked(words).isEmpty();
            SendTiming.mark("task.naming.background.begin", taskId, "-");
            names.generate(laneId, defaults, publicBranch && typed ? words : context).ifPresent(generated -> {
                synchronized (runtime.taskLock(taskId)) {
                    tasks.find(taskId).filter(task -> task.state() == TaskState.OPEN && task.titleSource() == TitleSource.PROVISIONAL).ifPresent(task -> {
                        retitle(task, generated.title());
                        if (typed || !publicBranch) {
                            branches.getObject().propose(taskId, generated.branch());
                        }
                    });
                }
            });
        }
        catch (RuntimeException failure) {
            log.debug("Keeping the current name for task {}", taskId, failure);
        }
        finally {
            SendTiming.mark("task.naming.background.end", taskId, "-");
            running.remove(taskId);
        }
    }

    /** The working agent names the change once it knows it, replacing a generated title but never a person's. */
    public String rename(TaskId taskId, TurnId turnId, String title, Optional<String> suffix)
    {
        checkArgument(title.equals(TaskTitles.generated(title)), "title must be plain text of at most %s characters without final punctuation", TaskTitles.MAX_LENGTH);
        synchronized (runtime.taskLock(taskId)) {
            String branch = suffix.map(value -> branches.getObject().rename(taskId, turnId, value)).orElse("Kept the current branch.");
            AgentTask task = tasks.find(taskId).orElseThrow(() -> new IllegalStateException("The task no longer exists"));
            if (task.titleSource() == TitleSource.USER) {
                return "Kept the user's task title: " + task.title() + ". " + branch;
            }
            retitle(task, title);
            return "Renamed the task: " + title + ". " + branch;
        }
    }

    private void retitle(AgentTask task, String title)
    {
        Instant now = Instant.now(clock);
        AgentEventOutboxEntry event = AgentEventOutboxEntry.pendingLifecycle(EventId.random(), task.id(), Optional.empty(),
                AgentEventPayload.LifecyclePhase.TITLE_UPDATED, "Task title updated", now);
        unitOfWork.execute(() -> {
            tasks.update(task.withTitle(title, TitleSource.AGENT, now));
            outbox.insert(event);
            return null;
        });
        events.drain(event.eventId());
    }
}
