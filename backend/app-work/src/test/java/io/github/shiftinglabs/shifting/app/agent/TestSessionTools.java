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
package io.github.shiftinglabs.shifting.app.agent;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.google.common.collect.ImmutableList;
import io.github.shiftinglabs.codej.Tool;
import io.github.shiftinglabs.shifting.agent.core.AgentTask;
import io.github.shiftinglabs.shifting.agent.core.AgentTaskDefaults;
import io.github.shiftinglabs.shifting.agent.core.AgentTurn;
import io.github.shiftinglabs.shifting.agent.core.AgentTurnSettings;
import io.github.shiftinglabs.shifting.agent.core.DevelopmentAutomation;
import io.github.shiftinglabs.shifting.agent.core.RepositoryIdentity;
import io.github.shiftinglabs.shifting.agent.core.TaskId;
import io.github.shiftinglabs.shifting.agent.core.TaskToolCatalog;
import io.github.shiftinglabs.shifting.agent.core.TaskWorktree;
import io.github.shiftinglabs.shifting.agent.core.TitleSource;
import io.github.shiftinglabs.shifting.agent.core.TurnId;
import io.github.shiftinglabs.shifting.agent.core.store.AgentTaskStore;
import io.github.shiftinglabs.shifting.agent.core.store.AgentTurnStore;
import io.github.shiftinglabs.shifting.agent.spi.AgentLaneId;
import io.github.shiftinglabs.shifting.agent.spi.AgentPermissionPolicy;
import io.github.shiftinglabs.shifting.agent.spi.AgentPermissionScope;
import io.github.shiftinglabs.shifting.agent.spi.ReviewBridge;
import io.github.shiftinglabs.shifting.agent.spi.SessionAccess;
import io.github.shiftinglabs.shifting.app.discussion.HeldAnswers;
import io.github.shiftinglabs.shifting.app.discussion.MemoryTalkShareStore;
import io.github.shiftinglabs.shifting.app.localreview.LocalReviewService;
import io.github.shiftinglabs.shifting.app.memory.MemoryService;
import io.github.shiftinglabs.shifting.app.memory.MemorySources;
import io.github.shiftinglabs.shifting.app.memory.MemorySwitches;
import io.github.shiftinglabs.shifting.app.memory.MemoryTools;
import io.github.shiftinglabs.shifting.app.review.ReviewToolAssignment;
import io.github.shiftinglabs.shifting.app.service.ci.CiRawLogStore;
import io.github.shiftinglabs.shifting.app.service.hosting.HostingIntegrations;
import io.github.shiftinglabs.shifting.app.service.pr.PullRequestService;
import io.github.shiftinglabs.shifting.app.service.settings.SourceAccess;
import io.github.shiftinglabs.shifting.app.workitem.WorkItemTools;
import io.github.shiftinglabs.shifting.app.workspace.ManagedWorktreeService;
import io.github.shiftinglabs.shifting.app.workspace.WorkspaceHostingService;
import io.github.shiftinglabs.shifting.app.workspace.WorkspaceRelationships;
import io.github.shiftinglabs.shifting.core.ci.CiAutofixStore;
import io.github.shiftinglabs.shifting.core.domain.JiraIssueSource;
import io.github.shiftinglabs.shifting.core.domain.JiraIssueTask;
import io.github.shiftinglabs.shifting.core.domain.RepoRef;
import io.github.shiftinglabs.shifting.core.domain.Workspace;
import io.github.shiftinglabs.shifting.core.hosting.WorkspaceHostingBinding;
import io.github.shiftinglabs.shifting.core.review.AgentReviewStore;
import io.github.shiftinglabs.shifting.core.store.JiraIssueTaskStore;
import io.github.shiftinglabs.shifting.core.store.PrDetailStore;
import io.github.shiftinglabs.shifting.core.store.PullRequestStore;
import io.github.shiftinglabs.shifting.core.store.PullRequestTaskStore;
import io.github.shiftinglabs.shifting.core.store.WorkItemStore;
import io.github.shiftinglabs.shifting.core.store.WorkLinkStore;
import io.github.shiftinglabs.shifting.core.store.WorkspaceStore;
import io.github.shiftinglabs.shifting.integration.google.GoogleAccount;
import io.github.shiftinglabs.shifting.integration.google.GoogleMailbox;
import io.github.shiftinglabs.shifting.integration.google.GoogleStatus;
import io.github.shiftinglabs.shifting.integration.google.GoogleWorkspace;
import io.github.shiftinglabs.shifting.integration.jira.JiraClient;
import io.github.shiftinglabs.shifting.integration.jira.JiraConnections;
import org.junit.jupiter.api.Test;
import org.mockito.MockMakers;

