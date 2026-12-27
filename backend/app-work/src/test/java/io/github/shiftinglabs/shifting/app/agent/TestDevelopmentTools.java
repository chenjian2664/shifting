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

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.google.common.collect.ImmutableList;
import com.google.common.collect.ImmutableMap;
import io.github.shiftinglabs.codej.Tool;
import io.github.shiftinglabs.shifting.agent.core.AgentTask;
import io.github.shiftinglabs.shifting.agent.core.AgentTaskDefaults;
import io.github.shiftinglabs.shifting.agent.core.AgentTurn;
import io.github.shiftinglabs.shifting.agent.core.AgentTurnSettings;
import io.github.shiftinglabs.shifting.agent.core.AutomationLevel;
import io.github.shiftinglabs.shifting.agent.core.DevelopmentAutomation;
import io.github.shiftinglabs.shifting.agent.core.DevelopmentResultTool;
import io.github.shiftinglabs.shifting.agent.core.DevelopmentTurnOrigin;
import io.github.shiftinglabs.shifting.agent.core.RepositoryIdentity;
import io.github.shiftinglabs.shifting.agent.core.TaskId;
import io.github.shiftinglabs.shifting.agent.core.TurnId;
import io.github.shiftinglabs.shifting.agent.core.store.AgentTaskStore;
import io.github.shiftinglabs.shifting.agent.core.store.AgentTurnStore;
import io.github.shiftinglabs.shifting.agent.spi.AgentLaneId;
import io.github.shiftinglabs.shifting.agent.spi.AgentPermissionPolicy;
import io.github.shiftinglabs.shifting.agent.spi.DevelopmentResultReport;
import io.github.shiftinglabs.shifting.agent.spi.SessionTools;
import io.github.shiftinglabs.shifting.app.discussion.HeldAnswers;
import io.github.shiftinglabs.shifting.core.discussion.ReviewFixReply;
import io.github.shiftinglabs.shifting.core.discussion.ReviewFixReply.Chore;
import io.github.shiftinglabs.shifting.core.review.AgentReviewStore;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.MockMakers;

import java.nio.file.Path;
import java.time.Duration;
import java.time.Instant;
import java.util.Optional;

import static io.github.shiftinglabs.shifting.agent.core.AgentTaskFixtures.attended;
import static io.github.shiftinglabs.shifting.agent.core.AgentTaskFixtures.created;
import static io.github.shiftinglabs.shifting.agent.core.AgentTaskFixtures.tools;
import static io.github.shiftinglabs.shifting.app.items.PrivateItemsFixtures.provider;
import static io.github.shiftinglabs.shifting.app.review.ReviewTestData.pullRequestReview;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.mockito.Mockito.withSettings;

class TestDevelopmentTools
{
    private static final DevelopmentAutomation AUTOMATION = new DevelopmentAutomation(true, AutomationLevel.CI_FIX, Optional.empty());
    private static final DevelopmentAutomation REVIEW_FIX = new DevelopmentAutomation(true, AutomationLevel.REVIEW_FIX, Optional.empty());
    private static final String HOLDS_ITS_ANSWERS = "this turn cannot push, post, reply on, or resolve anything";
    private static final String POSTS_ITS_ANSWERS = "Shifting posts each reply after your\nfix is pushed";

    private final ObjectMapper json = new ObjectMapper();
    private final AgentTaskStore tasks = mock(AgentTaskStore.class);
    private final AgentTurnStore turns = mock(AgentTurnStore.class);
    private final AgentReviewStore reviews = mock(AgentReviewStore.class);
    private final InteractiveTaskNaming naming = mock(InteractiveTaskNaming.class);
    private final DevelopmentFollowupCoordinator development = mock(DevelopmentFollowupCoordinator.class);
    private final HeldAnswers held = mock(HeldAnswers.class);
    private final DevelopmentTools feature = new DevelopmentTools(tasks, turns, reviews, provider(naming), provider(development), provider(held));

    @BeforeEach
    void setUp()
    {
        when(naming.renamable(any())).thenReturn(true);
    }

