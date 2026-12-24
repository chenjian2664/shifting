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

import com.google.common.collect.ImmutableList;
import io.github.shiftinglabs.codej.Tool;
import io.github.shiftinglabs.shifting.agent.core.AgentTask;
import io.github.shiftinglabs.shifting.agent.core.AgentTaskDefaults;
import io.github.shiftinglabs.shifting.agent.core.AgentTaskFixtures;
import io.github.shiftinglabs.shifting.agent.core.AgentTurn;
import io.github.shiftinglabs.shifting.agent.core.AgentTurnSettings;
import io.github.shiftinglabs.shifting.agent.core.DevelopmentTurnOrigin;
import io.github.shiftinglabs.shifting.agent.core.RepositoryIdentity;
import io.github.shiftinglabs.shifting.agent.core.TaskId;
import io.github.shiftinglabs.shifting.agent.core.TaskWorktree;
import io.github.shiftinglabs.shifting.agent.core.TitleSource;
import io.github.shiftinglabs.shifting.agent.core.TurnId;
import io.github.shiftinglabs.shifting.agent.core.store.AgentTurnStore;
import io.github.shiftinglabs.shifting.agent.spi.AgentApprovalHandler;
import io.github.shiftinglabs.shifting.agent.spi.AgentLaneId;
import io.github.shiftinglabs.shifting.agent.spi.AgentPermissionPolicy;
import io.github.shiftinglabs.shifting.agent.spi.PreparedWrite;
import io.github.shiftinglabs.shifting.agent.spi.ProviderApprovalDecision;
import io.github.shiftinglabs.shifting.agent.spi.ProviderApprovalRequest;
import io.github.shiftinglabs.shifting.agent.spi.SessionTools;
import io.github.shiftinglabs.shifting.app.agent.TaskPublicationService.DescriptionEdit;
import io.github.shiftinglabs.shifting.app.agent.TaskPublicationService.IssueRequest;
import io.github.shiftinglabs.shifting.app.agent.TaskPublicationService.PullRequestRequest;
import io.github.shiftinglabs.shifting.app.agent.TaskPublicationService.ThreadAnswer;
import org.assertj.core.api.AbstractThrowableAssert;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;

import java.nio.file.Path;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.CompletableFuture;
import java.util.stream.Stream;

import static io.github.shiftinglabs.shifting.agent.core.AgentTaskFixtures.attended;
import static io.github.shiftinglabs.shifting.agent.core.AgentTaskFixtures.created;
import static io.github.shiftinglabs.shifting.agent.core.AgentTaskFixtures.tools;
import static io.github.shiftinglabs.shifting.agent.spi.DevelopmentResultReport.CLOSE_TOOL_NAME;
import static io.github.shiftinglabs.shifting.agent.spi.DevelopmentResultReport.PUSH_TOOL_NAME;
import static io.github.shiftinglabs.shifting.app.items.PrivateItemsFixtures.provider;
import static java.time.Instant.EPOCH;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.RETURNS_DEFAULTS;
import static org.mockito.Mockito.clearInvocations;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.verifyNoMoreInteractions;
import static org.mockito.Mockito.when;

class TestPullRequestTools
{
    private static final AgentTurnSettings SETTINGS = new AgentTurnSettings(Optional.of("model"), Optional.empty(), AgentPermissionPolicy.AUTO,
            Duration.ofMinutes(10), ImmutableList.of(), Optional.empty(), Optional.empty());
    /** Words that ask for the action, which the service below takes as the user's own. */
    private static final String ASKED = "\"words\":\"please do it\"";

    private final TaskId id = TaskId.random();
    private final AgentTask task = created(id, true, "Fix ordering", TitleSource.USER, AgentLaneId.CODEX_CLI,
            new TaskWorktree(id, "workspace", new RepositoryIdentity("owner", "repo"), Path.of("/tmp", id.toString()), "shifting/task/" + id, "a".repeat(40)),
            AgentTaskDefaults.forPermission(AgentPermissionPolicy.AUTO), EPOCH);
    private final AgentTurn turn = AgentTurn.accepted(TurnId.random(), id, "first", SETTINGS, EPOCH);
    private final TaskPublicationService publications = mock(TaskPublicationService.class, call -> call.getMethod().getReturnType() == PreparedWrite.class
            ? prepared(call.getMethod().getName(), Stream.of(call.getArguments()).skip(2).map(String::valueOf).toList()) : RETURNS_DEFAULTS.answer(call));
    private final AgentTurnStore turns = mock(AgentTurnStore.class);
    private final PullRequestTools feature = new PullRequestTools(provider(publications), turns);
    private final List<ProviderApprovalRequest> cards = new ArrayList<>();
    private final List<String> writes = new ArrayList<>();

