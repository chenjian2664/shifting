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

import com.google.common.collect.ImmutableList;
import io.github.shiftinglabs.shifting.app.context.QuestionFile;
import io.github.shiftinglabs.shifting.app.discussion.AskCommentCommand;
import io.github.shiftinglabs.shifting.app.discussion.AskDiscussionCommand;
import io.github.shiftinglabs.shifting.app.discussion.OpenDiscussionCommand;
import io.github.shiftinglabs.shifting.app.discussion.TalkOffer;
import io.github.shiftinglabs.shifting.app.discussion.TaskDiscussionService;
import io.github.shiftinglabs.shifting.app.discussion.TaskDiscussionView;
import io.github.shiftinglabs.shifting.app.web.AddedFile;
import io.github.shiftinglabs.shifting.core.discussion.TalkAgent;
import org.springframework.http.MediaType;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RequestPart;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.multipart.MultipartFile;

import java.util.List;
import java.util.Optional;

import static java.util.Objects.requireNonNull;

@RestController
public class TaskDiscussionController
{
    private final TaskDiscussionService discussions;

    public TaskDiscussionController(TaskDiscussionService discussions)
    {
        this.discussions = requireNonNull(discussions, "discussions is null");
    }

    @GetMapping("/agent/tasks/{taskId}/discussions")
    public List<TaskDiscussionView> list(@PathVariable String taskId, @RequestParam String workspaceId)
    {
        return discussions.list(workspaceId, taskId);
    }

    @PostMapping("/agent/tasks/{taskId}/discussions")
    public TaskDiscussionView open(@PathVariable String taskId, @RequestParam String workspaceId, @RequestBody Open request)
    {
        return open(workspaceId, taskId, request, ImmutableList.of());
    }

    @PostMapping(value = "/agent/tasks/{taskId}/discussions", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    public TaskDiscussionView openWithFiles(@PathVariable String taskId, @RequestParam String workspaceId, @RequestPart("request") Open request,
            @RequestPart("added") List<AddedFile> added, @RequestPart("files") List<MultipartFile> files)
    {
        return open(workspaceId, taskId, request, AddedFile.read(added, files));
    }

    private TaskDiscussionView open(String workspaceId, String taskId, Open request, List<QuestionFile> files)
    {
        return discussions.open(new OpenDiscussionCommand(workspaceId, taskId, request.turnId(), request.quote(), request.occurrence(), request.question(), files));
    }

    /** What the next question about a comment would share with the agent asked. {@code taskId} is the task it would go to, where there is one. */
    @GetMapping("/agent/comment-talk")
    public TalkOffer offerComment(@RequestParam String workspaceId, @RequestParam String repo, @RequestParam int number, @RequestParam String key,
            @RequestParam TalkAgent to, @RequestParam Optional<String> taskId)
    {
        return discussions.offerComment(workspaceId, repo, number, key, to, taskId);
    }

    @PostMapping("/agent/tasks/{taskId}/discussions/comments")
    public TaskDiscussionView askComment(@PathVariable String taskId, @RequestParam String workspaceId, @RequestBody AskComment request)
    {
        return askComment(workspaceId, taskId, request, ImmutableList.of());
    }

    @PostMapping(value = "/agent/tasks/{taskId}/discussions/comments", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    public TaskDiscussionView askCommentWithFiles(@PathVariable String taskId, @RequestParam String workspaceId, @RequestPart("request") AskComment request,
            @RequestPart("added") List<AddedFile> added, @RequestPart("files") List<MultipartFile> files)
    {
        return askComment(workspaceId, taskId, request, AddedFile.read(added, files));
    }

    private TaskDiscussionView askComment(String workspaceId, String taskId, AskComment request, List<QuestionFile> files)
    {
        return discussions.askComment(new AskCommentCommand(workspaceId, taskId, request.repo(), request.number(), request.key(), request.question(),
                request.shared().orElse(ImmutableList.of()), files));
    }

    /** Only drafts: the text reaches the pull request solely through the user's own Comment on the thread's reply editor. */
    @PostMapping("/agent/tasks/{taskId}/discussions/{id}/reply-draft")
    public ReplyDraft draftReply(@PathVariable String taskId, @PathVariable String id, @RequestParam String workspaceId)
    {
        return new ReplyDraft(discussions.draftReply(workspaceId, taskId, id));
    }

    @PostMapping("/agent/tasks/{taskId}/discussions/{id}/messages")
    public TaskDiscussionView ask(@PathVariable String taskId, @PathVariable String id, @RequestParam String workspaceId, @RequestBody Ask request)
    {
        return discussions.ask(new AskDiscussionCommand(workspaceId, taskId, id, request.question()));
    }

    @PostMapping(value = "/agent/tasks/{taskId}/discussions/{id}/messages", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    public TaskDiscussionView askWithFiles(@PathVariable String taskId, @PathVariable String id, @RequestParam String workspaceId, @RequestPart("request") Ask request,
            @RequestPart("added") List<AddedFile> added, @RequestPart("files") List<MultipartFile> files)
    {
        return discussions.ask(new AskDiscussionCommand(workspaceId, taskId, id, request.question(), AddedFile.read(added, files)));
    }

    @PostMapping("/agent/tasks/{taskId}/discussions/{id}/messages/{messageId}/retry")
    public TaskDiscussionView retry(@PathVariable String taskId, @PathVariable String id, @PathVariable String messageId, @RequestParam String workspaceId)
    {
        return discussions.retry(workspaceId, taskId, id, messageId);
    }

    @PatchMapping("/agent/tasks/{taskId}/discussions/{id}")
    public TaskDiscussionView resolve(@PathVariable String taskId, @PathVariable String id, @RequestParam String workspaceId, @RequestBody Resolve request)
    {
        return discussions.resolve(workspaceId, taskId, id, request.resolved(), request.expectedVersion());
    }

    public record Open(String turnId, String quote, int occurrence, String question) {}

    public record Ask(String question) {}

    public record Resolve(boolean resolved, long expectedVersion) {}

    public record AskComment(String repo, int number, String key, String question, Optional<List<String>> shared) {}

    public record ReplyDraft(String text) {}
}