    @Test
    void theAcceptedTurnDecidesEvenWhenTaskDefaultsHaveChanged()
    {
        AgentTask task = task(true, Optional.of(DevelopmentAutomation.LOCAL_ONLY));
        accept(task, Optional.of(AUTOMATION));

        SessionTools offered = offered(task);
        assertThat(offered.tools()).extracting(Tool::name).containsExactly("report_development_result", "rename_task", "create_draft_pull_request");
        // The receipt counts only from the root's own call, so a subagent may call these too.
        assertThat(offered.tools()).allMatch(Tool::subagents);
        assertThat(offered.instructions()).contains("readyForDelivery=false", "root agent", "automation settings control delivery", "explicit user restriction", "call rename_task")
                .doesNotContain("stopAfter", HOLDS_ITS_ANSWERS, POSTS_ITS_ANSWERS);

        when(naming.renamable(task)).thenReturn(false);
        accept(task, Optional.of(AUTOMATION));
        assertThat(offered(task).tools()).extracting(Tool::name).containsExactly("report_development_result", "create_draft_pull_request");
        assertThat(offered(task).instructions()).doesNotContain("call rename_task").contains("Never rename the task branch through Git commands");
    }

    @Test
    void theInstructionsLeaveDeliveryAndPrivacyToShifting()
    {
        AgentTask task = task(true, Optional.of(AUTOMATION));
        accept(task, Optional.of(AUTOMATION));

        assertThat(offered(task).instructions()).contains(
                "use your tool for asking the user a\nquestion with options",
                "readyForDelivery=false before asking for an unresolved decision",
                "not authorized local commits of finished work",
                "can review uncommitted changes; a review request does not require a commit",
                "Keep readyForDelivery=false while publication",
                "Missing or invalid reports never authorize delivery",
                "During Shifting's generated draft-publication step",
                "use the tool without duplicating its writes",
                "command-based publication is available only when the session's command scope permits it",
                "Source-backed tasks must use Shifting's publication actions",
                "replace_task_pull_request action when available",
                "follow its publicPublication flag: check privacy only when",
                "skip the publication privacy inspection when false",
                "do not search GitHub, GitLab, gh, browsers or APIs",
                "report readyForDelivery=false",
                "Follow the turn's editing", "never rewrite shared commits",
                "without a separate content reviewer");
        assertThat(offered(task).instructions()).doesNotContain("never run git push", "never ask\nfor credentials");
    }

    @Test
    void laterTurnsCanNameATaskThatKeepsAnInitialName()
    {
        AgentTask task = task(true, Optional.of(AUTOMATION));
        for (int turn = 0; turn < 2; turn++) {
            accept(task, Optional.of(AUTOMATION));
            assertThat(tools(feature, attended(task.id().toString()))).containsKey("rename_task");
        }

        when(naming.renamable(task)).thenReturn(false);
        accept(task, Optional.of(AUTOMATION));
        assertThat(tools(feature, attended(task.id().toString()))).doesNotContainKey("rename_task");
    }

    @Test
    void localOnlyAndOrdinaryTurnsDoNotRequireAReport()
    {
        AgentTask task = task(true, Optional.of(AUTOMATION));
        accept(task, Optional.of(DevelopmentAutomation.LOCAL_ONLY));
        assertThat(feature.offer(attended(task.id().toString()))).isEmpty();

        accept(task, Optional.empty());
        assertThat(feature.offer(attended(task.id().toString()))).isEmpty();
    }

