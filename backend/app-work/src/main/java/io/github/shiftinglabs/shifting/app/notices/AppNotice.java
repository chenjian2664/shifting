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
package io.github.shiftinglabs.shifting.app.notices;

import com.google.common.collect.ImmutableList;
import io.github.shiftinglabs.shifting.app.service.rules.AgentRuleView;
import io.github.shiftinglabs.shifting.app.service.rules.RuleAsk;
import io.github.shiftinglabs.shifting.app.utils.ContextText;
import io.github.shiftinglabs.shifting.core.domain.AssistantReport;
import io.github.shiftinglabs.shifting.core.domain.RuleRun;
import lombok.AccessLevel;
import lombok.Builder;

import java.time.Instant;
import java.util.List;
import java.util.Optional;

/**
 * A short projection of task facts. The source owns resolution; notices own no durable lifecycle.
 *
 * @param workspaceId the workspace it belongs to, or the {@link #outside} of a pull request in none
 * @param branch the reviewed pull request's head, or the development task's own branch
 * @param workItemId the Epic work a {@link Kind#NEXT_WORK} notice suggests starting next
 * @param expiresAt when the agent stops waiting for a pending approval or question card
 * @param ruleAsk what a question about a rule asks, which its card words
 * @param starters the rules that one question offers to turn on together, to someone who began without them
 */
@Builder(builderClassName = "Draft", builderMethodName = "", toBuilder = true, access = AccessLevel.PRIVATE)
public record AppNotice(
        String id,
        Kind kind,
        String taskId,
        String workspaceId,
        Optional<String> turnId,
        Optional<String> reviewId,
        String title,
        Optional<String> pullRequest,
        Optional<String> pullRequestTitle,
        Optional<String> branch,
        Optional<Changes> changes,
        String message,
        String repository,
        String laneId,
        Optional<String> workItemId,
        Instant occurredAt,
        Optional<Instant> expiresAt,
        Optional<RuleRun> ruleRun,
        AssistantReport.Delivery delivery,
        String deliveryReason,
        Optional<AssistantReport> report,
        Optional<Check> check,
        Optional<RuleAsk> ruleAsk,
        List<AgentRuleView> starters)
{
    private static final String OUTSIDE = "account-0-";

    public AppNotice(String id, Kind kind, String taskId, String workspaceId, Optional<String> turnId, Optional<String> reviewId, String title,
            Optional<String> pullRequest, Optional<String> pullRequestTitle, Optional<String> branch, Optional<Changes> changes, String message,
            String repository, String laneId, Optional<String> workItemId, Instant occurredAt, Optional<Instant> expiresAt, Optional<RuleRun> ruleRun)
    {
        this(id, kind, taskId, workspaceId, turnId, reviewId, title, pullRequest, pullRequestTitle, branch, changes, message, repository, laneId, workItemId,
                occurredAt, expiresAt, ruleRun, AssistantReport.deliveryFor(state(kind)), AssistantReport.reasonFor(state(kind)), Optional.empty(), Optional.empty(),
                Optional.empty(), ImmutableList.of());
    }

    public AppNotice(String id, Kind kind, String taskId, String workspaceId, Optional<String> turnId, Optional<String> reviewId, String title,
            Optional<String> pullRequest, Optional<String> pullRequestTitle, Optional<String> branch, Optional<Changes> changes, String message,
            String repository, String laneId, Optional<String> workItemId, Instant occurredAt, Optional<Instant> expiresAt)
    {
        this(id, kind, taskId, workspaceId, turnId, reviewId, title, pullRequest, pullRequestTitle, branch, changes, message, repository, laneId, workItemId,
                occurredAt, expiresAt, Optional.empty());
    }

    /** The workspace its pull request opens through; empty for one outside every workspace, which {@link #outside} names instead. */
    public Optional<String> workspace()
    {
        return Optional.of(workspaceId).filter(id -> !id.startsWith(OUTSIDE));
    }

    /** What a card about a pull request outside every workspace names as its workspace: the scope the queue and its history know it by. */
    static String outside(long prId)
    {
        return OUTSIDE + prId;
    }

    public String summaryLine()
    {
        return "“" + ContextText.lineExcerpt(title, 80) + "”: " + message;
    }

    public AppNotice withRuleRun(RuleRun run)
    {
        return toBuilder().ruleRun(Optional.of(run)).build();
    }

    public AppNotice withMessage(String summary)
    {
        return toBuilder().message(summary).build();
    }

    public AppNotice withReport(AssistantReport value)
    {
        return toBuilder().delivery(value.delivery()).deliveryReason(value.deliveryReason()).report(Optional.of(value)).build();
    }

    public AppNotice delivered(AssistantReport.Delivery value, String reason)
    {
        return toBuilder().delivery(value).deliveryReason(reason).report(report.map(item -> item.delivered(value, reason))).build();
    }

    public AppNotice standingOn(Check value)
    {
        return toBuilder().check(Optional.of(value)).build();
    }

    AppNotice asking(RuleAsk value)
    {
        return toBuilder().ruleAsk(Optional.of(value)).build();
    }

    AppNotice offering(List<AgentRuleView> value)
    {
        return toBuilder().starters(ImmutableList.copyOf(value)).build();
    }

    /** Whether it asks which rules go on, which no work waits for. */
    boolean asksAboutRules()
    {
        return ruleAsk.isPresent() || !starters.isEmpty();
    }

    public static AssistantReport.State state(Kind kind)
    {
        return switch (kind) {
            case TURN_FINISHED -> AssistantReport.State.RESULT_READY;
            case QUESTION -> AssistantReport.State.ANSWER_REQUIRED;
            case APPROVAL -> AssistantReport.State.APPROVAL_REQUIRED;
            case NEXT_WORK -> AssistantReport.State.PROPOSAL;
            case FAILURE, RECOVERY, STUCK, QUEUE_PAUSED, CI_ATTENTION -> AssistantReport.State.ATTENTION;
        };
    }

    public enum Kind
    {
        TURN_FINISHED,
        QUESTION,
        APPROVAL,
        FAILURE,
        RECOVERY,
        /** A running turn that looks stuck, as the watchdog tells it. */
        STUCK,
        QUEUE_PAUSED,
        CI_ATTENTION,
        NEXT_WORK
    }

    /**
     * What a waiting question was asked on.
     *
     * @param read the read the card stands on; an answer names it, so one given to a question that moved since is not sent unseen
     * @param running whether the question is being checked again, since its pull request moved
     */
    public record Check(String read, boolean running) {}

    /** Counts for the latest review run; {@code update} marks a run that covers only changes since the prior review. */
    public record Changes(boolean update, int commits, int files, long additions, long deletions) {}
}
