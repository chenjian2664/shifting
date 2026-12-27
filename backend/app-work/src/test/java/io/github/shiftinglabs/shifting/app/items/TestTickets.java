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
import io.github.shiftinglabs.shifting.agent.spi.AgentLaneId;
import io.github.shiftinglabs.shifting.core.domain.JiraIssueSource;
import io.github.shiftinglabs.shifting.core.domain.JiraIssueTask;
import io.github.shiftinglabs.shifting.core.domain.PullRequest;
import io.github.shiftinglabs.shifting.core.domain.WorkLink;
import io.github.shiftinglabs.shifting.core.hosting.HostingPullRequest;
import io.github.shiftinglabs.shifting.integration.jira.JiraDtos;
import io.github.shiftinglabs.shifting.integration.jira.JiraIssue;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.stream.IntStream;

import static com.google.common.collect.ImmutableList.toImmutableList;
import static io.github.shiftinglabs.shifting.app.items.ItemsFixture.CLOUD;
import static io.github.shiftinglabs.shifting.app.items.ItemsFixture.NOW;
import static io.github.shiftinglabs.shifting.app.items.ItemsFixture.link;
import static io.github.shiftinglabs.shifting.app.items.ItemsFixture.task;
import static io.github.shiftinglabs.shifting.app.items.LookUp.Part.COMMENTS;
import static io.github.shiftinglabs.shifting.app.items.LookUp.Part.FILE;
import static io.github.shiftinglabs.shifting.app.items.LookUp.Part.LINKS;
import static io.github.shiftinglabs.shifting.core.domain.WorkLink.Kind.CAME_FROM;
import static io.github.shiftinglabs.shifting.core.domain.WorkLink.Kind.READ;
import static io.github.shiftinglabs.shifting.core.domain.WorkLink.Kind.READ_COMMENTS;
import static io.github.shiftinglabs.shifting.core.hosting.HostingServer.GITHUB_COM;
import static io.github.shiftinglabs.shifting.core.hosting.RepositoryVisibility.PRIVATE;
import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyBoolean;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doReturn;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class TestTickets
{
    private final ItemsFixture items = new ItemsFixture(GITHUB_COM);

    @ParameterizedTest
    @ValueSource(strings = {"DEMO-7", " demo-7 ", "https://demo.atlassian.net/browse/DEMO-7?focusedCommentId=1", "jira:cloud:10042"})
    void tellsWhatATicketSaysAndEverythingItTouches(String asked)
    {
        AgentTask first = items.saved(task("workspace", "Why do uploads fail?"));
        AgentTask followUp = items.saved(task("workspace", "Stream uploads"));
        PullRequest titled = items.pull(8, "owner/repo", 12, "DEMO-7: Stream uploads to disk", "stream", "");
        PullRequest branch = items.pull(8, "owner/repo", 15, "Raise the limit", "ana/demo-7-limit", "");
        when(items.pullRequests.findNaming(eq("DEMO-7"), anyInt())).thenReturn(ImmutableList.of(titled, branch));
        items.ticket("10003", "DEMO-3", "Uploads epic", "");
        items.ticket("10009", "DEMO-9", "Blank error on a large upload", "");
        // As Jira's text is saved.
        ItemsFixture.Ticket ticket = items.ticket("10042", "DEMO-7", "Uploads fail over 10 MB",
                "Uploads over the limit fail\\. Same as DEMO\\-9, see owner/repo\\#31\\. We use UTF\\-8 and `a\\.b`\\.")
                .comments("Oldest", "Newest").partOf("DEMO-3").field("Severity", "High").startedIn(first);
        when(items.links.to(ticket.key())).thenReturn(ImmutableList.of(link(WorkLink.task(followUp.id().toString()), CAME_FROM, ticket.key(), "DEMO-7 Uploads fail"),
                link(WorkLink.task(items.task.id().toString()), READ, ticket.key(), "DEMO-7 Uploads fail")));

        String answer = items.open(asked);

        assertThat(answer).startsWith("DEMO-7 “Uploads fail over 10 MB” · ticket, In progress · read now\n").contains(
                "Story · for nobody\nhttps://demo.atlassian.net/browse/DEMO-7\n",
                "2 comments with part=comments · 7 links with part=links\n",
                // One started from its card, the other from its page.
                "Worked on in: task:" + first.id() + " “Why do uploads fail?” · task, open; task:" + followUp.id() + " “Stream uploads” · task, open\n",
                "Parent: DEMO-3 “Uploads epic” · ticket, In progress\n",
                "Pull requests that name it: owner/repo#12 “DEMO-7: Stream uploads to disk” · pull request, open; owner/repo#15 “Raise the limit” · pull request, open\n",
                // UTF-8 is no ticket, for Shifting knows no project of that name.
                "Mentioned in description: DEMO-9 “Blank error on a large upload” · ticket, In progress\n",
                "Its text names: owner/repo#31\n",
                "Text, characters 1–", " begins]\nUploads over the limit fail. Same as DEMO-9, see owner/repo#31. We use UTF-8 and `a\\.b`.\n\nFields\nSeverity: High\n[")
                .doesNotContain("UTF-8 “");
        verify(items.links).save(link(WorkLink.task(items.task.id().toString()), READ, ticket.key(), "DEMO-7 Uploads fail over 10 MB", "https://demo.atlassian.net/browse/DEMO-7"));
        assertThat(items.open(asked, COMMENTS, 0)).containsSubsequence("Comments, newest first", "Ana · 2 Dec 2026", "Newest", "Ana · 1 Dec 2026", "Oldest");
    }

    @Test
    void theTaskThatStartedFromItLearnsWhetherItsTextChanged()
    {
        items.ticket("10042", "DEMO-7", "Uploads fail over 10 MB", "At most 10 MB\\.");
        when(items.ticketStarts.findByTaskId(items.task.id().toString())).thenReturn(accepted("Uploads fail over 10 MB", "At most 10 MB\\."));
        assertThat(items.open("DEMO-7")).contains("This task started from it on 23 Dec 2026; its title and text are the same\n").doesNotContain("Accepted on");

        when(items.ticketStarts.findByTaskId(items.task.id().toString())).thenReturn(accepted("Uploads fail", "At most 5 MB\\."));
        assertThat(items.open("DEMO-7")).contains("its title or text changed since, and what the task accepted stands below\n",
                "At most 10 MB.", "Accepted on 23 Dec 2026: “Uploads fail”\nAt most 5 MB.");
    }

    @Test
    void aTaskKeepsItsAssignmentWhenNothingElseCanBeRead()
    {
        items.signInEnded("https://demo.atlassian.net");
        when(items.ticketStarts.findByTaskId(items.task.id().toString())).thenReturn(accepted("Uploads fail over 10 MB", "At most 10 MB\\."));

        assertThat(items.open("DEMO-7")).startsWith("DEMO-7 “Uploads fail over 10 MB” · ticket · accepted by this task on 23 Dec 2026; reading it again failed: sign-in ended\n")
                .contains("At most 10 MB.");
        assertThat(items.open("DEMO-8")).isEqualTo("DEMO-8 could not be read: sign-in ended");
    }

    private Optional<JiraIssueTask> accepted(String title, String text)
    {
        return Optional.of(new JiraIssueTask(items.task.id().toString(), "workspace", new JiraIssueSource("connection-https://demo.atlassian.net", CLOUD, "10042", "DEMO-7",
                "https://demo.atlassian.net/browse/DEMO-7", title, text, NOW), "Implement DEMO-7", NOW));
    }

    @Test
    void aMovedTicketOpensByItsOldName()
    {
        items.ticket("10042", "OTHER-9", "Uploads fail over 10 MB", "");
        JiraIssue moved = items.jira.cachedIssue(CLOUD, "10042").orElseThrow();
        doReturn(moved).when(items.jira).refreshIssueByKey(anyString(), eq(CLOUD), eq("DEMO-7"));
        PullRequest before = items.pull(8, "owner/repo", 12, "DEMO-7: Stream uploads to disk", "stream", "");
        PullRequest after = items.pull(8, "owner/repo", 15, "OTHER-9: Raise the limit", "limit", "");
        when(items.pullRequests.findNaming(eq("DEMO-7"), anyInt())).thenReturn(ImmutableList.of(before));
        when(items.pullRequests.findNaming(eq("OTHER-9"), anyInt())).thenReturn(ImmutableList.of(after, before));

        assertThat(items.open("DEMO-7")).startsWith("OTHER-9 “Uploads fail over 10 MB” · ticket, In progress, moved from DEMO-7 · read now\n")
                .contains("Pull requests that name it: owner/repo#15 “OTHER-9: Raise the limit” · pull request, open; owner/repo#12 “DEMO-7: ");
        verify(items.links).save(link(WorkLink.task(items.task.id().toString()), READ, WorkLink.jira(CLOUD, "10042"), "OTHER-9 Uploads fail over 10 MB",
                "https://demo.atlassian.net/browse/OTHER-9"));
    }

    @Test
    void anEpicWithManyPartsTellsHowManyAndListsThemOnRequest()
    {
        List<String> parts = IntStream.rangeClosed(1, 150).mapToObj(number -> "DEMO-" + (1000 + number)).collect(toImmutableList());
        items.ticket("10001", "DEMO-1", "Uploads", "").parts(parts);

        assertThat(items.open("DEMO-1")).contains("Parts: DEMO-1001 “Part” · ticket, Done; ", "DEMO-1005 “Part” · ticket, Done; and 145 more\n",
                "150 links with part=links");
        assertThat(items.open("DEMO-1", LINKS, 0)).contains("Links 1–20 of 150, more with offset=20:\nParts: DEMO-1001 “Part” · ticket, Done\n",
                "Parts: DEMO-1020 “Part” · ticket, Done\n").doesNotContain("DEMO-1021");
        assertThat(items.open("DEMO-1", LINKS, 140)).contains("Links 141–150 of 150:\nParts: DEMO-1141 ", "Parts: DEMO-1150 ");
        // Its later parts go on with what was read.
        verify(items.jira, times(1)).detail(anyString(), eq(CLOUD), eq("10001"), anyBoolean());
    }

    @Test
    void aTurnThatShiftingStartedReadsTicketsAsTheyAreSaved()
    {
        items.ticket("10042", "DEMO-7", "Uploads fail over 10 MB", "").file("77", "upload.log");
        items.unattended();

        assertThat(items.open("DEMO-7")).startsWith("DEMO-7 “Uploads fail over 10 MB” · ticket, In progress · saved 3 hours ago\n");
        assertThat(items.open("DEMO-8")).isEqualTo("DEMO-8 could not be read: not saved yet, and Shifting asks Jira only in a turn the user starts");
        assertThat(items.openFile("DEMO-7", "77")).endsWith("\nFile 77 could not be read: Shifting asks Jira only in a turn the user starts");
        verify(items.jira, never()).detail(anyString(), anyString(), anyString(), eq(true));
        verify(items.jira, never()).refreshIssueByKey(anyString(), anyString(), anyString());
    }

    @Test
    void whatCannotBeReadSaysWhy()
    {
        items.ticket("10042", "DEMO-7", "Uploads fail over 10 MB", "");
        doThrow(new ResponseStatusException(HttpStatus.UNAUTHORIZED, "token secret-credential")).when(items.jira).detail(anyString(), anyString(), eq("10042"), eq(true));

        assertThat(items.open("DEMO-7")).startsWith("DEMO-7 “Uploads fail over 10 MB” · ticket, In progress · saved 3 hours ago; reading it again failed: sign-in ended\n")
                .doesNotContain("secret-credential");
        doThrow(new ResponseStatusException(HttpStatus.NOT_FOUND, "secret-credential")).when(items.jira).refreshIssueByKey(anyString(), anyString(), eq("DEMO-8"));
        assertThat(items.open("DEMO-8")).isEqualTo("DEMO-8 could not be read: not found or no access");
        assertThat(items.open("DEMO-9")).isEqualTo("DEMO-9 could not be read: no answer");
    }

    @Test
    void aSignInThatEndedKeepsWhatWasSaved()
    {
        items.ticket("10042", "DEMO-7", "Uploads fail over 10 MB", "");
        items.sites();
        doThrow(new ResponseStatusException(HttpStatus.UNAUTHORIZED)).when(items.jira).detail(anyString(), anyString(), eq("10042"), eq(true));

        assertThat(items.open("DEMO-7")).startsWith("https://demo.atlassian.net/browse/DEMO-7 “Uploads fail over 10 MB” · ticket, In progress · saved 3 hours ago; "
                + "reading it again failed: sign-in ended\n");
        assertThat(items.open("https://demo.atlassian.net/browse/DEMO-7")).contains("Uploads fail over 10 MB");
        assertThat(items.open("DEMO-8")).isEqualTo("DEMO-8 could not be read: No connected Jira site matches that ticket");
    }

    @Test
    void aSignInThatEndedIsTheReason()
    {
        String demo = "https://demo.atlassian.net";
        items.signInEnded(demo);
        assertThat(items.open("DEMO-8")).isEqualTo("DEMO-8 could not be read: sign-in ended");
        assertThat(items.open(demo + "/browse/DEMO-8")).isEqualTo(demo + "/browse/DEMO-8 could not be read: sign-in ended");

        // Another site is connected and has no such project, so the key means the ticket that is saved.
        items.signInEnded(demo, "https://other.atlassian.net");
        items.ticket("10042", "DEMO-7", "Uploads fail over 10 MB", "");
        doThrow(new ResponseStatusException(HttpStatus.UNAUTHORIZED)).when(items.jira).detail(anyString(), anyString(), eq("10042"), eq(true));
        assertThat(items.open("DEMO-7")).startsWith(demo + "/browse/DEMO-7 “Uploads fail over 10 MB”").contains("; reading it again failed: sign-in ended\n");
        assertThat(items.open(demo + "/browse/DEMO-8")).isEqualTo(demo + "/browse/DEMO-8 could not be read: sign-in ended");
    }

    @Test
    void aBoardsPageNamesTheTicketThatIsOpenOnIt()
    {
        items.ticket("10042", "DEMO-7", "Uploads fail over 10 MB", "");

        assertThat(items.open("https://demo.atlassian.net/jira/software/projects/DEMO/boards/1?selectedIssue=DEMO-7&view=detail"))
                .startsWith("DEMO-7 “Uploads fail over 10 MB”");
    }

    @Test
    void aPickNamesItsTicketAndAnIdDoesNot()
    {
        items.ticket("10042", "DEMO-7", "Uploads fail over 10 MB", "");
        items.ticket("10009", "DEMO-9", "The log", "");
        items.read(items.pull(8, "owner/repo", 12, "Tidy up", "tidy", ""), "As [Uploads fail](jira:cloud:10042) asks. The pod is demo-9f8c7d6b5-x2x.");

        assertThat(items.open("owner/repo#12")).contains("Its text names: DEMO-7 “Uploads fail over 10 MB” · ticket, In progress\n").doesNotContain("DEMO-9");
    }

    @Test
    void aRequestGoesByThePresentNameOfItsRepository()
    {
        items.repository(9, "neworg/tool", PRIVATE);
        when(items.workspaces.findByHostingRepositoryId(9)).thenReturn(Optional.of(items.workspace));
        PullRequest merged = items.pull(9, "oldorg/tool", 1, "DEMO-7: Raise the limit", "limit", "");
        long row = merged.id();
        when(items.pullRequests.findHostingIdentity(row)).thenReturn(Optional.of(new HostingPullRequest(row, 9, 1)));
        when(items.pullRequests.findNaming(eq("DEMO-7"), anyInt())).thenReturn(ImmutableList.of(merged));
        items.ticket("10042", "DEMO-7", "Uploads fail over 10 MB", "");

        assertThat(items.open("DEMO-7")).contains("Pull requests that name it: neworg/tool#1 “DEMO-7: Raise the limit” · pull request, open\n");
    }

    @Test
    void readsOneOfItsFilesInParts()
    {
        items.ticket("10042", "DEMO-7", "Uploads fail over 10 MB", "").file("77", "upload.log");
        when(items.jiraFiles.file("connection-https://demo.atlassian.net", CLOUD, "10042", "77", AgentLaneId.CLAUDE_CLI, Optional.empty(), Optional.of("workspace")))
                .thenReturn("x".repeat(8500) + "end");

        assertThat(items.open("DEMO-7")).contains("1 file with part=file");
        assertThat(items.open("DEMO-7", FILE, 0)).contains("Files, of which part=file with file=<id> reads one", "77 · upload.log · text/plain · 2 KB");
        assertThat(items.openFile("DEMO-7", "77")).contains("File 77, characters 1–8500 of 8503, more with offset=8500");
        when(items.jiraFiles.file(any(), any(), any(), eq("78"), any(), any(), any())).thenThrow(new ResponseStatusException(HttpStatus.NOT_FOUND));
        assertThat(items.openFile("DEMO-7", "78")).startsWith("DEMO-7 “Uploads fail over 10 MB”").endsWith("\nFile 78 could not be read: not found or no access");
        when(items.jiraFiles.file(any(), any(), any(), eq("79"), any(), any(), any())).thenThrow(new ResponseStatusException(HttpStatus.PAYLOAD_TOO_LARGE));
        assertThat(items.openFile("DEMO-7", "79")).endsWith("\nFile 79 could not be read: too large");
        when(items.jiraFiles.file(any(), any(), any(), eq("80"), any(), any(), any())).thenThrow(new IllegalArgumentException("Unsupported attachment. Choose a screenshot"))
                .thenThrow(new IllegalArgumentException("Illegal character at index 9: https://files.example/80?token=secret-credential"));
        assertThat(items.openFile("DEMO-7", "80")).endsWith("\nFile 80 could not be read: Unsupported attachment. Choose a screenshot");
        assertThat(items.openFile("DEMO-7", "80")).endsWith("\nFile 80 could not be read: no answer");
    }

    @Test
    void withSeveralSitesATicketGoesByItsAddress()
    {
        items.sites("https://demo.atlassian.net", "https://other.atlassian.net");
        items.ticket("10003", "DEMO-3", "Uploads epic", "");
        items.ticket("10042", "DEMO-7", "Uploads fail over 10 MB", "See DEMO-3, DEMO-4 and https://elsewhere.example/browse/DEMO-5").linked("blocks", "DEMO-9", "Blank error");

        String address = "https://demo.atlassian.net/browse/DEMO-7";
        assertThat(items.open("https://demo.atlassian.net/browse/demo-7/?focusedCommentId=3")).startsWith(address + " “Uploads fail over 10 MB”")
                .contains("Blocks: https://demo.atlassian.net/browse/DEMO-9 “Blank error” · ticket, Done\n",
                        "Mentioned in description: https://demo.atlassian.net/browse/DEMO-3 “Uploads epic” · ticket, In progress; https://demo.atlassian.net/browse/DEMO-4\n");
        assertThat(items.open("DEMO-4")).isEqualTo("DEMO-4 could not be read: several Jira sites are connected; SEARCH DEMO-4 tells its address");
        // The one that is saved tells the site.
        assertThat(items.open("DEMO-7")).startsWith(address + " “Uploads fail over 10 MB”");
        items.read(items.pull(8, "owner/repo", 12, "DEMO-7: Stream uploads to disk", "ana/demo-7-stream", ""), "Fixes DEMO-7");
        assertThat(items.open("owner/repo#12")).contains("Its text names: " + address + " “Uploads fail over 10 MB” · ticket, In progress\n");
    }

    @Test
    void aTicketOfASiteWhoseSignInEndedIsNotTakenForAnotherWithItsKey()
    {
        items.ticket("10005", "DEMO-5", "On the connected site", "");
        items.elsewhere("20005", "DEMO-5", "On the other site");
        doThrow(new ResponseStatusException(HttpStatus.UNAUTHORIZED)).when(items.jira).detail(anyString(), eq("other"), eq("20005"), eq(true));
        String address = "https://other.atlassian.net/browse/DEMO-5";
        items.read(items.pull(8, "owner/repo", 12, "Tidy up", "tidy", ""), "See " + address);

        assertThat(items.open(address)).startsWith(address + " “On the other site” · ticket, In progress · saved 3 hours ago; reading it again failed: sign-in ended\n");
        assertThat(items.open("owner/repo#12")).contains("Its text names: " + address + " “On the other site” · ticket, In progress\n");
        assertThat(items.open("DEMO-5")).startsWith("DEMO-5 “On the connected site”");
    }

    @Test
    void inPublicAPrivateTicketIsOnlyTheKeyThatTheTextSays()
    {
        items.publicWith();
        // Its site's sign-in has ended, so only what is saved tells where the ticket is.
        items.sites();
        items.ticket("10009", "DEMO-9", "Blank error", "");
        items.read(items.pull(8, "owner/repo", 12, "Tidy up", "tidy", ""), "Same as DEMO-9");

        assertThat(items.open("owner/repo#12")).contains("Its text names: DEMO-9 · private, ask the user to name it\n").doesNotContain("atlassian.net");
    }

    @Test
    void theKeyThatTwoSitesHaveBringsNeitherTicket()
    {
        items.sites("https://demo.atlassian.net", "https://other.atlassian.net");
        items.ticket("10005", "DEMO-5", "On the one site", "");
        items.elsewhere("20005", "DEMO-5", "On the other site");
        items.publicWith("https://demo.atlassian.net/browse/DEMO-5", "DEMO-5");

        assertThat(items.open("https://demo.atlassian.net/browse/DEMO-5")).contains("On the one site");
        String other = "https://other.atlassian.net/browse/DEMO-5";
        assertThat(items.open(other)).isEqualTo(other + " could not be read: " + other + " is private");
    }

    @Test
    void aRequestThatOnlyAnotherAccountReadIsNotNamed()
    {
        items.repository(9, "owner/diary", PRIVATE);
        PullRequest hidden = items.pull(9, "owner/diary", 12, "DEMO-7: Hide the leak", "hide", "");
        PullRequest own = items.pull(8, "owner/repo", 15, "DEMO-7: Raise the limit", "limit", "");
        when(items.pullRequests.findNaming(eq("DEMO-7"), anyInt())).thenReturn(ImmutableList.of(hidden, own));
        items.ticket("10042", "DEMO-7", "Uploads fail over 10 MB", "");

        assertThat(items.open("DEMO-7")).contains("Pull requests that name it: owner/repo#15 “DEMO-7: Raise the limit” · pull request, open\n",
                "Links left out because they may be private or belong to another repository: 1\n").doesNotContain("diary");
    }

    @Test
    void whatStandsUnderTheWebLinksOpensLikeAnyOtherLink()
    {
        items.ticket("9", "DEMO-9", "Raise the limit", "");
        items.ticket("10042", "DEMO-7", "Uploads fail over 10 MB", "").pages(new JiraDtos.WebLink("Upload limits", "https://wiki.demo.example/limits"),
                new JiraDtos.WebLink("The report", "https://github.com/owner/repo/issues/31"), new JiraDtos.WebLink("", "https://demo.atlassian.net/browse/DEMO-9"));

        assertThat(items.open("DEMO-7")).contains("Web links: https://wiki.demo.example/limits “Upload limits” · link; owner/repo#31 “The report” · issue; "
                + "DEMO-9 “Raise the limit” · ticket, In progress\n").doesNotContain("was not read");
        // The address stands in the ticket, which this repository may read. What the page is called is the page's.
        when(items.limits.pageRefusal("workspace", "https://wiki.demo.example/limits")).thenReturn(Optional.of("demo.example is not allowed in owner/repo"));
        assertThat(items.open("DEMO-7")).contains("Web links: https://wiki.demo.example/limits · not allowed in this repository; owner/repo#31 “The report” · issue; ")
                .doesNotContain("Upload limits");
    }

    @Test
    void webLinksThatWereNotReadAreMissed()
    {
        items.ticket("10042", "DEMO-7", "Uploads fail over 10 MB", "").pages();

        assertThat(items.open("DEMO-7")).contains("What stands under its web links was not read\n");
    }

    @Test
    void aLinkWithoutWordsIsStillOne()
    {
        items.ticket("10042", "DEMO-7", "Uploads fail over 10 MB", "").linked("", "DEMO-9", "Blank error");

        assertThat(items.open("DEMO-7")).contains("Linked: DEMO-9 “Blank error” · ticket, Done\n", " begins]\nFields\nCreated: 1 Dec 2026\n[");
    }

    @Test
    void inAPublicRepositoryATicketWaitsForTheUserAndSoDoesEverythingItBelongsTo()
    {
        items.publicWith();
        AgentTask first = items.saved(task("workspace", "Why do uploads fail?"));
        when(items.gate.holds(first)).thenReturn(true);
        PullRequest pull = items.pull(8, "owner/repo", 12, "Stream uploads to disk", "stream", "Fixes what DEMO-9 says");
        items.read(pull, "Fixes what DEMO-9 says");
        items.made(first, pull);
        items.ticket("10042", "DEMO-7", "Uploads fail over 10 MB", "");
        items.ticket("10009", "DEMO-9", "Blank error on a large upload", "");
        when(items.origins.of(eq(WorkLink.task(first.id().toString())), any())).thenReturn(ImmutableList.of(
                link(WorkLink.task(first.id().toString()), CAME_FROM, WorkLink.jira(CLOUD, "10042"), "DEMO-7 Uploads fail over 10 MB")));

        assertThat(items.open("owner/repo#12"))
                // The public text names it anyway; what came before is private, and nobody asked for it.
                .contains("Its text names: DEMO-9 · private, ask the user to name it\n", "Links left out because they may be private or belong to another repository: 2\n")
                .doesNotContain("DEMO-7", first.id().toString(), "Blank error");
        assertThat(items.open("DEMO-9")).isEqualTo("DEMO-9 could not be read: DEMO-9 is private");
        assertThat(items.lines("jira:cloud:10042", "pr:owner/repo#12")).containsExactly("owner/repo#12 “Stream uploads to disk” · pull request, open");
        verify(items.jira, never()).detail(anyString(), anyString(), anyString(), anyBoolean());
    }

    @Test
    void aTicketNamedInARunningTurnIsOnlyANameUntilTheNext()
    {
        items.publicWith("DEMO-7");
        when(items.gate.closed(items.task)).thenReturn(false);
        items.ticket("10042", "DEMO-7", "Uploads fail over 10 MB", "");
        items.read(items.pull(8, "owner/repo", 12, "Stream uploads to disk", "stream", ""), "Fixes DEMO-7");

        assertThat(items.lines("jira:cloud:10042")).isEmpty();
        assertThat(items.open("owner/repo#12")).contains("Its text names: DEMO-7 · private, opens with the user's next message\n").doesNotContain("Uploads fail");
        when(items.gate.closed(items.task)).thenReturn(true);
        assertThat(items.open("owner/repo#12")).contains("Its text names: DEMO-7 “Uploads fail over 10 MB” · ticket, In progress\n");
    }

    @Test
    void whatATicketTheUserBroughtInLinksToOpensToo()
    {
        items.publicWith("DEMO-7");
        items.ticket("10011", "DEMO-11", "Not linked from anywhere private", "");
        items.ticket("10010", "DEMO-10", "Two steps away", "");
        items.ticket("10009", "DEMO-9", "Blank error on a large upload", "Because of DEMO-10");
        items.ticket("10042", "DEMO-7", "Uploads fail over 10 MB", "Same as DEMO-9");
        items.read(items.pull(8, "owner/repo", 12, "Stream uploads to disk", "stream", ""), "Like DEMO-11 and DEMO-9");

        assertThat(items.open("DEMO-9")).isEqualTo("DEMO-9 could not be read: DEMO-9 is private");
        assertThat(items.open("DEMO-7")).contains("Mentioned in description: DEMO-9 “Blank error on a large upload” · ticket, In progress");
        assertThat(items.open("DEMO-10")).isEqualTo("DEMO-10 could not be read: DEMO-10 is private");
        assertThat(items.open("DEMO-9")).startsWith("DEMO-9 “Blank error on a large upload”");
        assertThat(items.open("DEMO-10")).startsWith("DEMO-10 “Two steps away”");
        // A name in public text brings nothing, whatever the agent opened before.
        assertThat(items.open("owner/repo#12")).contains("DEMO-11 · private, ask the user to name it; DEMO-9 “Blank error on a large upload”");
        assertThat(items.open("DEMO-11")).isEqualTo("DEMO-11 could not be read: DEMO-11 is private");
    }

    @Test
    void aTicketThatWasOnlyListedTellsWhatIsMissing()
    {
        items.ticket("10042", "DEMO-7", "Uploads fail over 10 MB", "");
        JiraIssue issue = items.jira.cachedIssue(CLOUD, "10042").orElseThrow();
        doReturn(bare(issue, Optional.empty())).when(items.jira).detail(anyString(), anyString(), anyString(), anyBoolean());
        items.unattended();

        assertThat(items.open("DEMO-7")).contains(" · saved without its comments, links, fields and files, last changed " + ItemText.time(NOW.minusSeconds(86_400)) + "\n",
                "Its oldest comments are not here\n", "It has more parts than are here\n", "Text: none.");
        assertThat(items.open("DEMO-7", COMMENTS, 0)).endsWith("Comments, newest first: none.");
        assertThat(items.kept).extracting(WorkLink::kind).as("what was said there is still new to the task").contains(READ).doesNotContain(READ_COMMENTS);
        // One that was read in full always has a field, but not when an older version of Shifting saved it.
        doReturn(bare(issue, Optional.of(NOW.minusSeconds(3 * 3600)))).when(items.jira).detail(anyString(), anyString(), anyString(), anyBoolean());
        assertThat(items.open("DEMO-7")).contains(" · saved 3 hours ago, without its fields and files\n");
    }

    private static JiraDtos.Detail bare(JiraIssue issue, Optional<Instant> fetchedAt)
    {
        return JiraDtos.Detail.builder().issue(issue).fetchedAt(fetchedAt).commentsTruncated(true).childrenTruncated(true).build();
    }
}