import java.nio.file.Path;
import java.time.Clock;
import java.time.Duration;
import java.util.List;
import java.util.Optional;

import static com.google.common.collect.ImmutableList.toImmutableList;
import static io.github.shiftinglabs.shifting.agent.core.AgentTaskFixtures.created;
import static io.github.shiftinglabs.shifting.app.items.PrivateItemsFixtures.nothingClosed;
import static io.github.shiftinglabs.shifting.app.items.PrivateItemsFixtures.provider;
import static java.time.Instant.EPOCH;
import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;
import static org.mockito.Mockito.withSettings;

/**
 * Which of Shifting's tools each kind of session gets, in the order its agent reads them. Every feature here has something to offer, so only
 * the kind of session decides. A wrong row could let a review or an unattended repair write as the user.
 */
class TestSessionTools
{
    /** Marks a tool that the agent's own helpers may call too. */
    private static final String HELPERS = " +helpers";
    private static final AgentPermissionScope OWN_TASK = new AgentPermissionScope(AgentPermissionPolicy.AUTO, SessionAccess.FULL, false);
    private static final AgentPermissionScope REVIEW = new AgentPermissionScope(AgentPermissionPolicy.AUTO, SessionAccess.FULL, true).withReadOnlySubagents(true);
    private static final List<String> WRITES_AS_THE_USER = ImmutableList.of("browser", "read_task_jira", "transition_task_jira", "comment_task_jira", "send_email",
            "pull_request_steps", "replace_task_pull_request", "push_task_branch", "close_task_pull_request", "reply_task_pull_request_threads", "create_issue",
            "create_task_pull_request", "update_task_pull_request_description", "update_task_pull_request_title", "set_task_pull_request_labels", "mark_task_pull_request_ready",
            "mark_task_pull_request_draft", "request_task_pull_request_reviewers", "comment_task_pull_request");
    private static final List<String> OWN_WORK = ImmutableList.of("look_up +helpers", "report_development_result +helpers", "rename_task +helpers",
            "create_draft_pull_request +helpers", "related_workspace_work");
    private static final List<String> LOCAL_COMMENTS = ImmutableList.of("list_local_review_comments +helpers", "reply_local_review_comment +helpers",
            "resolve_local_review_comment +helpers", "read_shared_talk");

    private final TaskId id = TaskId.random();
    private final AgentTaskStore tasks = mock(AgentTaskStore.class);
    private final AgentTurnStore turns = mock(AgentTurnStore.class);

    @Test
    void theUsersOwnTaskGetsEverything()
    {
        assertThat(offered(OWN_TASK)).containsExactlyElementsOf(all(ImmutableList.of("work_items +helpers", "read_pull_request_ci +helpers", "read_ci_raw_log +helpers"),
                LOCAL_COMMENTS, ImmutableList.of("repository_memory +helpers", "repository_memory_save"), OWN_WORK, WRITES_AS_THE_USER));
        // Shifting publishes for a task from an issue or a ticket, and it has the same tools.
        assertThat(offered(OWN_TASK.withPublicationProtected(true))).isEqualTo(offered(OWN_TASK));
    }

    @Test
    void aTaskThatHoldsSomethingPrivateCannotSaveToMemory()
    {
        List<String> open = offered(OWN_TASK);
        assertThat(offered(OWN_TASK.withPublicationProtected(true).withReviewSandboxedCommands(true)))
                .containsExactlyElementsOf(open.stream().filter(tool -> !tool.equals("repository_memory_save")).collect(toImmutableList()));
    }

    @Test
    void aReviewKeepsToItsReviewAndNeverWritesAsTheUser()
    {
        assertThat(offered(REVIEW)).containsExactly("review_get_context +helpers", "review_finish", "list_local_review_comments +helpers", "reply_local_review_comment",
                "resolve_local_review_comment", "read_shared_talk", "repository_memory +helpers", "repository_memory_save");
        // In a borrowed checkout it has its own tools and nothing else.
        assertThat(offered(REVIEW.withAccess(SessionAccess.REVIEW_READ_ONLY))).containsExactly("review_get_context +helpers", "review_finish");
    }

