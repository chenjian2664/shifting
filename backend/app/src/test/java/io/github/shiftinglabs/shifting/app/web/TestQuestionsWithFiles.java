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

import com.google.common.collect.ImmutableList;
import io.github.shiftinglabs.shifting.app.context.QuestionFile;
import io.github.shiftinglabs.shifting.app.discussion.AskCommentCommand;
import io.github.shiftinglabs.shifting.app.discussion.AskDiscussionCommand;
import io.github.shiftinglabs.shifting.app.discussion.OpenDiscussionCommand;
import io.github.shiftinglabs.shifting.app.discussion.TaskDiscussionService;
import io.github.shiftinglabs.shifting.app.service.epic.EpicService;
import io.github.shiftinglabs.shifting.app.web.agent.TaskDiscussionController;
import io.github.shiftinglabs.shifting.app.web.review.ReviewThreadController;
import io.github.shiftinglabs.shifting.app.workitem.WorkDrafts;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.http.MediaType;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.mock.web.MockPart;
import org.springframework.test.web.servlet.MockMvc;

import java.util.List;

import static java.nio.charset.StandardCharsets.UTF_8;
import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.multipart;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;
import static org.springframework.test.web.servlet.setup.MockMvcBuilders.standaloneSetup;

/** Every box that asks an agent sends its files the same way, and a question without any as before. */
class TestQuestionsWithFiles
{
    private final TaskDiscussionService discussions = mock(TaskDiscussionService.class);
    private final WorkDrafts drafts = mock(WorkDrafts.class);
    private final MockMvc http = standaloneSetup(new TaskDiscussionController(discussions), new ReviewThreadController(discussions),
            new AssistantResultController(discussions), new EpicController(mock(EpicService.class), drafts)).build();

    @Test
    void aTasksDiscussions()
            throws Exception
    {
        ask("/agent/tasks/task-1/discussions?workspaceId=w1", "{\"turnId\":\"turn-1\",\"quote\":\"the pool\",\"occurrence\":1,\"question\":\"Why?\"}");
        ArgumentCaptor<OpenDiscussionCommand> opened = ArgumentCaptor.captor();
        verify(discussions).open(opened.capture());
        checkFiles(opened.getValue().files());

        ask("/agent/tasks/task-1/discussions/d1/messages?workspaceId=w1", "{\"question\":\"Why?\"}");
        ArgumentCaptor<AskDiscussionCommand> asked = ArgumentCaptor.captor();
        verify(discussions).ask(asked.capture());
        checkFiles(asked.getValue().files());

        ask("/agent/tasks/task-1/discussions/comments?workspaceId=w1", "{\"repo\":\"owner/repo\",\"number\":7,\"key\":\"issue_comment:1\",\"question\":\"Why?\"}");
        ArgumentCaptor<AskCommentCommand> comment = ArgumentCaptor.captor();
        verify(discussions).askComment(comment.capture());
        checkFiles(comment.getValue().files());

        http.perform(post("/agent/tasks/task-1/discussions/d1/messages?workspaceId=w1").contentType(MediaType.APPLICATION_JSON).content("{\"question\":\"And now?\"}"))
                .andExpect(status().isOk());
        verify(discussions).ask(new AskDiscussionCommand("w1", "task-1", "d1", "And now?"));
    }

    @Test
    void aReviewsDiscussionsAndAResult()
            throws Exception
    {
        ArgumentCaptor<List<QuestionFile>> files = ArgumentCaptor.captor();
        ask("/api/agent-review/review-1/discussions", "{\"turnId\":\"turn-1\",\"quote\":\"the pool\",\"occurrence\":1,\"question\":\"Why?\"}");
        verify(discussions).openReviewDiscussion(eq("review-1"), eq("turn-1"), eq("the pool"), anyInt(), eq("Why?"), files.capture());
        checkFiles(files.getValue());
        ask("/api/agent-review/review-1/discussions/d1/messages", "{\"question\":\"Why?\"}");
        verify(discussions).askReviewDiscussion(eq("review-1"), eq("d1"), eq("Why?"), files.capture());
        checkFiles(files.getValue());
        ask("/api/agent-review/review-1/discussions/comments", "{\"key\":\"issue_comment:1\",\"question\":\"Why?\"}");
        verify(discussions).askReviewComment(eq("review-1"), eq("issue_comment:1"), eq("Why?"), eq(ImmutableList.of()), files.capture());
        checkFiles(files.getValue());
        ask("/api/assistant/result-discussions", "{\"target\":{\"kind\":\"TASK\",\"workspaceId\":\"w1\",\"id\":\"task-1\"},\"sourceTurnId\":\"turn-1\",\"question\":\"Why?\"}");
        verify(discussions).openResult(any(), eq("turn-1"), eq("Why?"), files.capture());
        checkFiles(files.getValue());
    }

    @Test
    void anEpicsConversation()
            throws Exception
    {
        ask("/api/workspaces/w1/epics/draft", "{\"messages\":[{\"role\":\"USER\",\"text\":\"Like this\"}]}");
        ArgumentCaptor<List<WorkDrafts.Added>> files = ArgumentCaptor.captor();
        verify(drafts).answer(eq("w1"), any(), files.capture());
        assertThat(files.getValue()).extracting(WorkDrafts.Added::title).containsExactly("Screenshot 1.png", "slow.log");
    }

    private void ask(String url, String request)
            throws Exception
    {
        http.perform(multipart(url).part(json("request", request), json("added", "[{\"title\":\"Screenshot 1.png\",\"picture\":\"image/png\"},{\"title\":\"slow.log\"}]"))
                        .file(new MockMultipartFile("files", "Screenshot-1.png", "image/png", new byte[] {1}))
                        .file(new MockMultipartFile("files", "slow.log", "text/plain", "9 s".getBytes(UTF_8))))
                .andExpect(status().isOk());
    }

    private static void checkFiles(List<QuestionFile> files)
    {
        assertThat(files).extracting(QuestionFile::title).containsExactly("Screenshot 1.png", "slow.log");
        assertThat(files.getFirst().picture()).contains("image/png");
        assertThat(files.getFirst().file().name()).isEqualTo("Screenshot-1.png");
        assertThat(files.getLast().picture()).isEmpty();
    }

    private static MockPart json(String name, String content)
    {
        MockPart part = new MockPart(name, content.getBytes(UTF_8));
        part.getHeaders().setContentType(MediaType.APPLICATION_JSON);
        return part;
    }
}
