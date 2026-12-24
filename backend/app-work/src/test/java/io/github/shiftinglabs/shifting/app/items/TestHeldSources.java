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
package io.github.shiftinglabs.shifting.app.items;

import com.google.common.collect.ImmutableList;
import com.google.common.collect.ImmutableSet;
import io.github.shiftinglabs.shifting.agent.core.AgentTask;
import io.github.shiftinglabs.shifting.app.service.settings.SourceAccess;
import io.github.shiftinglabs.shifting.app.service.settings.SourceLimit;
import io.github.shiftinglabs.shifting.core.domain.AssistantAsk;
import io.github.shiftinglabs.shifting.core.domain.AssistantItem;
import io.github.shiftinglabs.shifting.core.domain.AssistantPage;
import io.github.shiftinglabs.shifting.core.domain.WorkLink;
import io.github.shiftinglabs.shifting.core.review.AgentReview;
import org.junit.jupiter.api.Test;
import org.mockito.MockMakers;

import java.util.Optional;

import static io.github.shiftinglabs.shifting.app.items.ItemsFixture.NOW;
import static io.github.shiftinglabs.shifting.app.items.ItemsFixture.link;
import static io.github.shiftinglabs.shifting.app.items.ItemsFixture.task;
import static io.github.shiftinglabs.shifting.app.review.ReviewTestData.pullRequestReview;
import static io.github.shiftinglabs.shifting.app.service.settings.SourceLimit.Kind.JIRA;
import static io.github.shiftinglabs.shifting.app.service.settings.SourceLimit.Kind.WEB;
import static io.github.shiftinglabs.shifting.core.domain.WorkLink.Kind.CAME_FROM;
import static io.github.shiftinglabs.shifting.core.domain.WorkLink.Kind.NAMED;
import static io.github.shiftinglabs.shifting.core.domain.WorkLink.Kind.NOT_READ;
import static io.github.shiftinglabs.shifting.core.domain.WorkLink.Kind.READ;
import static io.github.shiftinglabs.shifting.core.hosting.HostingServer.GITHUB_COM;
import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;
import static org.mockito.Mockito.withSettings;

class TestHeldSources
{
    private static final SourceLimit SITE = new SourceLimit(JIRA, "cloud", "demo.atlassian.net", false, ImmutableList.of("ws1"));
    private static final SourceLimit WIKI = new SourceLimit(WEB, "demo.example", "demo.example", false, ImmutableList.of("ws1"));

    private final ItemsFixture items = new ItemsFixture(GITHUB_COM);
    private final SourceAccess access = mock(SourceAccess.class);
    private final HeldSources held = new HeldSources(items.origins, items.links, items.tasks, items.workItems, items.reviews, items.ownership, access);
    private final AgentTask question = items.saved(task("workspace", "Why do uploads fail?"));
    private final AgentTask fix = items.saved(task("workspace", "Raise the limit"));

    @Test
    void whatATaskAndTheOnesBeforeItOpenedGoesNoFurtherThanItMay()
    {
        String asked = WorkLink.task(question.id().toString());
        String fixing = WorkLink.task(fix.id().toString());
        when(items.tasks.listLive()).thenReturn(ImmutableList.of(question, fix, items.task));
        when(access.refusal("ws2", "cloud")).thenReturn(Optional.of("closed"));
        when(access.pageRefusal("ws2", "https://wiki.demo.example/a")).thenReturn(Optional.of("closed too"));
        assertThat(held.refusal("ws2", fix)).isEmpty();

        items.kept.add(link(fixing, CAME_FROM, asked, "task “Why do uploads fail?”"));
        when(items.origins.of(any(), any())).thenAnswer(call -> call.getArgument(0).equals(fixing) ? ImmutableList.of(items.kept.getFirst()) : ImmutableList.of());
        // A ticket it could not open told it nothing.
        items.kept.add(link(asked, NOT_READ, WorkLink.unopened("DEMO-9"), "DEMO-9 no answer"));
        assertThat(held.refusal("ws2", fix)).isEmpty();

        items.kept.add(link(asked, READ, WorkLink.jira("cloud", "7"), "DEMO-7 Uploads fail"));
        assertThat(held.refusal("ws2", question)).contains("closed");
        assertThat(held.refusal("ws2", fix)).contains("closed");
        assertThat(held.refusal("ws1", fix)).isEmpty();
        assertThat(held.openTasks(SITE)).containsExactly(question, fix);
        assertThat(held.openTasks(WIKI)).isEmpty();

        items.kept.removeLast();
        items.kept.add(link(fixing, NAMED, WorkLink.page("https://wiki.demo.example/a"), "Limits", "https://wiki.demo.example/a"));
        assertThat(held.refusal("ws2", fix)).contains("closed too");
        assertThat(held.openTasks(WIKI)).containsExactly(fix);
    }