    @Test
    void theAgentHearsOfFinishedWorkThatWaitsForTheUser()
    {
        AgentTask task = task(true, Optional.of(AUTOMATION));
        String key = AgentTurn.HELD_PREFIX + "prepare:1";
        ReviewFixReply asked = ReviewFixReply.requested(task.id().toString(), "owner/repo", 12, 10, 11, key, Instant.EPOCH);
        when(held.waiting(task.id())).thenReturn(ImmutableList.of(asked));
        accept(task, Optional.of(AUTOMATION));
        // An agent was asked, but there is nothing to send yet.
        assertThat(offered(task).instructions()).doesNotContain("that Shifting holds");

        // Its round just ended, and is not saved yet.
        AgentTurn round = mock(AgentTurn.class, withSettings().mockMaker(MockMakers.INLINE));
        when(round.developmentResult()).thenReturn(Optional.of(new DevelopmentResultReport(true, Optional.empty())));
        when(turns.findByIdempotencyKey(task.id(), key)).thenReturn(Optional.of(round));
        assertThat(offered(task).instructions()).contains("has not sent it yet: comment 11 answered.", "call push_task_branch");

        ReviewFixReply conflict = ReviewFixReply.requested(task.id().toString(), "owner/repo", 12, Chore.CONFLICT, Instant.EPOCH.plusSeconds(1), key, Instant.EPOCH);
        when(held.waiting(task.id())).thenReturn(ImmutableList.of(asked.answeredAt("c".repeat(40), "done", true), conflict.answeredAt("c".repeat(40), "Solved.", true)));
        assertThat(offered(task).instructions()).contains("has not sent it yet: comment 11 answered with “done”; a solved merge conflict.");

        // The round that prepares it is told how to hold it instead.
        accept(task, Optional.of(DevelopmentAutomation.COMMIT_ONLY), key);
        assertThat(offered(task).instructions()).contains(HOLDS_ITS_ANSWERS).doesNotContain("has not sent it yet");
    }

    @Test
    void theTurnDecidesWhetherItAnswersReviewersAndWhoSendsThat()
            throws Exception
    {
        AgentTask task = task(true, Optional.of(AUTOMATION));
        accept(task, Optional.of(AUTOMATION));
        assertThat(reportFields(task)).containsExactlyInAnyOrder("readyForDelivery", "message", "question");

        accept(task, Optional.of(REVIEW_FIX));
        assertThat(reportFields(task)).contains("reviewReplies").doesNotContain("tests");
        assertThat(offered(task).instructions()).contains(POSTS_ITS_ANSWERS).doesNotContain(HOLDS_ITS_ANSWERS);

        // The rules of a reply reach the agent that broke them.
        Tool posting = tools(feature, attended(task.id().toString())).get("report_development_result");
        assertThatThrownBy(() -> posting.call("{\"readyForDelivery\":true,\"reviewReplies\":[{\"commentId\":7,\"body\":\"" + "word ".repeat(26) + "\",\"fixed\":true}]}"))
                .hasMessage("Invalid report_development_result arguments: reviewReplies for comment 7: The reply has 26 words and the limit is 25. "
                        + "Keep the answer and at most one reason, as the user would type it");

        accept(task, Optional.of(DevelopmentAutomation.COMMIT_ONLY), AgentTurn.HELD_PREFIX + "prepare:1");
        assertThat(reportFields(task)).contains("reviewReplies", "tests");
        assertThat(offered(task).instructions()).contains(HOLDS_ITS_ANSWERS).doesNotContain(POSTS_ITS_ANSWERS);
        assertThat(tools(feature, attended(task.id().toString())).get("report_development_result")
                .call("{\"readyForDelivery\":true,\"tests\":{\"result\":\"PASSED\"},\"reviewReplies\":[{\"commentId\":7,\"body\":\"done\",\"fixed\":true}]}"))
                .contains("\"result\":\"PASSED\"", "\"commentId\":7");
    }

    @Test
    void aTurnThatShiftingStartedNeitherNamesTheTaskNorAnswersReviewers()
            throws Exception
    {
        AgentTask task = task(true, Optional.of(REVIEW_FIX));
        AgentTurn asked = accept(task, Optional.of(REVIEW_FIX));
        AgentTurn generated = turn(task, Optional.of(REVIEW_FIX), "generated")
                .withDevelopmentOrigin(new DevelopmentTurnOrigin(DevelopmentTurnOrigin.Kind.CREATE_DRAFT_PR, asked.id()));
        when(turns.findActive(task.id())).thenReturn(Optional.of(generated));

        assertThat(offered(task).tools()).extracting(Tool::name).containsExactly("report_development_result", "create_draft_pull_request");
        assertThat(reportFields(task)).doesNotContain("reviewReplies");
        assertThat(offered(task).instructions()).doesNotContain("call rename_task", HOLDS_ITS_ANSWERS, POSTS_ITS_ANSWERS);
    }