    @BeforeEach
    void setUp()
    {
        when(publications.offered(id)).thenReturn(Optional.of(task));
        when(turns.findActive(id)).thenReturn(Optional.of(turn));
    }

    @Test
    void offersEveryToolToTheRootAgentOnly()
    {
        SessionTools offered = feature.offer(attended(id, answering(ProviderApprovalDecision.deny()))).orElseThrow();

        assertThat(offered.tools()).extracting(Tool::name).containsExactly("push_task_branch", "close_task_pull_request", "reply_task_pull_request_threads", "create_issue",
                "create_task_pull_request", "update_task_pull_request_description", "update_task_pull_request_title", "set_task_pull_request_labels",
                "mark_task_pull_request_ready", "mark_task_pull_request_draft", "request_task_pull_request_reviewers", "comment_task_pull_request");
        // Each write stays with the root agent; a child reports to the root instead.
        assertThat(offered.tools()).noneMatch(Tool::subagents);
        assertThat(offered.instructions()).startsWith("To push this task's committed work, use push_task_branch")
                .contains("in-app Allow once / Deny", "never ask the user to run a command by hand", "Use update_task_pull_request_description to edit");
        verify(publications).offered(id);
        verifyNoMoreInteractions(publications);
    }

    @Test
    void offersNothingOutsideTheUsersRunningTurn()
    {
        when(turns.findActive(id)).thenReturn(Optional.empty());
        assertThat(offered()).isEmpty();
        when(turns.findActive(id)).thenReturn(Optional.of(turn.requestCancellation(EPOCH)));
        assertThat(offered()).isEmpty();
        when(turns.findActive(id)).thenReturn(Optional.of(turn.withDevelopmentOrigin(new DevelopmentTurnOrigin(DevelopmentTurnOrigin.Kind.CREATE_DRAFT_PR, TurnId.random()))));
        assertThat(offered()).isEmpty();
        when(turns.findActive(id)).thenReturn(Optional.of(turn));
        assertThat(offered()).isPresent();
        when(publications.offered(id)).thenReturn(Optional.empty());
        assertThat(offered()).isEmpty();
    }

    @Test
    void theUsersOwnWordsActWithoutACard()
            throws Exception
    {
        Map<String, Tool> tools = tools(ProviderApprovalDecision.deny());

        assertThat(tools.get(PUSH_TOOL_NAME).call("{" + ASKED + "}")).isEqualTo("did push []");
        assertThat(tools.get(CLOSE_TOOL_NAME).call("{" + ASKED + "}")).isEqualTo("did close []");
        assertThat(tools.get(PullRequestTools.THREADS_TOOL_NAME)
                .call("{\"threads\":[{\"commentId\":11,\"body\":\"Fixed in abc\",\"resolve\":true},{\"commentId\":12,\"resolve\":true}]," + ASKED + "}"))
                .isEqualTo("did answerThreads [" + ImmutableList.of(new ThreadAnswer(11, Optional.of("Fixed in abc"), true), new ThreadAnswer(12, Optional.empty(), true)) + "]");
        assertThat(tools.get(PullRequestTools.PULL_REQUEST_TOOL_NAME).call("{\"title\":\"Fix value\",\"body\":\"\"," + ASKED + "}"))
                .isEqualTo("did createPullRequest [" + new PullRequestRequest("Fix value", "") + "]");
        assertThat(tools.get(PullRequestTools.READY_TOOL_NAME).call("{" + ASKED + "}")).isEqualTo("did setDraft [false]");
        assertThat(tools.get(PullRequestTools.DRAFT_TOOL_NAME).call("{" + ASKED + "}")).isEqualTo("did setDraft [true]");
        assertThat(tools.get(PullRequestTools.REVIEWERS_TOOL_NAME).call("{\"reviewers\":[\" alice \",\"org/team\"]," + ASKED + "}"))
                .isEqualTo("did requestReviewers [[alice, org/team]]");
        assertThat(tools.get(PullRequestTools.COMMENT_TOOL_NAME).call("{\"body\":\"Rebased\"," + ASKED + "}")).isEqualTo("did comment [Rebased]");
        assertThat(cards).isEmpty();
        assertThat(writes).hasSize(8);
    }

