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
import io.github.shiftinglabs.shifting.agent.core.TaskId;
import io.github.shiftinglabs.shifting.app.service.settings.SourceAccess;
import io.github.shiftinglabs.shifting.app.service.settings.SourceLimit;
import io.github.shiftinglabs.shifting.app.workitem.GoalReferenceReader;
import io.github.shiftinglabs.shifting.core.domain.AgendaTarget;
import io.github.shiftinglabs.shifting.core.domain.AssistantAsk;
import io.github.shiftinglabs.shifting.core.domain.AssistantItem;
import io.github.shiftinglabs.shifting.core.domain.AssistantPage;
import io.github.shiftinglabs.shifting.core.domain.AssistantReceipt;
import io.github.shiftinglabs.shifting.core.domain.AssistantReport;
import io.github.shiftinglabs.shifting.core.domain.JiraIssueSource;
import io.github.shiftinglabs.shifting.core.domain.WorkItem;
import io.github.shiftinglabs.shifting.core.domain.WorkItemEvent;
import io.github.shiftinglabs.shifting.core.domain.WorkItemLink;
import io.github.shiftinglabs.shifting.core.domain.WorkLink;
import io.github.shiftinglabs.shifting.core.memory.Memory;
import io.github.shiftinglabs.shifting.core.memory.MemorySource;
import io.github.shiftinglabs.shifting.core.review.AgentReview;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.MockMakers;

import java.time.Clock;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Optional;
import java.util.Set;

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
import static io.github.shiftinglabs.shifting.core.domain.WorkLink.Kind.TOLD;
import static io.github.shiftinglabs.shifting.core.hosting.HostingServer.GITHUB_COM;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.tuple;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;
import static org.mockito.Mockito.withSettings;

class TestHeldSources
{
    private static final SourceLimit SITE = new SourceLimit(JIRA, "cloud", "demo.atlassian.net", false, ImmutableList.of("ws1"));
    private static final SourceLimit WIKI = new SourceLimit(WEB, "demo.example", "demo.example", false, ImmutableList.of("ws1"));

    private final ItemsFixture items = new ItemsFixture(GITHUB_COM);
    private final SourceAccess access = mock(SourceAccess.class);
    private final HeldSources held = new HeldSources(items.origins, items.links, items.tasks, items.workItems, items.reviews, items.ownership, access,
            Clock.fixed(NOW, ZoneOffset.UTC));
    private final AgentTask question = items.saved(task("workspace", "Why do uploads fail?"));
    private final AgentTask fix = items.saved(task("workspace", "Raise the limit"));

    @BeforeEach
    void setUp()
    {
        when(access.limited("ws2")).thenReturn(true);
    }