    @Test
    void workflowAndReviewOwnedTasksCannotAcquireTheDevelopmentTools()
    {
        AgentTask workflow = task(false, Optional.of(AUTOMATION));
        accept(workflow, Optional.of(AUTOMATION));
        assertThat(feature.offer(attended(workflow.id().toString()))).isEmpty();

        AgentTask review = task(true, Optional.of(AUTOMATION));
        accept(review, Optional.of(AUTOMATION));
        when(reviews.findReviewByTask(review.id().toString())).thenReturn(Optional.of(pullRequestReview("review", "workspace", "shifting/sample", 1,
                review.id().toString(), review.createdAt())));
        assertThat(feature.offer(attended(review.id().toString()))).isEmpty();
    }

    @Test
    void missingIdleAndFailedTasksHaveNothingToReport()
    {
        assertThat(feature.offer(attended(TaskId.random().toString()))).isEmpty();

        AgentTask task = task(true, Optional.of(AUTOMATION));
        assertThat(feature.offer(attended(task.id().toString()))).isEmpty();

        accept(task, Optional.of(AUTOMATION));
        Instant failedAt = task.createdAt().plusSeconds(1);
        when(tasks.find(task.id())).thenReturn(Optional.of(task.fail("Failed", failedAt, failedAt.plus(Duration.ofDays(7)))));
        assertThat(feature.offer(attended(task.id().toString()))).isEmpty();
    }

    @Test
    void theReportReturnsAReceiptForItsTurnAndRefusesExpiredOrInvalidClaims()
            throws Exception
    {
        AgentTask task = task(true, Optional.of(AUTOMATION));
        AgentTurn turn = accept(task, Optional.of(AUTOMATION));
        Tool report = tools(feature, attended(task.id().toString())).get("report_development_result");

        String receipt = report.call("{\"readyForDelivery\":true,\"message\":\"done\"}");
        assertThat(DevelopmentResultTool.readReceipt(receipt, turn.id().toString())).hasValueSatisfying(value -> {
            assertThat(value.readyForDelivery()).isTrue();
            assertThat(value.message()).contains("done");
        });
        assertRefused(report, ImmutableMap.<String, String>builder()
                .put("not json", "arguments must be an object")
                .put("{}", "readyForDelivery must be a boolean")
                .put("{\"readyForDelivery\":\"true\"}", "readyForDelivery must be a boolean")
                .put("{\"readyForDelivery\":true,\"threadId\":\"root\"}", "unknown argument: threadId")
                .put("{\"readyForDelivery\":true,\"stopAfter\":\"draft\"}", "unknown argument: stopAfter")
                .put("{\"readyForDelivery\":true,\"message\":null}", "message must be a string")
                .put("{\"readyForDelivery\":true,\"message\":\"" + "a".repeat(4001) + "\"}", "message exceeds 4000 characters")
                .put("{\"readyForDelivery\":false,\"question\":\"Keep the old name?\"}", "question must be an object")
                .put("{\"readyForDelivery\":true,\"question\":{\"text\":\"Keep the old name?\"}}", "a ready report has no open question")
                .put("{\"readyForDelivery\":true,\"reviewReplies\":[{\"commentId\":7,\"body\":\"done\",\"fixed\":true}]}",
                        "reviewReplies are only accepted while Auto-Review fix is on")
                .buildOrThrow());
        accept(task, Optional.of(AUTOMATION));
        assertThatThrownBy(() -> report.call("{\"readyForDelivery\":true}")).hasMessage("Development reporting is unavailable for this turn");
    }