    @Test
    void anIssueTakesItsOwnTextInEitherRepositoryOrASavedWorkItem()
            throws Exception
    {
        Tool issue = tools(ProviderApprovalDecision.deny()).get(PullRequestTools.ISSUE_TOOL_NAME);

        assertThat(issue.call("{\"title\":\"Lost null\",\"body\":\"Steps\"," + ASKED + "}"))
                .isEqualTo("did createIssue [" + new IssueRequest(Optional.empty(), Optional.empty(), Optional.of("Lost null"), Optional.of("Steps")) + "]");
        assertThat(issue.call("{\"title\":\"Lost null\",\"body\":\"Steps\",\"repository\":\"group/sub/project\"," + ASKED + "}"))
                .isEqualTo("did createIssue [" + new IssueRequest(Optional.empty(), Optional.of("group/sub/project"), Optional.of("Lost null"), Optional.of("Steps")) + "]");
        assertThat(issue.call("{\"workItemId\":\"item\"," + ASKED + "}"))
                .isEqualTo("did createIssue [" + new IssueRequest(Optional.of("item"), Optional.empty(), Optional.empty(), Optional.empty()) + "]");
    }

    @Test
    void theDescriptionTitleAndLabelsPassNoWordsOn()
            throws Exception
    {
        Map<String, Tool> tools = tools(ProviderApprovalDecision.allow());

        assertThat(tools.get(PullRequestTools.DESCRIPTION_TOOL_NAME).call("{\"expectedBody\":\"Before\",\"body\":\"\"}"))
                .isEqualTo("did updateDescription [" + new DescriptionEdit("Before", "") + "]");
        assertThat(tools.get(PullRequestTools.TITLE_TOOL_NAME).call("{\"title\":\"Remove redundant executeExclusively\",\"words\":\"change the title\"}"))
                .isEqualTo("did retitle [Remove redundant executeExclusively]");
        assertThat(tools.get(PullRequestTools.LABELS_TOOL_NAME).call("{\"labels\":[\" bug \",\"backport\"]}")).isEqualTo("did setLabels [[bug, backport]]");
        assertThat(tools.get(PullRequestTools.LABELS_TOOL_NAME).call("{\"labels\":[]}")).isEqualTo("did setLabels [[]]");
    }

    @ParameterizedTest
    @CsvSource(delimiter = '|', quoteCharacter = '~', textBlock = """
            push_task_branch|{}|Push task branch|Nothing was pushed.
            close_task_pull_request|{}|Close task pull request|Nothing was closed.
            reply_task_pull_request_threads|{"threads":[{"commentId":11,"body":"Fixed"}]}|Reply on task pull request|Nothing was posted.
            create_issue|{"workItemId":"item"}|Create issue|No issue was created.
            create_task_pull_request|{"title":"Fix value","body":"Why"}|Create task pull request|No pull request was created.
            update_task_pull_request_description|{"expectedBody":"Before","body":"After"}|Update task PR description|The description was not changed.
            update_task_pull_request_title|{"title":"New"}|Rename task PR|The title was not changed.
            set_task_pull_request_labels|{"labels":["bug"]}|Set task PR labels|The labels were not changed.
            mark_task_pull_request_ready|{}|Mark task PR ready for review|It is still a draft.
            mark_task_pull_request_draft|{}|Turn task PR into a draft|It was not changed.
            request_task_pull_request_reviewers|{"reviewers":["alice"]}|Request reviews on task PR|No review was requested.
            comment_task_pull_request|{"body":"Rebased"}|Comment on task PR|Nothing was posted.
            """)
    void whatTheUserDidNotAskForWaitsForItsCard(String name, String arguments, String card, String unchanged)
            throws Exception
    {
        assertThat(tools(ProviderApprovalDecision.deny()).get(name).call(arguments)).isEqualTo("Not approved. " + unchanged + " Do not retry without a new user request.");
        assertThat(tools(ProviderApprovalDecision.expired()).get(name).call(arguments)).isEqualTo("Approval expired. " + unchanged + " Do not retry without a new user request.");
        assertThat(writes).isEmpty();
        assertThat(cards).hasSize(2).allSatisfy(asked -> {
            assertThat(asked.title()).isEqualTo(card);
            assertThat(asked.requestedPermissions()).containsExactly(name);
            assertThat(asked.detail()).startsWith("preview of ");
        });
        assertThat(tools(ProviderApprovalDecision.allow()).get(name).call(arguments)).startsWith("did ");
        assertThat(writes).hasSize(1);
    }

