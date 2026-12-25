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
import io.github.shiftinglabs.shifting.agent.core.TaskId;
import io.github.shiftinglabs.shifting.agent.core.store.AgentTaskStore;
import io.github.shiftinglabs.shifting.core.domain.WorkLink;
import io.github.shiftinglabs.shifting.core.domain.WorkRef;
import io.github.shiftinglabs.shifting.core.hosting.HostingInstance;
import io.github.shiftinglabs.shifting.core.hosting.HostingProvider;
import io.github.shiftinglabs.shifting.core.hosting.HostingRepository;
import io.github.shiftinglabs.shifting.core.store.HostingIdentityStore;
import org.junit.jupiter.api.Test;

import java.net.URI;
import java.time.Instant;
import java.util.List;
import java.util.Optional;

import static io.github.shiftinglabs.shifting.app.items.ItemsFixture.task;
import static io.github.shiftinglabs.shifting.core.domain.WorkLink.Kind.CAME_FROM;
import static io.github.shiftinglabs.shifting.core.domain.WorkLink.Kind.NOT_READ;
import static io.github.shiftinglabs.shifting.core.domain.WorkLink.Kind.READ;
import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

class TestWorkRefs
{
    private static final Instant NOW = Instant.EPOCH;
    private static final Optional<String> NONE = Optional.empty();

    private final AgentTaskStore tasks = mock(AgentTaskStore.class);
    private final HostingIdentityStore identities = mock(HostingIdentityStore.class);
    private final WorkRefs refs = new WorkRefs(tasks, identities);

    @Test
    void namesWhatALinkLeadsToTheWayItOpensAgain()
    {
        assertThat(to(WorkLink.jira("cloud", "10042"), "DEMO-7 Uploads fail over 10 MB", "https://demo.atlassian.net/browse/DEMO-7"))
                .isEqualTo(ref(WorkRef.TICKET, "DEMO-7", "Uploads fail over 10 MB", "https://demo.atlassian.net/browse/DEMO-7"));
        // With several Jira sites a ticket goes by its address.
        assertThat(refs.to(link(READ, WorkLink.jira("cloud", "10042"), "https://demo.atlassian.net/browse/DEMO-7 Uploads fail", NONE)))
                .isEqualTo(ref(WorkRef.TICKET, "DEMO-7", "Uploads fail", "https://demo.atlassian.net/browse/DEMO-7"));
        assertThat(to("ISSUE:github.com:7001", "owner/repo#31 Blank error", "https://github.com/owner/repo/issues/31"))
                .isEqualTo(ref(WorkRef.ISSUE, "owner/repo#31", "Blank error", "https://github.com/owner/repo/issues/31"));
        assertThat(to(WorkLink.pullRequest(8, 12), "owner/repo#12", "https://github.com/owner/repo/pull/12"))
                .isEqualTo(ref(WorkRef.PULL_REQUEST, "owner/repo#12", "", "https://github.com/owner/repo/pull/12"));
        assertThat(to(WorkLink.pullRequest(8, 12), "group/project#12 Stream uploads", "https://gitlab.com/group/project/-/merge_requests/12"))
                .isEqualTo(ref(WorkRef.PULL_REQUEST, "group/project!12", "Stream uploads", "https://gitlab.com/group/project/-/merge_requests/12"));
        assertThat(to(WorkLink.slack("slack:C1:1"), "Slack, #support", "https://demo.slack.com/archives/C1/p1"))
                .isEqualTo(ref(WorkRef.SLACK, "Slack, #support", "", "https://demo.slack.com/archives/C1/p1"));
        String gmail = "https://mail.google.com/mail/?authuser=ana%40demo.example#all/t1";
        assertThat(to(WorkLink.mail("p1", "t1"), "Uploads fail", gmail)).isEqualTo(ref(WorkRef.MAIL, "mail:p1:t1", "Uploads fail", gmail));
        assertThat(to(WorkLink.mail("p1", "t1"), "mail:p1:t1 Uploads fail", gmail)).isEqualTo(ref(WorkRef.MAIL, "mail:p1:t1", "Uploads fail", gmail));
        String thread = "https://demo.slack.com/archives/C1/p1797079000000001";
        assertThat(to(WorkLink.slack("slack:C1:1797079000.000001"), thread + " ben in #platform", thread)).isEqualTo(ref(WorkRef.SLACK, "ben in #platform", "", thread));
        assertThat(to(WorkLink.slack("slack:C9"), "#uploads #uploads in Demo", "https://demo.slack.com/archives/C9"))
                .isEqualTo(ref(WorkRef.SLACK, "#uploads in Demo", "", "https://demo.slack.com/archives/C9"));
        String page = "https://wiki.demo.example/upload-limits";
        assertThat(to(WorkLink.page(page), "Upload limits", page)).isEqualTo(ref(WorkRef.PAGE, page, "Upload limits", page));
        assertThat(to(WorkLink.page(page), page + " Upload limits", page)).isEqualTo(ref(WorkRef.PAGE, page, "Upload limits", page));
    }