    @Test
    void namingUsesTheToolOfTheTurnItStartedIn()
            throws Exception
    {
        AgentTask task = task(true, Optional.of(AUTOMATION));
        AgentTurn turn = accept(task, Optional.of(AUTOMATION));
        Optional<String> suffix = Optional.of("convert-storage-time-millis-to-micro");
        when(naming.rename(task.id(), turn.id(), "Convert storage time millis", suffix)).thenReturn("Renamed the task and its branch");
        when(naming.rename(task.id(), turn.id(), "Keep the user's branch", Optional.empty())).thenReturn("Renamed the task");
        when(naming.rename(task.id(), turn.id(), "Fix it.", Optional.empty())).thenThrow(new IllegalArgumentException("title must be plain text"));
        Tool rename = tools(feature, attended(task.id().toString())).get("rename_task");

        assertThat(rename.call("{\"title\":\"Convert storage time millis\",\"branch\":\"convert-storage-time-millis-to-micro\"}")).isEqualTo("Renamed the task and its branch");
        assertThat(rename.call("{\"title\":\"Keep the user's branch\"}")).isEqualTo("Renamed the task");
        assertThatThrownBy(() -> rename.call("{\"title\":\"Fix it.\"}")).isInstanceOf(IllegalStateException.class).hasMessage("Task naming was refused: title must be plain text");
        String branchForm = "branch must be lowercase words joined by hyphens, without a prefix, such as retry-failed-uploads";
        assertRefused(rename, ImmutableMap.<String, String>builder()
                .put("{}", "missing argument: title")
                .put("{\"branch\":\"fix-bug\"}", "missing argument: title")
                .put("{\"title\":\" \"}", "title must be text of at most 36 characters")
                .put("{\"title\":\"%s\"}".formatted("x".repeat(37)), "title must be text of at most 36 characters")
                .put("{\"title\":\"Fix\",\"branch\":\"user/shifting/fix-bug\"}", branchForm)
                .put("{\"title\":\"Fix\",\"branch\":\"../main\"}", branchForm)
                .put("{\"title\":\"Fix\",\"branch\":\" \"}", "branch must be text of at most 64 characters")
                .put("{\"title\":\"Fix\",\"taskId\":\"other\"}", "unknown argument: taskId")
                .put("{\"title\":\"Fix\",\"branch\":\"fix-bug\",\"taskId\":\"other\"}", "unknown argument: taskId")
                .buildOrThrow());
        assertThat(offered(task).instructions()).contains("provider process is verified stopped", "candidate is not the active branch", "actual diff", "instead of git branch -m")
                .doesNotContain("Use the returned full branch name");

        // The user named the task meanwhile.
        when(naming.renamable(task)).thenReturn(false);
        assertThatThrownBy(() -> rename.call("{\"title\":\"Fix another bug\"}")).hasMessage("Task naming is unavailable for this turn");
        when(naming.renamable(task)).thenReturn(true);
        accept(task, Optional.of(AUTOMATION));
        assertThatThrownBy(() -> rename.call("{\"title\":\"Fix another bug\",\"branch\":\"fix-another-bug\"}")).hasMessage("Task naming is unavailable for this turn");
        verify(naming, never()).rename(any(), any(), eq("Fix another bug"), any());
    }