    @Test
    void onlyPushAndCloseKeepToTheTurnTheyWereOfferedTo()
            throws Exception
    {
        Map<String, Tool> tools = tools(ProviderApprovalDecision.allow());
        AgentTurn next = AgentTurn.accepted(TurnId.random(), id, "second", SETTINGS, EPOCH);
        when(turns.findActive(id)).thenReturn(Optional.of(next));

        // The service refuses a turn that is over, so a late call cannot push or close for the next one.
        tools.get(PUSH_TOOL_NAME).call("{}");
        verify(publications).push(id, turn.id(), Optional.empty());
        tools.get(CLOSE_TOOL_NAME).call("{}");
        verify(publications).close(id, turn.id(), Optional.empty());
        tools.get(PullRequestTools.COMMENT_TOOL_NAME).call("{\"body\":\"Rebased\"}");
        verify(publications).comment(id, next.id(), "Rebased", Optional.empty());
        tools.get(PullRequestTools.ISSUE_TOOL_NAME).call("{\"workItemId\":\"item\"}");
        verify(publications).createIssue(eq(id), eq(next.id()), any(), eq(Optional.empty()));

        when(turns.findActive(id)).thenReturn(Optional.empty());
        assertThat(tools.get(PUSH_TOOL_NAME).call("{}")).isEqualTo("did push []");
        assertStopped(tools, PullRequestTools.THREADS_TOOL_NAME, "{}", "Review threads stopped: Review threads are no longer available");
        assertStopped(tools, PullRequestTools.ISSUE_TOOL_NAME, "{\"workItemId\":\"item\"}", "Creating the issue stopped: Creating issues is no longer available");
        assertStopped(tools, PullRequestTools.PULL_REQUEST_TOOL_NAME, "{\"title\":\"Fix value\",\"body\":\"\"}",
                "Creating the pull request stopped: Creating pull requests is no longer available");
        assertStopped(tools, PullRequestTools.DESCRIPTION_TOOL_NAME, "{\"expectedBody\":\"Before\",\"body\":\"After\"}",
                "PR description update stopped: PR description editing is no longer available");
        assertStopped(tools, PullRequestTools.TITLE_TOOL_NAME, "{\"title\":\"New\"}", "Rename task PR stopped: Pull request edits are no longer available");
    }

    @Test
    void aFailedWriteNamesWhereItStopped()
    {
        Map<String, Tool> tools = tools(ProviderApprovalDecision.allow());
        when(publications.push(any(), any(), any())).thenThrow(new IllegalStateException());
        when(publications.close(any(), any(), any())).thenReturn(new PreparedWrite("x".repeat(16 * 1024 + 1), () -> "closed", Optional.empty()));
        when(publications.threads(any(), any())).thenThrow(new IllegalStateException("The task's pull request is not open"));
        when(publications.createIssue(any(), any(), any(), any())).thenThrow(new IllegalStateException("Issue outcome unknown: Timed out"));
        when(publications.comment(any(), any(), any(), any())).thenReturn(new PreparedWrite("x".repeat(64 * 1024 + 1), () -> "posted", Optional.empty()));

        assertStopped(tools, PUSH_TOOL_NAME, "{}", "Push stopped: IllegalStateException");
        assertStopped(tools, CLOSE_TOOL_NAME, "{}", "Close stopped: The preview is too long to approve");
        assertStopped(tools, PullRequestTools.THREADS_TOOL_NAME, "{}", "Review threads stopped: The task's pull request is not open");
        assertStopped(tools, PullRequestTools.ISSUE_TOOL_NAME, "{\"workItemId\":\"item\"}", "Creating the issue stopped: Issue outcome unknown: Timed out");
        assertStopped(tools, PullRequestTools.COMMENT_TOOL_NAME, "{\"body\":\"Rebased\"}", "Comment on task PR stopped: The preview is too long to approve");
        assertThat(cards).isEmpty();
    }