    @Test
    void anUnattendedRunNeverWritesAsTheUser()
    {
        assertThat(offered(OWN_TASK.withPolicy(AgentPermissionPolicy.CI_AUTOFIX))).containsExactlyElementsOf(all(
                ImmutableList.of("work_items +helpers", "read_pull_request_ci +helpers", "read_ci_raw_log +helpers", "propose_ci_description +helpers",
                        "request_ci_rerun +helpers", "ask_ci_question +helpers", "read_ci_memory +helpers"),
                LOCAL_COMMENTS, ImmutableList.of("repository_memory +helpers", "repository_memory_save"), OWN_WORK));
        assertThat(offered(OWN_TASK.withPolicy(AgentPermissionPolicy.CHERRY_PICK))).containsExactlyElementsOf(all(ImmutableList.of("work_items +helpers"),
                LOCAL_COMMENTS, ImmutableList.of("repository_memory +helpers", "repository_memory_save"), OWN_WORK));
    }

    @Test
    void aSessionWithRestrictedAccessGetsNothing()
    {
        for (SessionAccess access : SessionAccess.values()) {
            if (access.restricted()) {
                assertThat(offered(OWN_TASK.withAccess(access))).as(access.name()).isEmpty();
            }
        }
    }

    @SafeVarargs
    private static List<String> all(List<String>... groups)
    {
        return ImmutableList.copyOf(groups).stream().flatMap(List::stream).collect(toImmutableList());
    }

    /** The names of the session's tools, in order. */
    private List<String> offered(AgentPermissionScope scope)
    {
        AgentTask task = created(id, true, "Fix ordering", TitleSource.USER, AgentLaneId.CODEX_CLI,
                new TaskWorktree(id, "workspace", new RepositoryIdentity("owner", "repo"), Path.of("/tmp", id.toString()), "shifting/task/" + id, "a".repeat(40)),
                AgentTaskDefaults.forPermission(scope.policy()), EPOCH);
        AgentTurn turn = AgentTurn.accepted(TurnId.random(), id, "first", new AgentTurnSettings(Optional.of("model"), Optional.empty(), scope.policy(),
                Duration.ofMinutes(10), ImmutableList.of(), Optional.empty(), Optional.of(DevelopmentAutomation.DEFAULT)), EPOCH);
        when(tasks.find(id)).thenReturn(Optional.of(task));
        when(turns.findActive(id)).thenReturn(Optional.of(turn));
        return catalog(task).forSession(id.toString(), scope, (_, _) -> {
            throw new AssertionError("Offering a tool asks for nothing");
        }).tools().stream().map(tool -> tool.name() + (tool.subagents() ? HELPERS : "")).collect(toImmutableList());
    }

