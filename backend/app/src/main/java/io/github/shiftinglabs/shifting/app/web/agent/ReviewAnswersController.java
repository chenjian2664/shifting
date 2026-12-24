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
package io.github.shiftinglabs.shifting.app.web.agent;

import io.github.shiftinglabs.shifting.agent.core.AgentTask;
import io.github.shiftinglabs.shifting.agent.core.AgentTaskService;
import io.github.shiftinglabs.shifting.agent.core.TaskId;
import io.github.shiftinglabs.shifting.app.agenda.AgendaRefs;
import io.github.shiftinglabs.shifting.app.answers.AnswersView;
import io.github.shiftinglabs.shifting.app.answers.ReviewAnswers;
import io.github.shiftinglabs.shifting.app.home.PullDecisions;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

import java.util.Optional;

import static java.util.Objects.requireNonNull;

/** The answers to reviewers an agent prepared in a pull request's task, and the user's clicks on their card. */
@RestController
@RequestMapping("/agent/tasks/{taskId}/answers")
public class ReviewAnswersController
{
    private final AgentTaskService tasks;
    private final ReviewAnswers answers;
    private final PullDecisions pulls;

    public ReviewAnswersController(AgentTaskService tasks, ReviewAnswers answers, PullDecisions pulls)
    {
        this.tasks = requireNonNull(tasks, "tasks is null");
        this.answers = requireNonNull(answers, "answers is null");
        this.pulls = requireNonNull(pulls, "pulls is null");
    }

    /** What the card shows; nothing once the answers were sent, given up or settled on the pull request. */
    @GetMapping
    public ResponseEntity<AnswersView> read(@PathVariable String taskId, @RequestParam String workspaceId)
    {
        return answers.view(task(workspaceId, taskId)).map(ResponseEntity::ok).orElseGet(() -> ResponseEntity.noContent().build());
    }

    /** Pushes the commit the card showed and posts the replies as they stand on it. */
    @PostMapping("/send")
    public ReviewAnswers.Sent send(@PathVariable String taskId, @RequestParam String workspaceId, @RequestBody ReviewAnswers.Click click)
    {
        return answers.send(task(workspaceId, taskId), click);
    }

    /** Sends nothing. What it was about asks no more on Home until something new happens to the pull request. */
    @PostMapping("/keep")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void keep(@PathVariable String taskId, @RequestParam String workspaceId)
    {
        AgentTask task = task(workspaceId, taskId);
        Optional<AnswersView> view = answers.view(task);
        answers.keep(task);
        view.ifPresent(kept -> pulls.clear(AgendaRefs.pull(kept.repo(), kept.number())));
    }

    /** What the user wants changed about the answer to one comment, or about the fix, whose id stands in for a comment's. */
    public record Change(long commentId, String said) {}

    @PostMapping("/change")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void change(@PathVariable String taskId, @RequestParam String workspaceId, @RequestBody Change change)
    {
        answers.change(task(workspaceId, taskId), change.commentId(), change.said());
    }

    @PostMapping("/stop")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void stop(@PathVariable String taskId, @RequestParam String workspaceId)
    {
        answers.stop(task(workspaceId, taskId));
    }

    /** Has the agent go on after a stop, a failed test, or a push that the answers do not stand on. */
    @PostMapping("/again")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void again(@PathVariable String taskId, @RequestParam String workspaceId)
    {
        answers.again(task(workspaceId, taskId));
    }

    private AgentTask task(String workspaceId, String taskId)
    {
        return tasks.getInteractive(workspaceId, TaskId.valueOf(taskId));
    }
}
