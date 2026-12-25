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
package io.github.shiftinglabs.shifting.app.steps;

import com.google.common.collect.ImmutableList;
import com.google.common.collect.ImmutableSet;
import io.github.shiftinglabs.shifting.agent.core.AgentTask;
import io.github.shiftinglabs.shifting.agent.core.TaskId;
import io.github.shiftinglabs.shifting.agent.core.store.AgentTaskStore;
import io.github.shiftinglabs.shifting.app.agent.RelatedWorkspaceWork;
import io.github.shiftinglabs.shifting.app.workspace.TaskPullRequestOwnership;
import io.github.shiftinglabs.shifting.core.domain.PullRequestStep;
import io.github.shiftinglabs.shifting.core.domain.PullRequestStep.Moment;
import io.github.shiftinglabs.shifting.core.domain.PullRequestStep.State;
import org.springframework.stereotype.Service;

import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.Set;

import static com.google.common.collect.ImmutableList.toImmutableList;
import static java.util.Objects.requireNonNull;

/** All that happens when a pull request merges, for the part of its page that lists it: its tickets, its steps and the tasks that wait for it. */
@Service
public class StepsReader
{
    private static final Set<State> WAITS_FOR_MERGE = ImmutableSet.of(State.IDEA, State.PLANNED);

    /**
     * @param steps in the order they were planned
     * @param waiting the tasks that go on by themselves once it merges
     */
    public record View(List<TicketSteps.Ticket> tickets, List<Planned> steps, List<Waiting> waiting) {}

    /**
     * A step as it stands now.
     *
     * @param waitsFor what holds it back although its moment has come
     * @param since when its moment was, while it asks the user because that is too long ago, or when the pull request closed without it
     * @param agent the agent account whose task planned it
     */
    public record Planned(PullRequestStep step, Optional<String> waitsFor, Optional<Instant> since, Optional<String> agent) {}

    public record Waiting(String workspaceId, String taskId, String title) {}

    /**
     * What a task planned for its pull request, each at the turn that did.
     *
     * @param tickets those that its merge sets to a status, or closes
     */
    public record InTask(List<Planned> steps, List<TicketSteps.Ruled> tickets) {}

    private final TicketSteps tickets;
    private final PullRequestSteps steps;
    private final RelatedWorkspaceWork related;
    private final TaskPullRequestOwnership ownership;
    private final AgentTaskStore tasks;

    public StepsReader(TicketSteps tickets, PullRequestSteps steps, RelatedWorkspaceWork related, TaskPullRequestOwnership ownership, AgentTaskStore tasks)
    {
        this.tickets = requireNonNull(tickets, "tickets is null");
        this.steps = requireNonNull(steps, "steps is null");
        this.related = requireNonNull(related, "related is null");
        this.ownership = requireNonNull(ownership, "ownership is null");
        this.tasks = requireNonNull(tasks, "tasks is null");
    }

    public View read(String workspaceId, int number)
    {
        Optional<Instant> closed = steps.closed(workspaceId, number);
        return new View(tickets.list(workspaceId, number), steps.list(workspaceId, number).stream()
                .map(step -> closed.isPresent() && WAITS_FOR_MERGE.contains(step.state()) && step.moment() == Moment.MERGED
                        ? new Planned(step.in(State.LEFT_OUT, Optional.empty(), step.updatedAt()), Optional.empty(), closed, Optional.empty()) : read(step))
                .collect(toImmutableList()), waiting(workspaceId, number));
    }

    public InTask ofTask(String taskId)
    {
        return new InTask(steps.listByTask(taskId).stream().map(this::read).collect(toImmutableList()),
                tasks.find(TaskId.valueOf(taskId)).filter(task -> task.workspaceId().isPresent()).map(tickets::ruledInTurns).orElse(ImmutableList.of()));
    }

    public Planned read(PullRequestStep step)
    {
        return new Planned(step, step.state() == State.PLANNED ? steps.work(step.action()).waitsFor(step.action()) : Optional.empty(),
                step.state() == State.ASKS ? PullRequestSteps.moment(step, steps.pullRequest(step)) : Optional.empty(),
                step.taskId().flatMap(task -> tasks.find(TaskId.valueOf(task))).map(task -> task.laneId().value()));
    }

    private List<Waiting> waiting(String workspaceId, int number)
    {
        ImmutableList.Builder<Waiting> waiting = ImmutableList.builder();
        for (RelatedWorkspaceWork.Link link : related.waiting(workspaceId)) {
            Optional<AgentTask> split = tasks.find(TaskId.valueOf(link.targetTaskId()));
            if (split.flatMap(ownership::linkedPullRequest).filter(pull -> pull.number() == number).isPresent()) {
                tasks.find(TaskId.valueOf(link.sourceTaskId())).ifPresent(task -> waiting.add(new Waiting(workspaceId, task.id().toString(), task.title())));
            }
        }
        return waiting.build();
    }
}