    @Test
    void listingThreadsNeedsNoApproval()
            throws Exception
    {
        when(publications.threads(id, turn.id())).thenReturn("PR #7 has 1 open review thread.");
        assertThat(tools(ProviderApprovalDecision.deny()).get(PullRequestTools.THREADS_TOOL_NAME).call("{}")).isEqualTo("PR #7 has 1 open review thread.");
        assertThat(cards).isEmpty();
    }

    @ParameterizedTest
    @ValueSource(strings = {"[]", "{\"words\":\" \"}", "{\"words\":false}", "{\"words\":\"push it\",\"force\":true}", "{\"branch\":\"main\"}"})
    void pushAndCloseTakeOnlyTheUsersWords(String arguments)
    {
        for (String name : ImmutableList.of(PUSH_TOOL_NAME, CLOSE_TOOL_NAME)) {
            assertRefused(name, arguments).hasMessage(name + " takes only the user's words, at most 2000 characters");
        }
    }

    @ParameterizedTest
    @ValueSource(strings = {"[]", "{\"threads\":[]}", "{\"threads\":{}}", "{\"threads\":[{\"commentId\":11}]}", "{\"threads\":[{\"commentId\":0,\"resolve\":true}]}",
            "{\"threads\":[{\"commentId\":\"11\",\"resolve\":true}]}", "{\"threads\":[{\"commentId\":11,\"body\":\" \"}]}",
            "{\"threads\":[{\"commentId\":11,\"resolve\":\"yes\"}]}", "{\"threads\":[{\"commentId\":11,\"resolve\":true,\"force\":true}]}",
            "{\"threads\":[{\"commentId\":11,\"resolve\":true}],\"words\":\" \"}", "{\"pr\":7}"})
    void refusesInvalidThreads(String arguments)
    {
        assertRefused(PullRequestTools.THREADS_TOOL_NAME, arguments);
    }

    @ParameterizedTest
    @ValueSource(strings = {"{}", "[]", "{\"title\":\"Lost null\"}", "{\"body\":\"Steps\"}", "{\"title\":\" \",\"body\":\"Steps\"}", "{\"title\":\"Lost null\",\"body\":7}",
            "{\"title\":\"Lost null\",\"body\":\"Steps\",\"repository\":\"../project\"}", "{\"title\":\"Lost null\",\"body\":\"Steps\",\"labels\":[\"bug\"]}",
            "{\"workItemId\":\"item\",\"repository\":\"owner/repo\"}", "{\"workItemId\":\"item\",\"title\":\"Lost null\",\"body\":\"Steps\"}",
            "{\"workItemId\":\"item\",\"words\":\" \"}"})
    void refusesAnInvalidIssue(String arguments)
    {
        assertRefused(PullRequestTools.ISSUE_TOOL_NAME, arguments);
    }

    @ParameterizedTest
    @ValueSource(strings = {"{}", "[]", "{\"title\":\"Fix value\"}", "{\"body\":\"Why\"}", "{\"title\":\" \",\"body\":\"Why\"}", "{\"title\":\"Fix value\",\"body\":7}",
            "{\"title\":\"Fix value\",\"body\":\"Why\",\"draft\":false}", "{\"title\":\"Fix value\",\"body\":\"Why\",\"words\":\" \"}"})
    void refusesAnInvalidPullRequest(String arguments)
    {
        assertRefused(PullRequestTools.PULL_REQUEST_TOOL_NAME, arguments);
    }