    @Test
    void nothingIsLookedUpForARepositoryThatMayHaveEverything()
    {
        assertThat(held.refusal("ws1", fix)).isEmpty();
        assertThat(held.refusal("ws1", "task:" + fix.id())).isEmpty();
        verifyNoInteractions(items.origins, items.links);
    }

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
        // Slack is a website, too.
        items.kept.removeLast();
        items.kept.add(link(fixing, READ, WorkLink.slack("slack:C1:1797079000.000001"), "ben in #platform", "https://demo.slack.com/archives/C1/p1797079000000001"));
        assertThat(held.refusal("ws2", fix)).isEmpty();
        when(access.pageRefusal("ws2", "https://demo.slack.com/archives/C1/p1797079000000001")).thenReturn(Optional.of("closed as well"));
        assertThat(held.refusal("ws2", fix)).contains("closed as well");
        assertThat(held.openTasks(new SourceLimit(WEB, "slack.com", "slack.com", false, ImmutableList.of("ws1")))).containsExactly(fix);
        // A page on a Jira site's own address follows the site.
        items.kept.add(link(fixing, NAMED, WorkLink.page("https://demo.atlassian.net/wiki/a"), "Limits", "https://demo.atlassian.net/wiki/a"));
        assertThat(held.openTasks(SITE)).containsExactly(fix);
    }

    @Test
    void aReviewKnowsWhatTheTasksOfItsPullRequestHad()
    {
        items.kept.add(link(WorkLink.task(fix.id().toString()), READ, WorkLink.jira("cloud", "7"), "DEMO-7 Uploads fail"));
        when(access.refusal("ws2", "cloud")).thenReturn(Optional.of("closed"));
        AgentReview review = pullRequestReview("r1", "workspace", "owner/repo", 12, items.task.id().toString(), NOW);
        when(items.reviews.findReview("r1")).thenReturn(Optional.of(review));
        when(items.reviews.findReviewByTask(review.taskId())).thenReturn(Optional.of(review));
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
        // Nobody's task made that pull request, but its reviewer read the ticket.
        when(items.ownership.taskIds("workspace", 12)).thenReturn(ImmutableSet.of());
        assertThat(held.refusal("ws2", next)).isEmpty();
        items.kept.add(link(WorkLink.task(review.taskId()), READ, WorkLink.jira("cloud", "7"), "DEMO-7 Uploads fail"));
        when(items.reviews.listReviews("workspace")).thenReturn(ImmutableList.of(review));
        assertThat(held.refusal("ws2", next)).contains("closed");
        assertThat(held.refusal("ws1", "review:r1")).isEmpty();
        assertThat(held.refusal("ws2", "review:gone")).isEmpty();
    }

    @Test
    void whatATaskWasToldStaysWithItAlsoWhenTheOtherTaskIsDeleted()
    {
        when(access.refusal("ws2", "cloud")).thenReturn(Optional.of("closed"));
        when(access.pageRefusal("ws2", "https://wiki.demo.example")).thenReturn(Optional.of("closed too"));
        String asked = WorkLink.task(question.id().toString());
        String fixing = WorkLink.task(fix.id().toString());
        items.kept.add(link(asked, READ, WorkLink.jira("cloud", "7"), "DEMO-7 Uploads fail"));
        // Two tasks can have read each other. The link says what was opened, not what was told by it.
        items.kept.add(link(asked, READ, fixing, "task:2 Raise the limit"));
        items.kept.add(link(fixing, READ, asked, "task:1 Why do uploads fail?"));
        assertThat(held.refusal("ws2", fix)).contains("closed");

        held.tell(fix, held.sources("task:" + question.id()));
        held.tell(fix, ImmutableList.of(new HeldSources.Source(WEB, "https://Wiki.demo.example/a?draft=secret"), new HeldSources.Source(WEB, "about:blank")));
        items.kept.removeIf(link -> link.from().equals(asked) || link.to().equals(asked));
        assertThat(items.kept).extracting(WorkLink::from, WorkLink::kind, WorkLink::to).containsExactly(tuple(fixing, TOLD, WorkLink.site("cloud")),
                tuple(fixing, TOLD, WorkLink.page("https://wiki.demo.example")), tuple(fixing, TOLD, WorkLink.page("about:blank")));
        assertThat(held.sources(fix)).extracting(HeldSources.Source::id).containsExactly("cloud", "https://wiki.demo.example", "about:blank");
        assertThat(held.refusal("ws2", fix)).contains("closed");
        items.kept.removeFirst();
        assertThat(held.refusal("ws2", fix)).contains("closed too");
    }

    @Test
    void aTaskOfAnotherRepositoryHandedOverOnlyWhatItTold()
    {
        when(access.refusal("ws2", "cloud")).thenReturn(Optional.of("closed"));
        String asked = WorkLink.task(question.id().toString());
        String fixing = WorkLink.task(fix.id().toString());
        items.kept.add(new WorkLink(asked, READ, WorkLink.jira("cloud", "7"), "other", NOW, "DEMO-7 Uploads fail", Optional.empty()));
        when(items.origins.of(fixing, Optional.empty())).thenReturn(ImmutableList.of(link(fixing, CAME_FROM, asked, "task “Why do uploads fail?”")));
        // The user read the request on its card before they sent it.
        assertThat(held.refusal("ws2", fix)).isEmpty();
        held.tell(fix.id(), "workspace", ImmutableList.of(new HeldSources.Source(JIRA, "cloud")));
        assertThat(held.refusal("ws2", fix)).contains("closed");
    }

    @Test
    void whatAnAgentWroteInAWorkItemIsAsClosedAsItsTaskUntilTheUserChangesIt()
    {
        when(access.refusal("ws2", "cloud")).thenReturn(Optional.of("closed"));
        String asked = WorkLink.task(question.id().toString());
        String fixing = WorkLink.task(fix.id().toString());
        items.kept.add(link(asked, READ, WorkLink.jira("cloud", "7"), "DEMO-7 Uploads fail"));
        items.kept.add(link(WorkLink.work("w9"), CAME_FROM, asked, "task “Why do uploads fail?”"));
        // The item's writer may have opened it again.
        items.kept.add(link(asked, READ, WorkLink.work("w9"), "work:w9 Raise the limit by plan"));
        WorkItem follow = work("w9", ImmutableList.of(), Optional.empty());
        when(items.workItems.find("w9")).thenReturn(Optional.of(follow));
        assertThat(held.refusal("ws2", "work:w9")).contains("closed");
        assertThat(held.refusal("ws2", "epic:LOCAL:w9")).contains("closed");
        assertThat(held.refusal("ws2", fix)).isEmpty();
        items.kept.add(link(fixing, READ, WorkLink.work("w9"), "work:w9 Raise the limit by plan"));
        assertThat(held.refusal("ws2", fix)).contains("closed");

        // The task read it before the user changed it, and another one after that.
        when(follow.history()).thenReturn(ImmutableList.of(new WorkItemEvent("e1", "", "EDIT", "You changed it", NOW.plusSeconds(1))));
        assertThat(held.refusal("ws2", "work:w9")).isEmpty();
        assertThat(held.refusal("ws2", fix)).contains("closed");
        when(follow.history()).thenReturn(ImmutableList.of(new WorkItemEvent("e1", "", "EDIT", "You changed it", NOW)));
        assertThat(held.refusal("ws2", fix)).isEmpty();
    }

    @Test
    void workThatTheUserRewroteBringsNothingOfTheTaskThatWroteIt()
    {
        when(access.refusal("ws2", "cloud")).thenReturn(Optional.of("closed"));
        String asked = WorkLink.task(question.id().toString());
        String fixing = WorkLink.task(fix.id().toString());
        items.kept.add(link(asked, READ, WorkLink.jira("cloud", "7"), "DEMO-7 Uploads fail"));
        WorkLink start = link(fixing, CAME_FROM, WorkLink.work("w9"), "Raise the limit by plan");
        WorkLink written = link(WorkLink.work("w9"), CAME_FROM, asked, "task “Why do uploads fail?”");
        when(items.origins.of(fixing, Optional.empty())).thenReturn(ImmutableList.of(start, written));
        when(items.origins.of(WorkLink.work("w9"), Optional.empty())).thenReturn(ImmutableList.of(written));
        WorkItem follow = work("w9", ImmutableList.of(), Optional.empty());
        when(items.workItems.find("w9")).thenReturn(Optional.of(follow));
        assertThat(held.refusal("ws2", fix)).contains("closed");
        when(follow.history()).thenReturn(ImmutableList.of(new WorkItemEvent("e1", "", "EDIT", "You changed it", NOW)));
        assertThat(held.refusal("ws2", fix)).isEmpty();
    }

    @Test
    void aTicketThatWasMadeFromAnAnswerBringsWhatTheAnswerHad()
    {
        when(access.refusal("ws2", "cloud")).thenReturn(Optional.of("closed"));
        String asked = WorkLink.task(question.id().toString());
        String fixing = WorkLink.task(fix.id().toString());
        items.kept.add(link(asked, READ, WorkLink.jira("cloud", "7"), "DEMO-7 Uploads fail"));
        WorkLink start = link(fixing, CAME_FROM, WorkLink.jira("other", "9"), "OPS-9 Raise the limit");
        WorkLink made = link(WorkLink.jira("other", "9"), CAME_FROM, asked, "task “Why do uploads fail?”");
        when(items.origins.of(fixing, Optional.empty())).thenReturn(ImmutableList.of(start));
        assertThat(held.refusal("ws2", fix)).isEmpty();
        when(items.origins.of(WorkLink.jira("other", "9"), Optional.empty())).thenReturn(ImmutableList.of(made));
        assertThat(held.refusal("ws2", fix)).contains("closed");
    }

    @Test
    void anAgentsWorkItemKeepsWhatItsTaskHadWhenThatIsDeleted()
    {
        when(access.refusal("ws2", "cloud")).thenReturn(Optional.of("closed"));
        String asked = WorkLink.task(question.id().toString());
        items.kept.add(link(asked, READ, WorkLink.jira("cloud", "7"), "DEMO-7 Uploads fail"));
        WorkItem follow = work("w9", ImmutableList.of(), Optional.empty());
        when(items.workItems.find("w9")).thenReturn(Optional.of(follow));
        held.wrote(question, "w9");
        items.kept.removeIf(link -> link.from().equals(asked));
        assertThat(held.refusal("ws2", "work:w9")).contains("closed");
        when(follow.history()).thenReturn(ImmutableList.of(new WorkItemEvent("e1", "", "EDIT", "You changed it", NOW)));
        assertThat(held.refusal("ws2", "work:w9")).isEmpty();
    }

    @Test
    void whatADeletedTaskPlannedToWriteKeepsWhatThatHadToo()
    {
        when(access.refusal("ws2", "cloud")).thenReturn(Optional.of("closed"));
        String gone = TaskId.random().toString();
        items.kept.add(link(WorkLink.task(gone), TOLD, WorkLink.site("cloud"), "SITE:cloud"));
        WorkItem made = work("w9", ImmutableList.of(), Optional.empty());
        when(items.workItems.find("w9")).thenReturn(Optional.of(made));
        held.wrote(gone, "workspace", "w9");
        assertThat(held.refusal("ws2", "work:w9")).contains("closed");
    }

    @Test
    void aWorkItemHasNothingOfATaskOfAnotherRepositoryThatOnlyAskedForTheWork()
    {
        when(access.refusal("ws2", "cloud")).thenReturn(Optional.of("closed"));
        String asked = WorkLink.task(question.id().toString());
        String fixing = WorkLink.task(fix.id().toString());
        items.kept.add(new WorkLink(asked, READ, WorkLink.jira("cloud", "7"), "other", NOW, "DEMO-7 Uploads fail", Optional.empty()));
        when(items.origins.of(fixing, Optional.empty())).thenReturn(ImmutableList.of(link(fixing, CAME_FROM, asked, "task “Why do uploads fail?”")));
        items.kept.add(link(WorkLink.work("w9"), CAME_FROM, fixing, "task “Raise the limit”"));
        WorkItem follow = work("w9", ImmutableList.of(), Optional.empty());
        when(items.workItems.find("w9")).thenReturn(Optional.of(follow));
        assertThat(held.refusal("ws2", "work:w9")).isEmpty();
        held.tell(fix, ImmutableList.of(new HeldSources.Source(JIRA, "cloud")));
        assertThat(held.refusal("ws2", "work:w9")).contains("closed");
    }

    @Test
    void anEpicIsItsTicketAndTheTicketsOfItsWork()
    {
        when(access.refusal("ws2", "cloud")).thenReturn(Optional.of("closed"));
        String fixing = WorkLink.task(fix.id().toString());
        items.kept.add(link(fixing, READ, "EPIC:JIRA:5:cloud:10003", "epic:JIRA:5:cloud:10003 Upload limits"));
        assertThat(held.refusal("ws2", fix)).contains("closed");

        items.kept.clear();
        items.kept.add(link(fixing, READ, "EPIC:LOCAL:w1", "epic:LOCAL:w1 Upload limits"));
        assertThat(held.refusal("ws2", fix)).isEmpty();
        // An agent wrote it after it had read the ticket.
        items.kept.add(link(WorkLink.work("w1"), TOLD, WorkLink.site("cloud"), "SITE:cloud"));
        assertThat(held.refusal("ws2", fix)).contains("closed");
        items.kept.removeLast();
        WorkItem part = work("w2", ImmutableList.of(TICKET), Optional.of("LOCAL:w1"));
        when(items.workItems.list("workspace")).thenReturn(ImmutableList.of(part));
        assertThat(held.refusal("ws2", fix)).contains("closed");
        // Its own item went out as a ticket.
        when(items.workItems.list("workspace")).thenReturn(ImmutableList.of());
        WorkItem published = work("w1", ImmutableList.of(TICKET), Optional.empty());
        when(items.workItems.find("w1")).thenReturn(Optional.of(published));
        assertThat(held.refusal("ws2", fix)).contains("closed");
        assertThat(held.refusal("ws2", "epic:LOCAL:w1")).contains("closed");
    }

    private static final WorkItemLink TICKET = GoalReferenceReader.jiraLink(new JiraIssueSource("connection", "cloud", "7", "DEMO-7", "https://demo.atlassian.net/browse/DEMO-7",
            "Uploads fail", "", NOW), NOW);

    private static WorkItem work(String id, List<WorkItemLink> links, Optional<String> epic)
    {
        WorkItem item = mock(WorkItem.class, withSettings().mockMaker(MockMakers.INLINE));
        when(item.id()).thenReturn(id);
        when(item.workspaceId()).thenReturn("workspace");
        when(item.links()).thenReturn(links);
        when(item.epicId()).thenReturn(epic);
        when(item.history()).thenReturn(ImmutableList.of());
        return item;
    }

    @Test
    void whatADeletedTaskHadIsStillToldByItsLinks()
    {
        when(access.refusal("ws2", "cloud")).thenReturn(Optional.of("closed"));
        String gone = TaskId.random().toString();
        items.kept.add(link(WorkLink.task(gone), TOLD, WorkLink.site("cloud"), "SITE:cloud"));
        Memory memory = new Memory("m1", "workspace", Memory.Kind.RULE, "Upload limits", "Read the limit from the settings.", ImmutableList.of(),
                ImmutableList.of(MemorySource.user("the limit is a setting", NOW, new MemorySource.UserPart(MemorySource.Where.TASK_MESSAGE, gone, "1"))),
                new Memory.Origin(false, "Remembered in a task", Optional.of(gone)), 1, Optional.empty(), 0, 0, ImmutableList.of(), NOW, NOW);
        assertThat(held.refusal("ws2", memory)).contains("closed");
        assertThat(held.refusal("ws1", memory)).isEmpty();

        // It worked on the pull request that a new task goes on from.
        AgentTask next = items.saved(task("workspace", "Limit by plan"));
        String key = WorkLink.task(next.id().toString());
        when(items.origins.of(key, Optional.empty())).thenReturn(ImmutableList.of(link(key, CAME_FROM, WorkLink.pullRequest(8, 12), "owner/repo#12 Raise the limit")));
        when(items.ownership.key("workspace", 12)).thenReturn(Optional.of(WorkLink.pullRequest(8, 12)));
        when(items.ownership.taskIds("workspace", 12)).thenReturn(ImmutableSet.of(gone));
        assertThat(held.refusal("ws2", next)).contains("closed");
    }

    @Test
    void aReviewerHasWhatTheTasksHadWhoseWorkItReads()
    {
        when(access.refusal("ws2", "cloud")).thenReturn(Optional.of("closed"));
        items.kept.add(link(WorkLink.task(fix.id().toString()), READ, WorkLink.jira("cloud", "7"), "DEMO-7 Uploads fail"));
        AgentReview review = pullRequestReview("r1", "workspace", "owner/repo", 12, question.id().toString(), NOW);
        when(items.reviews.findReviewByTask(question.id().toString())).thenReturn(Optional.of(review));
        assertThat(held.refusal("ws2", question)).isEmpty();
        when(items.ownership.taskIds("workspace", 12)).thenReturn(ImmutableSet.of(fix.id().toString()));
        assertThat(held.refusal("ws2", question)).contains("closed");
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
        when(plain.report()).thenReturn(Optional.empty());
        when(plain.receipt()).thenReturn(Optional.empty());
        AssistantItem asked = mock(AssistantItem.class, withSettings().mockMaker(MockMakers.INLINE));
        when(asked.ask()).thenReturn(Optional.of(page));
        when(asked.report()).thenReturn(Optional.empty());
        when(asked.receipt()).thenReturn(Optional.empty());

        assertThat(refusal("ws2", ImmutableSet.of("ws:ws2", "pr:owner/repo#12", "epic:LOCAL:w1", "jira:broken", "task:broken"), ImmutableList.of(plain))).isEmpty();
        verify(items.origins, never()).of(eq("TASK:broken"), any());
        assertThat(refusal("ws2", ImmutableSet.of("jira:cloud:10042"), ImmutableList.of(plain))).contains("closed");
        assertThat(refusal("ws2", ImmutableSet.of("epic:JIRA:5:cloud:10042"), ImmutableList.of(plain))).contains("closed");
        assertThat(refusal("ws2", ImmutableSet.of(), ImmutableList.of(plain, asked))).contains("closed too");
        assertThat(refusal("ws1", ImmutableSet.of("jira:cloud:10042"), ImmutableList.of(plain, asked))).isEmpty();

        // A task that the conversation started, and one that reported back to it.
        items.kept.add(link(WorkLink.task(fix.id().toString()), READ, WorkLink.jira("cloud", "7"), "DEMO-7 Uploads fail"));
        AgendaTarget target = AgendaTarget.of(AgendaTarget.Kind.TASK, "workspace", fix.id().toString());
        AssistantItem started = mock(AssistantItem.class, withSettings().mockMaker(MockMakers.INLINE));
        when(started.ask()).thenReturn(Optional.empty());
        when(started.report()).thenReturn(Optional.empty());
        when(started.receipt()).thenReturn(Optional.of(AssistantReceipt.done(AssistantReceipt.Operation.START_TASK, Optional.of(target))));
        assertThat(refusal("ws2", ImmutableSet.of(), ImmutableList.of(plain, started))).contains("closed");
        AssistantItem reported = mock(AssistantItem.class, withSettings().mockMaker(MockMakers.INLINE));
        when(reported.ask()).thenReturn(Optional.empty());
        when(reported.receipt()).thenReturn(Optional.empty());
        when(reported.report()).thenReturn(Optional.of(new AssistantReport(AssistantReport.State.RESULT_READY, "notice", target, Optional.empty(), Optional.empty(),
                ImmutableList.of(), ImmutableList.of(), Optional.empty())));
        assertThat(refusal("ws2", ImmutableSet.of(), ImmutableList.of(plain, reported))).contains("closed");
        assertThat(refusal("ws1", ImmutableSet.of(), ImmutableList.of(started, reported))).isEmpty();
    }

    private Optional<String> refusal(String workspaceId, Set<String> refs, List<AssistantItem> said)
    {
        return held.refusal(workspaceId, held.sources(refs, said));
    }
}
