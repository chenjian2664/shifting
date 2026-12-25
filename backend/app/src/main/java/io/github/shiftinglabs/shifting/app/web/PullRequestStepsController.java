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
package io.github.shiftinglabs.shifting.app.web;

import io.github.shiftinglabs.shifting.app.items.PullRequestTickets;
import io.github.shiftinglabs.shifting.app.steps.PullRequestMessages;
import io.github.shiftinglabs.shifting.app.steps.PullRequestSteps;
import io.github.shiftinglabs.shifting.app.steps.StepsReader;
import io.github.shiftinglabs.shifting.app.steps.StepsReader.InTask;
import io.github.shiftinglabs.shifting.app.steps.StepsReader.Planned;
import io.github.shiftinglabs.shifting.app.steps.StepsReader.View;
import io.github.shiftinglabs.shifting.app.steps.TicketSteps;
import io.github.shiftinglabs.shifting.core.domain.CloseRule;
import io.github.shiftinglabs.shifting.core.domain.GoalItemKind;
import io.github.shiftinglabs.shifting.core.domain.PullRequestStep.Moment;
import io.github.shiftinglabs.shifting.core.domain.StepAction;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

import java.util.List;
import java.util.Optional;

import static java.util.Objects.requireNonNull;

/** What happens when a pull request merges, as its page and the conversation that planned it show and change it. */
@RestController
@RequestMapping("/api/workspaces/{workspaceId}")
public class PullRequestStepsController
{
    private final StepsReader reader;
    private final PullRequestSteps steps;
    private final TicketSteps tickets;
    private final PullRequestMessages messages;
    private final PullRequestTickets behind;

    public PullRequestStepsController(StepsReader reader, PullRequestSteps steps, TicketSteps tickets, PullRequestMessages messages, PullRequestTickets behind)
    {
        this.reader = requireNonNull(reader, "reader is null");
        this.steps = requireNonNull(steps, "steps is null");
        this.tickets = requireNonNull(tickets, "tickets is null");
        this.messages = requireNonNull(messages, "messages is null");
        this.behind = requireNonNull(behind, "behind is null");
    }

    public record NewStep(Moment moment, StepAction action) {}

    public record ChangedStep(long revision, Moment moment, StepAction action) {}

    public record TicketRule(GoalItemKind kind, String key, long revision, Optional<CloseRule> rule) {}

    @GetMapping("/pull-requests/{number}/steps")
    public View read(@PathVariable String workspaceId, @PathVariable int number)
    {
        return reader.read(workspaceId, number);
    }

    @PostMapping("/pull-requests/{number}/steps")
    public Planned add(@PathVariable String workspaceId, @PathVariable int number, @RequestBody NewStep request)
    {
        return reader.read(steps.add(workspaceId, number, request.moment(), request.action()));
    }

    @GetMapping("/tasks/{taskId}/steps")
    public InTask ofTask(@PathVariable String workspaceId, @PathVariable String taskId)
    {
        return reader.ofTask(taskId);
    }

    @PutMapping("/steps/{id}")
    public Planned change(@PathVariable String workspaceId, @PathVariable String id, @RequestBody ChangedStep request)
    {
        return reader.read(steps.change(own(workspaceId, id), request.revision(), request.moment(), request.action()));
    }

    /** The user adds an agent's idea, or sends what waited for their click. */
    @PostMapping("/steps/{id}/send")
    public void send(@PathVariable String workspaceId, @PathVariable String id, @RequestParam long revision)
    {
        steps.send(own(workspaceId, id), revision);
    }

    /** The user looked, and what nobody knew of is there. */
    @PostMapping("/steps/{id}/found")
    public void found(@PathVariable String workspaceId, @PathVariable String id, @RequestParam long revision)
    {
        steps.found(own(workspaceId, id), revision);
    }

    @DeleteMapping("/steps/{id}")
    public void leaveOut(@PathVariable String workspaceId, @PathVariable String id, @RequestParam long revision)
    {
        steps.leaveOut(own(workspaceId, id), revision);
    }

    /** The step's id, when it was planned in this workspace. */
    private String own(String workspaceId, String id)
    {
        if (!steps.require(id).workspaceId().equals(workspaceId)) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "This step belongs to another workspace");
        }
        return id;
    }

    /**
     * The conversations that belong to the pull request's work.
     *
     * @param automatic whether its open page asks by itself
     */
    @GetMapping("/pull-requests/{number}/messages")
    public List<PullRequestMessages.Message> messages(@PathVariable String workspaceId, @PathVariable int number, @RequestParam(defaultValue = "false") boolean automatic)
    {
        return messages.list(workspaceId, number, automatic);
    }

    /**
     * The Jira tickets behind the pull request with how many of their comments are new, as saved. Jira is asked behind the answer, so the next one
     * has what came of it.
     *
     * @param automatic whether its open page asks by itself, which leaves Jira alone in quiet hours
     */
    @GetMapping("/pull-requests/{number}/ticket-news")
    public List<PullRequestTickets.News> news(@PathVariable String workspaceId, @PathVariable int number, @RequestParam(defaultValue = "false") boolean automatic)
    {
        List<PullRequestTickets.News> saved = behind.newComments(workspaceId, number);
        behind.opened(workspaceId, number, automatic);
        return saved;
    }

    /** Without a rule nothing happens to the ticket at the end, and the comment that the start of a task chose does not go out either. */
    @PutMapping("/pull-requests/{number}/ticket-rule")
    public void rule(@PathVariable String workspaceId, @PathVariable int number, @RequestBody TicketRule request)
    {
        tickets.set(workspaceId, number, request.kind(), request.key(), request.revision(), request.rule());
    }

    @DeleteMapping("/pull-requests/{number}/ticket-comment")
    public void dropComment(@PathVariable String workspaceId, @PathVariable int number, @RequestParam String workItemId)
    {
        tickets.dropComment(workspaceId, workItemId);
    }

    @PostMapping("/pull-requests/{number}/ticket-comment")
    public void commentAgain(@PathVariable String workspaceId, @PathVariable int number, @RequestParam String workItemId, @RequestParam String taskId)
    {
        tickets.commentAgain(workspaceId, number, workItemId, taskId);
    }

    /** The user looked, and the comment that nobody confirmed is there. */
    @PostMapping("/pull-requests/{number}/ticket-comment/found")
    public void commentFound(@PathVariable String workspaceId, @PathVariable int number, @RequestParam String workItemId, @RequestParam String taskId)
    {
        tickets.commentFound(workspaceId, number, workItemId, taskId);
    }
}
