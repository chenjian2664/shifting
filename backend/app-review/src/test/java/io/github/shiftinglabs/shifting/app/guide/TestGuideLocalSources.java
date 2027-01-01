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
package io.github.shiftinglabs.shifting.app.guide;

import com.google.common.collect.ImmutableList;
import io.github.shiftinglabs.shifting.agent.core.AgentTask;
import io.github.shiftinglabs.shifting.agent.core.AgentTaskDefaults;
import io.github.shiftinglabs.shifting.agent.core.AgentTaskNotFoundException;
import io.github.shiftinglabs.shifting.agent.core.AgentTaskService;
import io.github.shiftinglabs.shifting.agent.core.RepositoryIdentity;
import io.github.shiftinglabs.shifting.agent.core.SentWords;
import io.github.shiftinglabs.shifting.agent.core.TaskId;
import io.github.shiftinglabs.shifting.agent.spi.AgentLaneId;
import io.github.shiftinglabs.shifting.agent.spi.AgentPermissionPolicy;
import io.github.shiftinglabs.shifting.app.agent.runtime.TaskRequests;
import io.github.shiftinglabs.shifting.app.guide.GuideSources.Snapshot;
import io.github.shiftinglabs.shifting.app.review.ReviewCodeService;
import io.github.shiftinglabs.shifting.app.review.ReviewCodeService.Changes;
import io.github.shiftinglabs.shifting.app.review.TaskCodeHost;
import io.github.shiftinglabs.shifting.core.domain.ArtifactPage;
import io.github.shiftinglabs.shifting.core.domain.DiffFile;
import io.github.shiftinglabs.shifting.core.review.ReviewConflictException;
import io.github.shiftinglabs.shifting.core.store.ArtifactStore;
import org.junit.jupiter.api.Test;

import java.nio.file.Path;
import java.time.Instant;
import java.util.Optional;
import java.util.stream.IntStream;

import static com.google.common.collect.ImmutableList.toImmutableList;
import static io.github.shiftinglabs.shifting.agent.core.AgentTaskFixtures.created;
import static io.github.shiftinglabs.shifting.app.review.ReviewCodeService.ChangeScope.ALL;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

class TestGuideLocalSources
{
    private final ArtifactStore artifacts = mock(ArtifactStore.class);
    private final AgentTaskService tasks = mock(AgentTaskService.class);
    private final TaskRequests requests = mock(TaskRequests.class);
    private final ReviewCodeService code = mock(ReviewCodeService.class);
    private final GuideLocalSources sources = new GuideLocalSources(artifacts, tasks, requests, code);
    private final TaskId taskId = TaskId.random();
    private final TaskCodeHost host = new TaskCodeHost("workspace", taskId.toString());

    @Test
    void teachesOnlyTheSuppliedTopicWithoutReadingWorkspaceData()
    {
        String question = "What does a retry do?\nHow could it make two orders?";
        Snapshot snapshot = sources.read("workspace", Optional.empty(), Optional.empty(), Optional.empty(), Optional.of(question));
        assertThat(snapshot.evidence()).containsExactly(new GuideEvidence("topic", "topic", "Your question", 1, 2, question));
        assertThat(snapshot.gaps()).singleElement().asString().contains("No workspace files");
        assertThatThrownBy(() -> sources.read("workspace", Optional.empty(), Optional.empty(), Optional.empty(), Optional.empty())).hasMessageContaining("topic");
        verifyNoInteractions(artifacts, tasks, requests, code);
    }