    @Test
    void theDraftPullRequestIsPublishedByShiftingAndARefusalIsReadable()
            throws Exception
    {
        AgentTask task = task(true, Optional.of(AUTOMATION));
        accept(task, Optional.of(AUTOMATION));
        when(development.publishDraftPullRequest(task.id().toString(), "Add a thing", "Why it changed"))
                .thenReturn("Pushed abc; created draft pull request https://github.com/owner/repo/pull/7");
        when(development.publishDraftPullRequest(task.id().toString(), "No body", "")).thenReturn("Created without a body");
        when(development.publishDraftPullRequest(task.id().toString(), "Closed window", "Why it changed"))
                .thenThrow(new IllegalStateException("Shifting is not requesting a draft pull request for this task right now"));
        Tool publish = tools(feature, attended(task.id().toString())).get(DevelopmentTools.PUBLISH_TOOL_NAME);

        assertThat(publish.call("{\"title\":\"Add a thing\",\"body\":\"Why it changed\"}")).contains("created draft pull request");
        assertThat(publish.call("{\"title\":\"No body\",\"body\":\"\"}")).isEqualTo("Created without a body");
        // A refusal reaches the agent as readable text.
        assertThatThrownBy(() -> publish.call("{\"title\":\"Closed window\",\"body\":\"Why it changed\"}"))
                .hasMessage("Publication was refused: Shifting is not requesting a draft pull request for this task right now");
        verify(development, times(3)).publishDraftPullRequest(anyString(), anyString(), anyString());
        assertRefused(publish, ImmutableMap.<String, String>builder()
                .put("{}", "missing argument: title")
                .put("{\"title\":\"Only a title\"}", "missing argument: body")
                .put("{\"body\":\"Only a body\"}", "missing argument: title")
                .put("{\"title\":\"  \",\"body\":\"blank title\"}", "title must be text of at most 256 characters")
                .put("{\"title\":42,\"body\":\"wrong type\"}", "title must be text of at most 256 characters")
                .put("{\"title\":\"" + "a".repeat(257) + "\",\"body\":\"too long\"}", "title must be text of at most 256 characters")
                .put("{\"title\":\"Add a thing\",\"body\":42}", "body must be a string")
                .put("{\"title\":\"Too long\",\"body\":\"" + "a".repeat(60_001) + "\"}", "body must be text of at most 60000 characters")
                .put("{\"title\":\"Add a thing\",\"body\":\"x\",\"draft\":false}", "unknown argument: draft")
                .buildOrThrow());
        verify(development, times(3)).publishDraftPullRequest(anyString(), anyString(), anyString());
    }

    /** The agent reads only this one line, so it has to say what to do differently. */
    private static void assertRefused(Tool tool, ImmutableMap<String, String> reasons)
    {
        reasons.forEach((input, reason) -> assertThatThrownBy(() -> tool.call(input)).as(input).isInstanceOf(IllegalArgumentException.class)
                .hasMessage("Invalid " + tool.name() + " arguments: " + reason));
    }

    private SessionTools offered(AgentTask task)
    {
        return feature.offer(attended(task.id().toString())).orElseThrow();
    }

    private ImmutableList<String> reportFields(AgentTask task)
            throws Exception
    {
        JsonNode schema = json.readTree(tools(feature, attended(task.id().toString())).get("report_development_result").inputSchema());
        return ImmutableList.copyOf(schema.path("properties").fieldNames());
    }

    private AgentTask task(boolean interactive, Optional<DevelopmentAutomation> automation)
    {
        AgentTask task = created(
                TaskId.random(), Optional.of("workspace"), interactive, "Development", new AgentLaneId("codex"),
                new RepositoryIdentity("shifting", "sample"), Path.of("/tmp/development-worktree"),
                new AgentTaskDefaults(Optional.empty(), Optional.empty(), AgentPermissionPolicy.AUTO, Optional.empty(), automation), Instant.now());
        when(tasks.find(task.id())).thenReturn(Optional.of(task));
        return task;
    }

    private AgentTurn accept(AgentTask task, Optional<DevelopmentAutomation> automation)
    {
        return accept(task, automation, "request");
    }

    private AgentTurn accept(AgentTask task, Optional<DevelopmentAutomation> automation, String key)
    {
        AgentTurn turn = turn(task, automation, key);
        when(turns.findActive(task.id())).thenReturn(Optional.of(turn));
        return turn;
    }

    private static AgentTurn turn(AgentTask task, Optional<DevelopmentAutomation> automation, String key)
    {
        return AgentTurn.accepted(TurnId.random(), task.id(), key, new AgentTurnSettings(Optional.empty(), Optional.empty(), AgentPermissionPolicy.AUTO, Duration.ofHours(1),
                ImmutableList.of(), Optional.empty(), automation), task.createdAt());
    }
}