    /** Every feature with something to offer to this task. */
    private TaskToolCatalog catalog(AgentTask task)
    {
        ObjectMapper mapper = new ObjectMapper();
        TaskPublicationService publications = mock(TaskPublicationService.class);
        when(publications.offered(id)).thenReturn(Optional.of(task));
        WorkspaceStore workspaces = mock(WorkspaceStore.class);
        Workspace workspace = mock(Workspace.class, withSettings().mockMaker(MockMakers.INLINE));
        when(workspace.id()).thenReturn("workspace");
        when(workspace.selectedRepository()).thenReturn(RepoRef.of("owner", "repo"));
        when(workspace.monitoredRepository()).thenReturn(RepoRef.of("owner", "repo"));
        when(workspace.server()).thenReturn(HostingTestFixture.route("owner/repo", "token").session().access().server());
        when(workspaces.findById("workspace")).thenReturn(Optional.of(workspace));
        when(workspaces.findHostingBinding("workspace")).thenReturn(Optional.of(new WorkspaceHostingBinding("workspace", 1, 2, Optional.empty())));
        LocalReviewService comments = mock(LocalReviewService.class);
        when(comments.availableForAgent(id.toString())).thenReturn(true);
        when(comments.readsFindings(id.toString())).thenReturn(true);
        MemoryService memories = mock(MemoryService.class);
        when(memories.switches("workspace")).thenReturn(new MemorySwitches(true, true));
        InteractiveTaskNaming naming = mock(InteractiveTaskNaming.class);
        when(naming.renamable(task)).thenReturn(true);
        RelatedWorkspaceWork related = mock(RelatedWorkspaceWork.class);
        when(related.eligible(id.toString())).thenReturn(Optional.of(task));
        TaskPullRequestReplacementService replacements = mock(TaskPullRequestReplacementService.class);
        when(replacements.eligible(id)).thenReturn(Optional.of(task));
        JiraIssueTaskStore tickets = mock(JiraIssueTaskStore.class);
        JiraIssueTask ticket = new JiraIssueTask(id.toString(), "workspace", new JiraIssueSource("connection", "cloud", "1001", "DEMO-7",
                "https://example.atlassian.net/browse/DEMO-7", "Title", "Description", EPOCH), "Fix the title", EPOCH);
        when(tickets.findByTaskId(id.toString())).thenReturn(Optional.of(ticket));
        when(tickets.findBySource("cloud", "1001")).thenReturn(Optional.of(ticket));
        GoogleWorkspace google = mock(GoogleWorkspace.class);
        when(google.status()).thenReturn(new GoogleStatus(new GoogleStatus.Connector(GoogleStatus.ConnectorState.READY, 0, Optional.empty()),
                ImmutableList.of(new GoogleAccount("p1", "people/p1", "riley@example.com", "Riley", GoogleAccount.State.READY, Optional.empty())), Optional.empty()));
        AgentReviewStore reviews = mock(AgentReviewStore.class);
        Tool context = Tool.withSchema("review_get_context", "Read the review", "{}", _ -> "").forSubagents();
        Tool finish = Tool.withSchema("review_finish", "Finish the review", "{}", _ -> "");
        JiraTools jira = new JiraTools(provider(publications), turns, tickets, mock(JiraClient.class), mock(JiraConnections.class), mock(SourceAccess.class),
                mock(TaskTurnWords.class), nothingClosed(), mock(), mock(), mapper);
        return TaskToolCatalog.builder()
                .reviews(_ -> Optional.of(new ReviewBridge(ImmutableList.of(context, finish), "Review privately")))
                .issueBound(_ -> false)
                .privateGiven(_ -> false)
                .hostClosed(_ -> false)
                .closedFolders(_ -> ImmutableList.of())
                .mcpServers(_ -> ImmutableList.of())
                .features(ImmutableList.of(
                        new WorkItemTools(tasks, mock(), mock(), mock(), mock(WorkItemStore.class), mock(WorkLinkStore.class), mock(), nothingClosed(), mock(), mock(), mapper,
                                Clock.systemUTC()),
                        new PullRequestCheckTools(tasks, workspaces, mock(ManagedWorktreeService.class, withSettings().mockMaker(MockMakers.INLINE)),
                                mock(PullRequestStore.class), mock(PullRequestService.class), mock(PrDetailStore.class), mock(WorkspaceHostingService.class),
                                mock(HostingIntegrations.class), mapper, mock(CiRawLogStore.class), mock(CiAutofixStore.class), turns, mock(),
                                mock(PullRequestTaskStore.class), mock()),
                        new LocalCommentTools(provider(comments), new MemoryTalkShareStore(), nothingClosed(), mapper),
                        new MemoryTools(tasks, reviews, memories, mock(MemorySources.class), mapper, mock(WorkspaceRelationships.class), mock(ReviewToolAssignment.class), mock()),
                        new LookUpTools(tasks, turns, mock(TaskTurnWords.class), workspaces, mock(HostingIntegrations.class), nothingClosed(), mock(), mock(), mock(), mapper,
                                Clock.systemUTC()),
                        new DevelopmentTools(tasks, turns, reviews, provider(naming), mock(), provider(mock(HeldAnswers.class))),
                        new RelatedWorkTools(provider(related), tasks, turns, mapper, mock(), nothingClosed(), mock()),
                        new TaskBrowser(tasks, turns, mock(TaskTurnWords.class), Clock.systemUTC()),
                        jira,
                        new MailTools(provider(publications), turns, google, mock(GoogleMailbox.class), mock()),
                        new StepTools(provider(publications), turns, mock(TaskTurnWords.class), jira, mock(JiraConnections.class), google, mock(), mock(), mock(), nothingClosed(),
                                mock(), mock(), mapper),
                        new ReplacementTools(provider(replacements), turns),
                        new PullRequestTools(provider(publications), turns)))
                .build();
    }
}