    @Test
    void workOfShiftingsOwnOpensInItsWorkspace()
    {
        WorkRef work = new WorkRef(WorkRef.WORK_ITEM, "work:limits", "Upload limits", "", "", NONE, Optional.of("workspace"));
        assertThat(refs.to(link(CAME_FROM, WorkLink.work("limits"), "Upload limits", NONE))).isEqualTo(work);
        assertThat(refs.to(link(READ, WorkLink.work("limits"), "work:limits Upload limits", NONE))).isEqualTo(work);

        AgentTask parent = task("another", "Move the parser");
        when(tasks.find(parent.id())).thenReturn(Optional.of(parent));
        assertThat(refs.to(link(CAME_FROM, WorkLink.task(parent.id().toString()), "task “Move it”", NONE)))
                .isEqualTo(new WorkRef(WorkRef.TASK, "task:" + parent.id(), "Move the parser", "", "", NONE, Optional.of("another")));
        // Nothing opens a deleted task. A long title was cut before its closing quote.
        String gone = TaskId.random().toString();
        assertThat(refs.to(link(CAME_FROM, WorkLink.task(gone), "task “Why do uploads fail?”", NONE)))
                .isEqualTo(new WorkRef(WorkRef.TASK, "task:" + gone, "Why do uploads fail?", "deleted", "", NONE, NONE));
        assertThat(refs.to(link(CAME_FROM, WorkLink.task(gone), "task “Why do uploads…", NONE)).title()).isEqualTo("Why do uploads…");
    }

    @Test
    void saysWhyAThingCouldNotBeRead()
    {
        assertThat(unread("DEMO-9 Jira sign-in ended")).isEqualTo(new WorkRef(WorkRef.TICKET, "DEMO-9", "", "Jira sign-in ended", "", NONE, NONE));
        assertThat(unread("owner/repo#9 not found or no access").kind()).isEqualTo(WorkRef.ISSUE);
        assertThat(unread("group/sub/project!9 no answer").kind()).isEqualTo(WorkRef.PULL_REQUEST);
        assertThat(unread("task:5f1c no longer kept").kind()).isEqualTo(WorkRef.TASK);
        assertThat(unread("mail:p1:t1 Google sign-in ended").kind()).isEqualTo(WorkRef.MAIL);
        assertThat(unread("#uploads private").kind()).isEqualTo(WorkRef.SLACK);
        String thread = "https://demo.slack.com/archives/C1/p1797079000000001";
        assertThat(unread(thread + " Slack could not be reached: open a Slack page in Shifting's window"))
                .isEqualTo(new WorkRef(WorkRef.SLACK, thread, "", "Slack could not be reached: open a Slack page in Shifting's window", "", Optional.of(thread), NONE));
        assertThat(unread("https://wiki.demo.example/limits-2026#4 not a page Shifting can open"))
                .isEqualTo(new WorkRef(WorkRef.PAGE, "https://wiki.demo.example/limits-2026#4", "", "not a page Shifting can open", "",
                        Optional.of("https://wiki.demo.example/limits-2026#4"), NONE));
    }

    @Test
    void whatWasReadSinceUnderAnotherOfItsNamesIsNoLongerMissing()
    {
        String ticket = "https://demo.atlassian.net/browse/DEMO-8";
        String page = "https://wiki.demo.example/limits";
        List<WorkLink> saved = ImmutableList.of(notRead(ticket + "?focusedCommentId=1"), notRead(page + "?version=2"), notRead("owner/repo#9"), notRead("DEMO-9"),
                link(READ, WorkLink.jira("cloud", "8"), "DEMO-8 Blank error", Optional.of(ticket)), link(READ, WorkLink.page(page), page + " Limits", Optional.of(page)),
                link(READ, "ISSUE:github.com:7009", "owner/repo#9 Blank page", Optional.of("https://github.com/owner/repo/issues/9")));

        // Another version of a page is another text.
        assertThat(WorkRefs.stillUnread(saved)).extracting(WorkRefs::name).containsExactly(page + "?version=2", "DEMO-9");
    }

    private static WorkLink notRead(String name)
    {
        return link(NOT_READ, WorkLink.unopened(name), name + " no answer", NONE);
    }

    @Test
    void aPullRequestShiftingHasNotReadStillHasItsName()
    {
        when(identities.findRepository(30)).thenReturn(Optional.of(new HostingRepository(30, 5, "30", "group/project", URI.create("https://gitlab.com/group/project"),
                URI.create("https://gitlab.com/group/project.git"), NONE, NONE)));
        when(identities.findInstance(5)).thenReturn(Optional.of(new HostingInstance(5, HostingProvider.GITLAB, URI.create("https://gitlab.com"),
                URI.create("https://gitlab.com/api/v4"))));

        assertThat(refs.pullRequest(WorkLink.pullRequest(30, 7), Optional.empty()))
                .contains(ref(WorkRef.PULL_REQUEST, "group/project!7", "", "https://gitlab.com/group/project/-/merge_requests/7"));
        assertThat(refs.pullRequest(WorkLink.pullRequest(31, 7), Optional.empty())).isEmpty();
    }

    private WorkRef to(String key, String title, String address)
    {
        return refs.to(link(CAME_FROM, key, title, Optional.of(address)));
    }

    private static WorkRef unread(String title)
    {
        return WorkRefs.unread(link(NOT_READ, WorkLink.unopened(title.split(" ")[0]), title, NONE));
    }

    private static WorkLink link(WorkLink.Kind kind, String to, String title, Optional<String> address)
    {
        return new WorkLink("TASK:reader", kind, to, "workspace", NOW, title, address);
    }

    private static WorkRef ref(String kind, String name, String title, String address)
    {
        return new WorkRef(kind, name, title, "", "", Optional.of(address), NONE);
    }
}
