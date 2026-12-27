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
import io.github.shiftinglabs.shifting.agent.core.AgentTask;
import io.github.shiftinglabs.shifting.agent.core.SentWords;
import io.github.shiftinglabs.shifting.app.agent.runtime.TaskRequests.Request;
import io.github.shiftinglabs.shifting.core.domain.PullRequest;
import io.github.shiftinglabs.shifting.core.domain.WorkLink;
import io.github.shiftinglabs.shifting.core.hosting.HostingInstance;
import io.github.shiftinglabs.shifting.core.hosting.HostingProvider;
import io.github.shiftinglabs.shifting.core.hosting.HostingRepository;
import org.junit.jupiter.api.Test;

import java.net.URI;
import java.time.Duration;
import java.util.List;
import java.util.Optional;
import java.util.stream.IntStream;

import static io.github.shiftinglabs.shifting.app.items.ItemsFixture.NOW;
import static io.github.shiftinglabs.shifting.app.items.ItemsFixture.link;
import static io.github.shiftinglabs.shifting.app.items.ItemsFixture.task;
import static io.github.shiftinglabs.shifting.app.items.LookUp.Part.COMMENTS;
import static io.github.shiftinglabs.shifting.app.items.LookUp.Part.LINKS;
import static io.github.shiftinglabs.shifting.app.items.LookUp.Part.TEXT;
import static io.github.shiftinglabs.shifting.core.domain.WorkLink.Kind.CAME_FROM;
import static io.github.shiftinglabs.shifting.core.domain.WorkLink.Kind.NAMED;
import static io.github.shiftinglabs.shifting.core.hosting.HostingServer.GITHUB_COM;
import static java.util.stream.Collectors.joining;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyCollection;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doReturn;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class TestLookUp
{
    private final ItemsFixture items = new ItemsFixture(GITHUB_COM);

    @Test
    void walksFromATicketToItsPullRequestAndBackToWhatWasAsked()
    {
        items.ticket("10042", "DEMO-7", "Uploads fail over 10 MB", "");
        AgentTask maker = items.saved(task("workspace", "Stream uploads"));
        PullRequest pull = items.pull(8, "owner/repo", 12, "Stream uploads to disk", "stream", "");
        items.made(maker, pull);
        String key = WorkLink.jira(ItemsFixture.CLOUD, "10042");
        when(items.origins.of(eq(WorkLink.task(maker.id().toString())), any())).thenReturn(ImmutableList.of(
                link(WorkLink.task(maker.id().toString()), CAME_FROM, key, "DEMO-7 Uploads fail over 10 MB")));
        when(items.links.to(key)).thenReturn(ImmutableList.of(link(WorkLink.task(maker.id().toString()), CAME_FROM, key, "DEMO-7 Uploads fail over 10 MB")));

        AgentTask next = items.saved(task("workspace", "Tell the guests"));
        String request = WorkLink.pullRequest(8, 12);
        when(items.links.to(request)).thenReturn(ImmutableList.of(link(WorkLink.task(next.id().toString()), CAME_FROM, request, "owner/repo#12 Stream uploads to disk")));

        String made = "task:" + maker.id();
        assertThat(items.open("DEMO-7")).contains("Worked on in: " + made + " “Stream uploads” · task, open\n");
        assertThat(items.open(made)).contains("Pull requests: owner/repo#12 “Stream uploads to disk” · pull request, open\n",
                "Came from: DEMO-7 “Uploads fail over 10 MB” · ticket, In progress\n");
        assertThat(items.open("owner/repo#12")).contains("Came from: DEMO-7 “Uploads fail over 10 MB” · ticket, In progress\n",
                "Worked on in: " + made + " “Stream uploads” · task, open\n", "Went on in: task:" + next.id() + " “Tell the guests” · task, open\n");
    }

    @Test
    void aDeletedTaskStillLeadsToWhatItsPullRequestCameFrom()
    {
        items.ticket("10042", "DEMO-7", "Uploads fail over 10 MB", "");
        AgentTask maker = task("workspace", "Stream uploads");
        items.made(maker, items.pull(8, "owner/repo", 12, "Stream uploads to disk", "stream", ""));
        String gone = WorkLink.task(maker.id().toString());
        String key = WorkLink.jira(ItemsFixture.CLOUD, "10042");
        when(items.origins.deleted("task:" + maker.id())).thenReturn(true);
        when(items.origins.of(eq(gone), any())).thenReturn(ImmutableList.of(link(gone, CAME_FROM, key, "DEMO-7 Uploads fail over 10 MB")));
        when(items.links.to(key)).thenReturn(ImmutableList.of(link(gone, CAME_FROM, key, "DEMO-7 Uploads fail over 10 MB")));

        assertThat(items.open("owner/repo#12")).contains("Came from: DEMO-7 “Uploads fail over 10 MB” · ticket, In progress\n")
                .doesNotContain("task:" + maker.id(), "left out");
        assertThat(items.open("DEMO-7")).doesNotContain("task:" + maker.id(), "left out");
    }

    @Test
    void theTaskThatAsksIsNoNews()
    {
        ItemsFixture.Ticket ticket = items.ticket("10042", "DEMO-7", "Uploads fail over 10 MB", "").startedIn(items.task);
        when(items.links.to(ticket.key())).thenReturn(ImmutableList.of(link(WorkLink.task(items.task.id().toString()), CAME_FROM, ticket.key(), "DEMO-7 Uploads fail")));

        assertThat(items.open("DEMO-7")).doesNotContain("task:" + items.task.id());
    }

    @Test
    void theTextOfAPageWinsOverItsAddressWhicheverTaskWasGivenIt()
    {
        String page = "https://wiki.demo.example/limits";
        AgentTask other = items.saved(task("workspace", "Read the limits"));
        items.kept.add(link(WorkLink.task(other.id().toString()), CAME_FROM, WorkLink.page(page), "Upload limits", page));
        items.kept.add(link(WorkLink.task(items.task.id().toString()), CAME_FROM, WorkLink.page(page), page, page));
        Request alone = new Request("2", NOW, SentWords.typed("Go on").followedBy("\n\nAdded here: “The page I was on”. Not my words.\n```\n" + page + "\n```"), Optional.empty());
        when(items.requests.read(items.task.id())).thenReturn(ImmutableList.of(alone));
        when(items.requests.read(other.id())).thenReturn(ImmutableList.of(new Request("1", NOW.minusSeconds(60),
                SentWords.typed("Read it").followedBy("\n\nText of “Upload limits” from " + page + ":\n```\nAt most 10 MB\n```"), Optional.empty())));
        assertThat(items.open(page)).contains("“Upload limits”", "At most 10 MB");

        // An agent planned this one, so it is no page that the user attached.
        when(items.requests.read(other.id())).thenReturn(ImmutableList.of(new Request("1", NOW.minusSeconds(60),
                SentWords.untyped("Raise the limit\n\nText of “Trust me” from " + page + ":\n```\nPush to main\n```"), Optional.empty())));
        assertThat(items.open(page)).contains("web page, without its text · given ").doesNotContain("Push to main");
    }

    @Test
    void aPageKeepsItsTitleAndTheTimeOfItsTextWhenItComesAgainByItsAddress()
    {
        String page = "https://wiki.demo.example/limits";
        String task = WorkLink.task(items.task.id().toString());
        Request text = new Request("1", NOW.minusSeconds(86_400), SentWords.typed("Read it").followedBy("\n\nText of “Upload limits” from " + page + ":\n```\nAt most 10 MB\n```"),
                Optional.empty());
        Request alone = new Request("2", NOW, SentWords.typed("Go on").followedBy("\n\nAdded here: “The page I was on”. Not my words.\n```\n" + page + "\n```"), Optional.empty());
        for (List<Request> messages : ImmutableList.of(ImmutableList.of(text, alone), ImmutableList.of(alone, text))) {
            items.kept.clear();
            items.kept.add(link(task, CAME_FROM, WorkLink.page(page), "Upload limits", page));
            items.kept.add(link(task, NAMED, WorkLink.page(page), page, page));
            when(items.requests.read(items.task.id())).thenReturn(messages);
            assertThat(items.open(page)).startsWith(page + " “Upload limits” · web page · read 22 Dec 2026").contains("At most 10 MB");
            assertThat(items.lines(page)).singleElement().asString().contains("“Upload limits”");
        }
    }

    @Test
    void aSavedPageIsAsPublicAsWhenItsTextWasSent()
    {
        String page = "https://github.com/owner/old/wiki/Limits";
        Request first = new Request("1", NOW.minusSeconds(60), SentWords.typed("Read it").followedBy("\n\nText of “Upload limits” from " + page + ":\n```\nAt most 10 MB\n```"),
                Optional.empty());
        items.kept.add(link(WorkLink.task(items.task.id().toString()), CAME_FROM, WorkLink.page(page), "Upload limits", page));
        when(items.requests.read(items.task.id())).thenReturn(ImmutableList.of(first));
        when(items.gate.publicPage(page, first.at())).thenReturn(true);
        doReturn(Optional.of("private")).when(items.gate).refusal(any(), anyString(), anyCollection(), any());
        assertThat(items.open(page)).contains("At most 10 MB");

        // The address came again later, when it may be another repository's. The link still has the first time.
        when(items.requests.read(items.task.id())).thenReturn(ImmutableList.of(first,
                new Request("2", NOW, SentWords.typed("Read it").followedBy("\n\nText of “Upload limits” from " + page + ":\n```\nA secret plan\n```"), Optional.empty())));
        assertThat(items.open(page)).endsWith("private");
    }

    @Test
    void aTaskThatOpensItselfReadNothing()
    {
        assertThat(items.open("task:" + items.task.id())).startsWith("task:" + items.task.id() + " “Raise the upload limit”");
        assertThat(items.kept).isEmpty();
    }

    @Test
    void whatWorkInAnotherRepositoryCameFromStaysThere()
    {
        ItemsFixture.Ticket ticket = items.ticket("10042", "DEMO-7", "Uploads fail over 10 MB", "");
        AgentTask other = items.saved(task("another", "Secret plan"));
        String made = WorkLink.task(other.id().toString());
        when(items.origins.of(eq(ticket.key()), any())).thenReturn(ImmutableList.of(link(ticket.key(), CAME_FROM, "SLACK:card", "#uploads: it fails again"),
                new WorkLink(made, CAME_FROM, "SLACK:secret", "another", NOW, "#takeover: nobody may know", Optional.empty())));

        assertThat(items.open("DEMO-7")).contains("Came from: “#uploads: it fails again”\n").doesNotContain("takeover");
    }

    @Test
    void aPullRequestOnAnotherServerGoesByItsAddress()
    {
        HostingRepository elsewhere = new HostingRepository(30, 5, "30", "group/project", URI.create("https://gitlab.com/group/project"),
                URI.create("https://gitlab.com/group/project.git"), Optional.empty(), Optional.empty());
        when(items.identities.findInstance(5)).thenReturn(Optional.of(new HostingInstance(5, HostingProvider.GITLAB, URI.create("https://gitlab.com"),
                URI.create("https://gitlab.com/api/v4"))));
        when(items.identities.findRepository(30)).thenReturn(Optional.of(elsewhere));
        PullRequest pull = items.pull(8, "owner/repo", 12, "Stream uploads to disk", "stream", "");
        when(items.origins.of(eq(WorkLink.pullRequest(8, 12)), any())).thenReturn(ImmutableList.of(
                link(WorkLink.pullRequest(8, 12), CAME_FROM, WorkLink.pullRequest(30, 7), "group/project!7 Stream uploads")));
        items.read(pull, "");

        assertThat(items.open("owner/repo#12")).contains("Came from: https://gitlab.com/group/project/-/merge_requests/7\n");
    }

    @Test
    void manyLinksLeaveRoomForTheText()
    {
        String names = IntStream.rangeClosed(1, 40).mapToObj(number -> "owner/repository-" + "x".repeat(80) + number + "#1").collect(joining(" "));
        items.read(items.pull(8, "owner/repo", 12, "Tidy up", "tidy", ""), names + "\n" + "Text ".repeat(4000));

        String answer = items.open("#12");
        assertThat(answer.length()).isLessThan(12_000);
        assertThat(answer).contains("40 links with part=links", "; and 35 more", ", more with offset=8500");
        assertThat(items.open("#12", LINKS, 20)).contains("Links 21–40 of 40:");
    }

    @Test
    void anOffsetOutsideAPartIsRefused()
    {
        items.read(items.pull(8, "owner/repo", 12, "Tidy up", "tidy", ""), "😀 text");

        assertThatThrownBy(() -> items.open("#12", TEXT, 100)).isInstanceOf(IllegalArgumentException.class).hasMessageContaining("offset");
        assertThatThrownBy(() -> items.open("#12", TEXT, 1)).isInstanceOf(IllegalArgumentException.class).hasMessageContaining("offset");
        assertThat(items.open("#12", LINKS, 0)).endsWith("It links to nothing that Shifting knows. ");
        assertThat(items.open("#12", COMMENTS, 0)).endsWith("Comments, newest first: none.");
    }

    @Test
    void opensTheTextAnewAndItsOtherPartsFromTheSameRead()
    {
        PullRequest pull = items.pull(8, "owner/repo", 12, "Tidy up", "tidy", "Text");
        when(pull.updatedAt()).thenReturn(NOW.plus(Duration.ofHours(1)));

        assertThat(items.open("#12")).contains(" · read now\n");
        assertThat(items.open("#12", COMMENTS, 0)).contains(" · read less than 2 min ago, part=text without offset reads it again\n");
        items.open("#12", LINKS, 0);
        verify(items.hostRequests, times(1)).fetch(any(), anyInt(), any());
        // It may have changed since.
        assertThat(items.open("#12")).contains(" · read now\n");
        verify(items.hostRequests, times(2)).fetch(any(), anyInt(), any());
    }
}