    @Test
    void aReviewKnowsWhatTheTasksOfItsPullRequestHad()
    {
        items.kept.add(link(WorkLink.task(fix.id().toString()), READ, WorkLink.jira("cloud", "7"), "DEMO-7 Uploads fail"));
        when(access.refusal("ws2", "cloud")).thenReturn(Optional.of("closed"));
        AgentReview review = pullRequestReview("r1", "workspace", "owner/repo", 12, items.task.id().toString(), NOW);
        when(items.reviews.findReview("r1")).thenReturn(Optional.of(review));
        assertThat(held.refusal("ws2", "review:r1")).isEmpty();

        when(items.ownership.taskIds("workspace", 12)).thenReturn(ImmutableSet.of(fix.id().toString()));

        assertThat(held.refusal("ws2", "review:r1")).contains("closed");
        // A task that goes on from the pull request was given what is open on it.
        AgentTask next = items.saved(task("workspace", "Limit by plan"));
        String key = WorkLink.task(next.id().toString());
        when(items.origins.of(key, Optional.empty())).thenReturn(ImmutableList.of(link(key, CAME_FROM, WorkLink.pullRequest(8, 12), "owner/repo#12 Raise the limit")));
        assertThat(held.refusal("ws2", next)).as("a pull request of another repository").isEmpty();
        when(items.ownership.key("workspace", 12)).thenReturn(Optional.of(WorkLink.pullRequest(8, 12)));
        assertThat(held.refusal("ws2", next)).contains("closed");
        assertThat(held.refusal("ws1", "review:r1")).isEmpty();
        assertThat(held.refusal("ws2", "review:gone")).isEmpty();
    }

    @Test
    void whatTheAssistantReadGoesNoFurtherEither()
    {
        when(access.refusal("ws2", "cloud")).thenReturn(Optional.of("closed"));
        when(access.pageRefusal("ws2", "https://wiki.demo.example/a")).thenReturn(Optional.of("closed too"));
        AssistantAsk page = new AssistantAsk(ImmutableList.of(new AssistantPage("https://wiki.demo.example/a", "Limits", AssistantPage.Read.WHOLE, Optional.of("At most 10 MB"),
                Optional.empty())), Optional.empty(), Optional.empty());
        AssistantItem plain = mock(AssistantItem.class, withSettings().mockMaker(MockMakers.INLINE));
        when(plain.ask()).thenReturn(Optional.empty());
        AssistantItem asked = mock(AssistantItem.class, withSettings().mockMaker(MockMakers.INLINE));
        when(asked.ask()).thenReturn(Optional.of(page));

        assertThat(held.refusal("ws2", ImmutableSet.of("ws:ws2", "pr:owner/repo#12", "epic:LOCAL:w1", "jira:broken"), ImmutableList.of(plain))).isEmpty();
        assertThat(held.refusal("ws2", ImmutableSet.of("jira:cloud:10042"), ImmutableList.of(plain))).contains("closed");
        assertThat(held.refusal("ws2", ImmutableSet.of("epic:JIRA:5:cloud:10042"), ImmutableList.of(plain))).contains("closed");
        assertThat(held.refusal("ws2", ImmutableSet.of(), ImmutableList.of(plain, asked))).contains("closed too");
        assertThat(held.refusal("ws1", ImmutableSet.of("jira:cloud:10042"), ImmutableList.of(plain, asked))).isEmpty();
    }
}
