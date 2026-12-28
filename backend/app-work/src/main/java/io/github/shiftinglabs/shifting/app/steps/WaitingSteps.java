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
import com.google.common.collect.Multimaps;
import io.github.shiftinglabs.shifting.agent.core.AgentTask;
import io.github.shiftinglabs.shifting.agent.core.TaskId;
import io.github.shiftinglabs.shifting.agent.core.store.AgentTaskStore;
import io.github.shiftinglabs.shifting.app.composer.ComposerItems;
import io.github.shiftinglabs.shifting.core.domain.PullRequest;
import io.github.shiftinglabs.shifting.core.domain.PullRequestStep;
import io.github.shiftinglabs.shifting.core.domain.PullRequestStep.State;
import io.github.shiftinglabs.shifting.core.domain.StepAction;
import io.github.shiftinglabs.shifting.core.domain.StepAction.Email;
import io.github.shiftinglabs.shifting.core.domain.StepAction.NewTicket;
import io.github.shiftinglabs.shifting.core.domain.StepAction.NextTask;
import io.github.shiftinglabs.shifting.core.domain.StepAction.SlackMessage;
import io.github.shiftinglabs.shifting.core.domain.StepAction.TicketComment;
import org.springframework.stereotype.Service;

import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.function.UnaryOperator;

import static com.google.common.collect.ImmutableList.toImmutableList;
import static java.util.Objects.requireNonNull;

/**
 * The steps that wait for the user's click after their moment, each as a question that its button answers. The Mac's Home and the phone take the
 * words from here, so both ask the same.
 */
@Service
public class WaitingSteps
{
    /**
     * What waits for one pull request.
     *
     * @param key the pull request's, or the task's while it has none
     * @param repository the pull request's; empty, like its number, while the task has none
     * @param taskId the task that has no pull request yet
     */
    public record Waiting(String key, String workspaceId, Optional<String> repository, Optional<Integer> number, Optional<String> taskId, String title, List<Asked> steps) {}

    /**
     * @param words all that goes out, to the letter
     * @param button the answer that does it
     * @param doing what Shifting does then, such as "Sending message"
     * @param done the same once it is done
     * @param since when its moment was
     */
    public record Asked(PullRequestStep step, String question, String words, String button, String doing, String done, Optional<Instant> since) {}

    private final PullRequestSteps steps;
    private final StepRunner runner;
    private final AgentTaskStore tasks;

    public WaitingSteps(PullRequestSteps steps, StepRunner runner, AgentTaskStore tasks)
    {
        this.steps = requireNonNull(steps, "steps is null");
        this.runner = requireNonNull(runner, "runner is null");
        this.tasks = requireNonNull(tasks, "tasks is null");
    }

    public List<Waiting> list()
    {
        return Multimaps.index(steps.waiting(), step -> step.pullRequest().or(step::taskId).orElseThrow()).asMap().entrySet().stream()
                .map(group -> waiting(group.getKey(), ImmutableList.copyOf(group.getValue()))).collect(toImmutableList());
    }

    /** The user's click on what still waits: it is done at once. The answer is how it ended. */
    public PullRequestStep send(String id, long revision)
    {
        return runner.send(id, revision);
    }

    /** The user looked, and what nobody knew of is there. */
    public PullRequestStep found(String id, long revision)
    {
        return steps.found(id, revision);
    }

    public PullRequestStep leaveOut(String id, long revision)
    {
        steps.leaveOut(id, revision);
        return steps.require(id);
    }

    private Waiting waiting(String key, List<PullRequestStep> waiting)
    {
        PullRequestStep first = waiting.getFirst();
        Optional<PullRequest> pull = steps.pullRequest(first);
        Optional<AgentTask> task = pull.isPresent() ? Optional.empty() : first.taskId().flatMap(id -> tasks.find(TaskId.valueOf(id)));
        return new Waiting(key, first.workspaceId(), pull.map(PullRequest::repo), pull.map(PullRequest::number), task.map(found -> found.id().toString()),
                pull.map(PullRequest::title).or(() -> task.map(AgentTask::title)).orElse("A task that is gone"),
                waiting.stream().map(step -> asked(step, pull)).collect(toImmutableList()));
    }

    private static Asked asked(PullRequestStep step, Optional<PullRequest> pull)
    {
        Verb verb = verb(step.action());
        String button = step.state() == State.FAILED ? "Try again" : step.state() == State.UNSURE ? verb.button() + " again" : verb.button();
        return new Asked(step, question(step), words(PullRequestSteps.addressed(step.action(), pull)), button, verb.doing(), verb.done(), PullRequestSteps.moment(step, pull));
    }

    private static String question(PullRequestStep step)
    {
        String what = switch (step.moment()) {
            case MERGED -> " that it merged?";
            case OPENED -> " that it opened?";
            case NOW -> "?";
        };
        return switch (step.action()) {
            case SlackMessage message -> "Tell " + message.to() + what;
            case Email mail -> "Email " + Email.people(mail.to(), mail.cc(), UnaryOperator.identity()) + what;
            case TicketComment comment -> "Comment on " + comment.key() + "?";
            case NewTicket ticket -> "Create a ticket in " + ticket.project() + ticket.relates().map(key -> " that relates to " + key).orElse("") + "?";
            case NextTask task -> "Start “" + task.title() + "”?";
        };
    }

    private static String words(StepAction action)
    {
        return switch (action) {
            case SlackMessage message -> message.text();
            case TicketComment comment -> comment.text();
            // Its first message names that, too, which decides what the task may open.
            case NextTask task -> task.text() + (task.picks().isEmpty() ? "" : "\n\nWhat it is about: " + ComposerItems.shown(String.join(", ", task.picks())));
            case NewTicket ticket -> ticket.title() + (ticket.body().isBlank() ? "" : "\n\n" + ticket.body());
            case Email mail -> "From: " + mail.from() + "\nTo: " + String.join(", ", mail.to()) + (mail.cc().isEmpty() ? "" : "\nCc: " + String.join(", ", mail.cc()))
                    + "\nSubject: " + mail.subject() + "\n\n" + mail.body();
        };
    }

    /** What a step does, on its button, while it is under way and once it is done. */
    private record Verb(String button, String doing, String done) {}

    private static Verb verb(StepAction action)
    {
        return switch (action) {
            case SlackMessage _ -> new Verb("Send", "Sending message", "Message sent");
            case Email _ -> new Verb("Send", "Sending email", "Email sent");
            case TicketComment _ -> new Verb("Comment", "Posting comment", "Comment posted");
            case NewTicket _ -> new Verb("Create", "Creating ticket", "Ticket created");
            case NextTask _ -> new Verb("Start", "Starting task", "Task started");
        };
    }
}