    @Test
    void keepsTheChosenPageVersionAndUsesOnlyItsVisibleTextAsEvidence()
    {
        ArtifactPage older = new ArtifactPage("older", "brief", "p1", 1, "Retry policy", "a".repeat(40), Instant.EPOCH, Optional.empty());
        ArtifactPage newer = new ArtifactPage("newer", "brief", "p1", 2, "New policy", "b".repeat(40), Instant.EPOCH, Optional.empty());
        when(artifacts.pages("workspace", "brief")).thenReturn(ImmutableList.of(older, newer));
        when(artifacts.pageHtml("workspace", "brief", "older")).thenReturn(Optional.of("""
                <head><title>Hidden</title></head><style>body {display:block}</style>
                <p>Lost &amp; retried</p><!-- ignore --><script>network()</script>
                """));

        Snapshot snapshot = sources.read("workspace", Optional.empty(), Optional.of("brief"), Optional.of("older"), Optional.empty());
        assertThat(snapshot.title()).isEqualTo("Retry policy · v1");
        assertThat(snapshot.page().orElseThrow().title()).isEqualTo(snapshot.title());
        assertThat(snapshot.page().orElseThrow().html()).contains("Lost &amp; retried", "<script>network()</script>");
        assertThat(snapshot.evidence()).containsExactly(new GuideEvidence("artifact", "artifact", "Retry policy · v1", 1, 2, "Retry policy · v1\nLost & retried"));
        verify(artifacts, never()).pageHtml("workspace", "brief", "newer");
        assertThatThrownBy(() -> sources.read("other", Optional.empty(), Optional.of("brief"), Optional.of("older"), Optional.empty())).hasMessageContaining("workspace");
        verify(artifacts, never()).pageHtml("other", "brief", "older");
        verifyNoInteractions(tasks, requests, code);
    }

    @Test
    void includesRecentRequestsAndUncommittedCodeInTheTaskSnapshot()
    {
        prepareTask();
        when(requests.read(taskId)).thenReturn(IntStream.rangeClosed(1, 9)
                .mapToObj(index -> new TaskRequests.Request("turn" + index, Instant.EPOCH, SentWords.typed("Request " + index), Optional.of("Answer " + index)))
                .collect(toImmutableList()));
        when(code.changes(host, ALL, Optional.empty(), Optional.empty(), Optional.empty())).thenReturn(changes(2), changes(3));

        Snapshot snapshot = task();
        assertThat(snapshot.evidence()).extracting(GuideEvidence::kind).containsExactly("task", "code");
        assertThat(snapshot.evidence().getFirst().excerpt()).startsWith("Retry twice\nRequest: Request 9\nAgent: Answer 9").contains("Answer 2").doesNotContain("Request 1");
        assertThat(snapshot.evidence().getLast().excerpt()).contains("limit = 2");
        assertThat(snapshot.gaps()).contains("The working copy diff was truncated.");
        assertThat(task().head()).isNotEqualTo(snapshot.head());
        verifyNoInteractions(artifacts);
    }

    @Test
    void refusesAnotherWorkspacesTaskBeforeReadingEvenItsConversation()
    {
        when(tasks.getInteractive("workspace", taskId)).thenThrow(new AgentTaskNotFoundException(taskId));
        assertThatThrownBy(this::task).isInstanceOf(AgentTaskNotFoundException.class);
        verifyNoInteractions(requests, code);
    }

    @Test
    void disclosesWhenOnlyTheTaskConversationIsAvailable()
    {
        prepareTask();
        when(code.changes(host, ALL, Optional.empty(), Optional.empty(), Optional.empty())).thenThrow(new ReviewConflictException("Removed worktree"));
        Snapshot snapshot = task();
        assertThat(snapshot.evidence()).extracting(GuideEvidence::kind).containsExactly("task");
        assertThat(snapshot.gaps()).contains("The working copy was unavailable.");
    }

    private void prepareTask()
    {
        AgentTask task = created(taskId, Optional.of("workspace"), true, "Retry twice", new AgentLaneId("claude"),
                new RepositoryIdentity("owner", "repo"), Path.of("/tmp/lesson-task"), AgentTaskDefaults.forPermission(AgentPermissionPolicy.AUTO), Instant.EPOCH);
        when(tasks.getInteractive("workspace", taskId)).thenReturn(task);
    }

    private Snapshot task()
    {
        return sources.read("workspace", Optional.of(taskId.toString()), Optional.empty(), Optional.empty(), Optional.empty());
    }

    private static Changes changes(int limit)
    {
        DiffFile file = new DiffFile("Retry.java", "added", 1, 0, "@@ -0,0 +1 @@\n+limit = " + limit);
        return new Changes("feature", "a".repeat(40), "b".repeat(40), "main", ALL, Optional.empty(), Optional.empty(),
                ImmutableList.of(), ImmutableList.of(file), ImmutableList.of(), ImmutableList.of("Retry.java"), ImmutableList.of(), true);
    }
}