    @ParameterizedTest
    @ValueSource(strings = {"{}", "[]", "{\"expectedBody\":\"Before\"}", "{\"expectedBody\":false,\"body\":\"After\"}",
            "{\"expectedBody\":\"Before\",\"body\":\"After\",\"words\":false}", "{\"expectedBody\":\"Before\",\"body\":\"After\",\"words\":\" \"}",
            "{\"expectedBody\":\"Before\",\"body\":\"After\",\"number\":8}"})
    void refusesAnInvalidDescription(String arguments)
    {
        assertRefused(PullRequestTools.DESCRIPTION_TOOL_NAME, arguments);
    }

    @Test
    void refusesOverlongDescriptionsAndWords()
            throws Exception
    {
        String most = "x".repeat(60_000);
        assertRefused(PullRequestTools.DESCRIPTION_TOOL_NAME, "{\"expectedBody\":\"Before\",\"body\":\"" + most + "x\"}");
        assertRefused(PullRequestTools.DESCRIPTION_TOOL_NAME, "{\"expectedBody\":\"" + most + "x\",\"body\":\"After\"}");
        assertRefused(PullRequestTools.DESCRIPTION_TOOL_NAME, "{\"expectedBody\":\"Before\",\"body\":\"After\",\"words\":\"" + "x".repeat(2001) + "\"}");
        assertThat(tools(ProviderApprovalDecision.allow()).get(PullRequestTools.DESCRIPTION_TOOL_NAME).call("{\"expectedBody\":\"Before\",\"body\":\"" + most + "\"}"))
                .startsWith("did updateDescription");
    }

    @ParameterizedTest
    @CsvSource(delimiter = '|', quoteCharacter = '~', textBlock = """
            update_task_pull_request_title|{}
            update_task_pull_request_title|{"title":" "}
            update_task_pull_request_title|{"title":7}
            update_task_pull_request_title|{"title":"New","number":8}
            request_task_pull_request_reviewers|{"reviewers":[]}
            request_task_pull_request_reviewers|{"reviewers":[""]}
            request_task_pull_request_reviewers|{"reviewers":"alice"}
            comment_task_pull_request|{"body":""}
            mark_task_pull_request_ready|{"draft":true}
            set_task_pull_request_labels|{"labels":"bug"}
            set_task_pull_request_labels|{"labels":[" "]}
            set_task_pull_request_labels|{"labels":["bug"],"title":"New"}
            """)
    void refusesAnInvalidChange(String name, String arguments)
    {
        assertRefused(name, arguments);
    }

    private AbstractThrowableAssert<?, ? extends Throwable> assertRefused(String name, String arguments)
    {
        Tool tool = tools(ProviderApprovalDecision.allow()).get(name);
        clearInvocations(publications);
        AbstractThrowableAssert<?, ? extends Throwable> refused = assertThatThrownBy(() -> tool.call(arguments)).as(arguments).isInstanceOf(IllegalArgumentException.class);
        verifyNoInteractions(publications);
        return refused;
    }

    private static void assertStopped(Map<String, Tool> tools, String name, String arguments, String message)
    {
        assertThatThrownBy(() -> tools.get(name).call(arguments)).isInstanceOf(IllegalStateException.class).hasMessage(message);
    }

    private Optional<SessionTools> offered()
    {
        return feature.offer(attended(id, answering(ProviderApprovalDecision.deny())));
    }

    private Map<String, Tool> tools(ProviderApprovalDecision decision)
    {
        return AgentTaskFixtures.tools(feature, attended(id, answering(decision)));
    }

    private AgentApprovalHandler answering(ProviderApprovalDecision decision)
    {
        return (request, _) -> {
            cards.add(request);
            return CompletableFuture.completedFuture(decision);
        };
    }

    /** What the service would prepare: named after the call, and free of a card when the agent quotes the user asking for it. */
    private PreparedWrite prepared(String method, List<String> arguments)
    {
        boolean asked = arguments.contains("Optional[please do it]");
        String result = method + " " + arguments.stream().filter(argument -> !argument.startsWith("Optional")).toList();
        return new PreparedWrite("preview of " + result, () -> {
            writes.add(result);
            return "did " + result;
        }, asked ? Optional.of("the user asked") : Optional.empty());
    }
}
