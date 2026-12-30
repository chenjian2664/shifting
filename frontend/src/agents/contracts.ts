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

import type { JiraTaskSource } from '../jira/contracts';
import { count, flag, list, object, oneOf as enumText, optionalCount, optionalText, text } from '../pulls/wireParse';
import type {
  AgentApprovalDto,
  AgentCapabilitiesDto,
  AgentIssueSourceDto,
  AgentMetricsDto,
  AgentModelSettingDto,
  AgentMutationClaimDto,
  AgentProviderReadiness,
  AgentProviderStatus,
  AgentProviderUnavailableDto,
  AgentQueuedInputDraftDto,
  AgentQueuedInputDto,
  AgentRuleAskDto,
  AgentRuleDefinitionDto,
  AgentRuleDto,
  AgentRuleRunDto,
  AgentSkillDto,
  AgentSkillInput,
  AgentTaskActivityDto,
  AgentTaskChangesDto,
  AgentTaskDefaultsDto,
  AgentTaskDto,
  AgentTaskPullRequestDto,
  AgentTaskStartupDto,
  AgentTaskStartupPhase,
  AgentTaskSummaryDto,
  AgentTurnDto,
  AgentTurnSettingsDto,
  AnswerChangeDto,
  AutoMergeSummaryDto,
  AutomationLevel,
  DevelopmentAutomationDto,
  DevelopmentResultDto,
  HeldReviewReplyDto,
  ModelApiKeyDto,
  ModelOptionDto,
  ModelProviderDto,
  ModelSettingsDto,
  PullRequestTaskLink,
  ReviewAnswerDto,
  ReviewAnswersDto,
  ReviewFixApprovalDto,
  ReviewFixSummaryDto,
  ReviewRoundSummaryDto,
  RuleAuthorization,
  RuleSourceDto,
  RuleTallyDto,
  SentAnswersDto,
  TokenUsageDto,
  TurnStartDto,
  UsageAccountDto,
  WorkRefDto,
} from '../types';

const AGENT_PROVIDER_UNAVAILABLE_MARKER = 'AGENT_PROVIDER_UNAVAILABLE:';

/** Main's message for a request whose answer did not arrive in time; the backend may still finish it. */
export const UNCONFIRMED_REQUEST = 'Shifting did not answer in time. The request may still finish, so check before trying again.';
export const CHECKING_ACCEPTANCE = 'The response did not arrive. Checking whether the message was accepted…';
/** The backend's refusal of a message already sent another way, such as Queue after a Send whose answer was lost. */
const ALREADY_SENT = 'This message was already sent';

function failureMessage(failure: unknown): string {
  return failure instanceof Error ? failure.message : typeof failure === 'string' ? failure : '';
}

/** Nobody knows whether the request took effect, so its input must keep its key rather than be offered again as new. */
export function unconfirmedRequest(failure: unknown): boolean {
  return failureMessage(failure).includes(UNCONFIRMED_REQUEST);
}

/** The message is already in the conversation under this key, so its draft is done. */
export function alreadySent(failure: unknown): boolean {
  return failureMessage(failure).endsWith(ALREADY_SENT);
}

/**
 * Narrows the backend's task, turn, approval and completion responses.
 *
 * Events already cross the bridge field by field; these did not, so a worktree path or a provider
 * detail added to one of them later would reach the renderer on its own. Reading only the fields
 * the contract names means a new one has to be added here on purpose before anything can see it.
 */

/** The automation scale in order; each level includes every level before it. */
export const AUTOMATION_LEVELS = ['COMMIT', 'DRAFT_PR', 'CI_FIX', 'REVIEW_FIX', 'MERGE'] as const satisfies readonly AutomationLevel[];

export function parseAgentProviderUnavailable(
  value: unknown,
  path = 'providerUnavailable',
): AgentProviderUnavailableDto {
  const source = object(value, path);
  const status = count(source.status, `${path}.status`);
  if (status !== 503) throw new Error(`${path}.status is not 503`);
  const code = text(source.code, `${path}.code`);
  if (code !== 'AGENT_PROVIDER_UNAVAILABLE') {
    throw new Error(`${path}.code is not AGENT_PROVIDER_UNAVAILABLE`);
  }
  return {
    timestamp: text(source.timestamp, `${path}.timestamp`),
    status,
    code,
    laneId: text(source.laneId, `${path}.laneId`),
    readiness: enumText(source.readiness, PROVIDER_READINESS, `${path}.readiness`),
    diagnostic: text(source.diagnostic, `${path}.diagnostic`),
    signInCommand: optionalText(source.signInCommand, `${path}.signInCommand`),
    path: text(source.path, `${path}.path`),
  };
}

/** Reads either a direct bridge rejection or Electron's serialized Error message. */
export function agentProviderUnavailableFrom(failure: unknown): AgentProviderUnavailableDto | null {
  if (typeof failure === 'object' && failure !== null && 'code' in failure) {
    try {
      return parseAgentProviderUnavailable(failure);
    }
    catch {
      return null;
    }
  }
  const message = failureMessage(failure);
  const marker = message.indexOf(AGENT_PROVIDER_UNAVAILABLE_MARKER);
  if (marker < 0) return null;
  try {
    return parseAgentProviderUnavailable(JSON.parse(message.slice(marker + AGENT_PROVIDER_UNAVAILABLE_MARKER.length)));
  }
  catch {
    return null;
  }
}

function textList(value: unknown, path: string): string[] {
  return list(value, path).map((entry, index) => text(entry, `${path}[${index}]`));
}

function metrics(value: unknown, path: string): AgentMetricsDto {
  const source = object(value, path);
  return {
    inputTokens: count(source.inputTokens, `${path}.inputTokens`),
    cachedInputTokens: count(source.cachedInputTokens, `${path}.cachedInputTokens`),
    outputTokens: count(source.outputTokens, `${path}.outputTokens`),
    cost: optionalCount(source.cost, `${path}.cost`),
    elapsed: text(source.elapsed, `${path}.elapsed`),
  };
}

export function parseDevelopmentAutomation(value: unknown, path = 'developmentAutomation') {
  const source = object(value, path);
  return {
    level: enumText(source.level, AUTOMATION_LEVELS, `${path}.level`),
    ciLaneId: optionalText(source.ciLaneId, `${path}.ciLaneId`),
  };
}

function automationField(source: Record<string, unknown>, path: string): { developmentAutomation?: DevelopmentAutomationDto | null } {
  if (source.developmentAutomation === undefined) return {};
  return { developmentAutomation: source.developmentAutomation === null ? null : parseDevelopmentAutomation(source.developmentAutomation, `${path}.developmentAutomation`) };
}

function defaults(value: unknown, path: string): AgentTaskDefaultsDto {
  const source = object(value, path);
  return {
    ...(source.mcpServerIds == null ? {} : { mcpServerIds: textList(source.mcpServerIds, `${path}.mcpServerIds`) }),
    model: optionalText(source.model, `${path}.model`),
    effort: optionalText(source.effort, `${path}.effort`),
    serviceTier: optionalText(source.serviceTier, `${path}.serviceTier`),
    permissionPolicy: text(source.permissionPolicy, `${path}.permissionPolicy`),
    ...automationField(source, path),
  };
}

function claim(value: unknown, path: string): AgentMutationClaimDto {
  const source = object(value, path);
  return {
    kind: text(source.kind, `${path}.kind`),
    ownerId: text(source.ownerId, `${path}.ownerId`),
    acquiredAt: text(source.acquiredAt, `${path}.acquiredAt`),
  };
}

function summary(value: unknown, path: string): AgentTaskSummaryDto {
  const source = object(value, path);
  return {
    finalResponse: optionalText(source.finalResponse, `${path}.finalResponse`),
    resultBranch: optionalText(source.resultBranch, `${path}.resultBranch`),
    resultHead: optionalText(source.resultHead, `${path}.resultHead`),
    metrics: metrics(source.metrics, `${path}.metrics`),
    notes: optionalText(source.notes, `${path}.notes`),
    // Absent on summaries stored before subagents were indexed, which read as none.
    children: list(source.children ?? [], `${path}.children`).map((child, index) => {
      const item = object(child, `${path}.children[${index}]`);
      return {
        threadId: text(item.threadId, `${path}.children[${index}].threadId`),
        parentThreadId: optionalText(item.parentThreadId, `${path}.children[${index}].parentThreadId`),
        label: text(item.label, `${path}.children[${index}].label`),
        purpose: optionalText(item.purpose, `${path}.children[${index}].purpose`),
        outcome: text(item.outcome, `${path}.children[${index}].outcome`),
        result: optionalText(item.result, `${path}.children[${index}].result`),
        startedAt: optionalText(item.startedAt, `${path}.children[${index}].startedAt`),
        endedAt: optionalText(item.endedAt, `${path}.children[${index}].endedAt`),
      };
    }),
  };
}

export function parsePullRequestTaskLink(value: unknown): PullRequestTaskLink {
  const source = object(value, 'pullRequestTask');
  return { workspaceId: text(source.workspaceId, 'pullRequestTask.workspaceId'), taskId: text(source.taskId, 'pullRequestTask.taskId'), ended: source.ended === true };
}

function issueSource(value: unknown, path: string): AgentIssueSourceDto {
  const source = object(value, path);
  return {
    initialTurnId: optionalText(source.initialTurnId, `${path}.initialTurnId`),
    instructions: source.instructions === undefined ? '' : text(source.instructions, `${path}.instructions`),
    host: text(source.host, `${path}.host`),
    issueId: count(source.issueId, `${path}.issueId`),
    repo: text(source.repo, `${path}.repo`),
    number: count(source.number, `${path}.number`),
    url: text(source.url, `${path}.url`),
    title: text(source.title, `${path}.title`),
    body: text(source.body, `${path}.body`),
    updatedAt: text(source.updatedAt, `${path}.updatedAt`),
  };
}

function jiraSource(value: unknown, path: string): JiraTaskSource {
  const source = object(value, path);
  return {
    connectionId: text(source.connectionId, `${path}.connectionId`), cloudId: text(source.cloudId, `${path}.cloudId`),
    issueId: text(source.issueId, `${path}.issueId`), key: text(source.key, `${path}.key`),
    url: text(source.url, `${path}.url`), title: text(source.title, `${path}.title`), body: text(source.body, `${path}.body`),
    updatedAt: text(source.updatedAt, `${path}.updatedAt`), initialTurnId: optionalText(source.initialTurnId, `${path}.initialTurnId`),
    instructions: text(source.instructions, `${path}.instructions`),
  };
}

export function parseAgentTask(value: unknown, path = 'task'): AgentTaskDto {
  const source = object(value, path);
  return {
    id: text(source.id, `${path}.id`),
    workspaceId: text(source.workspaceId, `${path}.workspaceId`),
    jiraSource: source.jiraSource == null ? null : jiraSource(source.jiraSource, `${path}.jiraSource`),
    issueSource: source.issueSource == null ? null : issueSource(source.issueSource, `${path}.issueSource`),
    generatedBranch: optionalText(source.generatedBranch, `${path}.generatedBranch`),
    ...(source.interactive === undefined ? {} : { interactive: flag(source.interactive, `${path}.interactive`) }),
    developmentContinuationUnfinished: flag(source.developmentContinuationUnfinished, `${path}.developmentContinuationUnfinished`),
    developmentCi: source.developmentCi === null || source.developmentCi === undefined ? null : parseAgentDevelopmentCi(source.developmentCi, `${path}.developmentCi`),
    pullRequest: source.pullRequest === null || source.pullRequest === undefined ? null : taskPullRequest(source.pullRequest, `${path}.pullRequest`),
    reviewFix: source.reviewFix === null || source.reviewFix === undefined ? null : reviewFixSummary(source.reviewFix, `${path}.reviewFix`),
    autoMerge: source.autoMerge === null || source.autoMerge === undefined ? null : autoMergeSummary(source.autoMerge, `${path}.autoMerge`),
    reviewRound: source.reviewRound == null ? null : reviewRoundSummary(source.reviewRound, `${path}.reviewRound`),
    title: text(source.title, `${path}.title`),
    titleSource: text(source.titleSource, `${path}.titleSource`),
    laneId: text(source.laneId, `${path}.laneId`),
    defaults: defaults(source.defaults, `${path}.defaults`),
    state: text(source.state, `${path}.state`),
    mutationClaim: source.mutationClaim === null || source.mutationClaim === undefined
      ? null
      : claim(source.mutationClaim, `${path}.mutationClaim`),
    version: ruleRevision(source.version, `${path}.version`),
    createdAt: text(source.createdAt, `${path}.createdAt`),
    updatedAt: text(source.updatedAt, `${path}.updatedAt`),
    terminalAt: optionalText(source.terminalAt, `${path}.terminalAt`),
    terminalReason: optionalText(source.terminalReason, `${path}.terminalReason`),
    metrics: metrics(source.metrics, `${path}.metrics`),
    summary: source.summary === null || source.summary === undefined
      ? null
      : summary(source.summary, `${path}.summary`),
    deleteAfter: optionalText(source.deleteAfter, `${path}.deleteAfter`),
    checkoutRemovedAt: optionalText(source.checkoutRemovedAt, `${path}.checkoutRemovedAt`),
    archivedAt: optionalText(source.archivedAt, `${path}.archivedAt`),
  };
}

function taskPullRequest(value: unknown, path: string): AgentTaskPullRequestDto {
  const source = object(value, path);
  return {
    ...(source.repo === undefined ? {} : { repo: text(source.repo, `${path}.repo`) }),
    number: count(source.number, `${path}.number`),
    title: text(source.title, `${path}.title`),
    state: text(source.state, `${path}.state`),
    draft: flag(source.draft, `${path}.draft`),
  };
}

function reviewFixSummary(value: unknown, path: string): ReviewFixSummaryDto {
  const source = object(value, path);
  return {
    approvals: count(source.approvals, `${path}.approvals`),
    waiting: count(source.waiting, `${path}.waiting`),
    fixed: count(source.fixed, `${path}.fixed`),
    declined: count(source.declined, `${path}.declined`),
    needsYou: count(source.needsYou, `${path}.needsYou`),
  };
}

function autoMergeSummary(value: unknown, path: string): AutoMergeSummaryDto {
  const source = object(value, path);
  return {
    state: enumText(source.state, ['WAITING', 'READY', 'MERGING', 'MERGED', 'QUEUED', 'FAILED', 'UNKNOWN', 'CANCELLED'] as const, `${path}.state`),
    mergeAt: optionalText(source.mergeAt, `${path}.mergeAt`),
    message: optionalText(source.message, `${path}.message`),
  };
}

function reviewRoundSummary(value: unknown, path: string): ReviewRoundSummaryDto {
  const source = object(value, path);
  return {
    stage: enumText(source.stage, ['NOT_STARTED', 'REVIEWING', 'REVIEWED', 'FIXING', 'DONE'] as const, `${path}.stage`),
    comments: count(source.comments, `${path}.comments`),
  };
}

export function parseAgentTaskChanges(value: unknown): Record<string, AgentTaskChangesDto> {
  const source = object(value, 'taskChanges');
  return Object.fromEntries(Object.entries(source).map(([taskId, entry]) => {
    const changes = object(entry, `taskChanges.${taskId}`);
    return [taskId, {
      uncommitted: flag(changes.uncommitted, `taskChanges.${taskId}.uncommitted`),
      commits: count(changes.commits, `taskChanges.${taskId}.commits`),
    }];
  }));
}

export function parseAgentTaskActivity(value: unknown): Record<string, AgentTaskActivityDto> {
  const source = object(value, 'taskActivity');
  return Object.fromEntries(Object.entries(source).map(([taskId, entry]) => {
    const path = `taskActivity.${taskId}`;
    const activity = object(entry, path);
    const message = activity.lastMessage == null ? null : object(activity.lastMessage, `${path}.lastMessage`);
    const approval = activity.pendingApproval == null ? null : object(activity.pendingApproval, `${path}.pendingApproval`);
    const turn = activity.latestTurn == null ? null : object(activity.latestTurn, `${path}.latestTurn`);
    return [taskId, {
      lastMessage: message === null ? null : {
        author: enumText(message.author, ['USER', 'AGENT'] as const, `${path}.lastMessage.author`),
        text: text(message.text, `${path}.lastMessage.text`),
        at: text(message.at, `${path}.lastMessage.at`),
        turnId: optionalText(message.turnId, `${path}.lastMessage.turnId`),
      },
      pendingApproval: approval === null ? null : {
        approvalId: text(approval.approvalId, `${path}.pendingApproval.approvalId`),
        occurredAt: text(approval.occurredAt, `${path}.pendingApproval.occurredAt`),
        title: text(approval.title, `${path}.pendingApproval.title`),
        detail: text(approval.detail, `${path}.pendingApproval.detail`),
        approvalKind: text(approval.approvalKind, `${path}.pendingApproval.approvalKind`),
        scope: textList(approval.scope, `${path}.pendingApproval.scope`),
      },
      latestTurn: turn === null ? null : {
        id: text(turn.id, `${path}.latestTurn.id`),
        state: text(turn.state, `${path}.latestTurn.state`),
        endedAt: optionalText(turn.endedAt, `${path}.latestTurn.endedAt`),
      },
    }];
  }));
}

export function parseAgentTasks(value: unknown): AgentTaskDto[] {
  return list(value, 'tasks').map((entry, index) => parseAgentTask(entry, `tasks[${index}]`));
}

export function parseAgentDevelopmentCi(value: unknown, path = 'developmentCi') {
  const source = object(value, path);
  return {
    runId: text(source.runId, `${path}.runId`),
    agentTaskId: optionalText(source.agentTaskId, `${path}.agentTaskId`),
    currentTurnId: optionalText(source.currentTurnId, `${path}.currentTurnId`),
    status: enumText(source.status, ['ACTIVE', 'PAUSED', 'FINISHED'] as const, `${path}.status`),
    activity: text(source.activity, `${path}.activity`),
    attemptsUsed: count(source.attemptsUsed, `${path}.attemptsUsed`),
    maxAttempts: count(source.maxAttempts, `${path}.maxAttempts`),
    rerunsUsed: count(source.rerunsUsed, `${path}.rerunsUsed`),
    summary: optionalText(source.summary, `${path}.summary`),
    finishReason: optionalText(source.finishReason, `${path}.finishReason`),
    terminalAt: optionalText(source.terminalAt, `${path}.terminalAt`),
    headRef: text(source.headRef, `${path}.headRef`),
    expectedRemoteHead: text(source.expectedRemoteHead, `${path}.expectedRemoteHead`),
    pullRequestNumber: count(source.pullRequestNumber, `${path}.pullRequestNumber`),
    pullRequestUrl: text(source.pullRequestUrl, `${path}.pullRequestUrl`),
    canMessage: flag(source.canMessage, `${path}.canMessage`),
  };
}

export function parseCiAutofixRun(value: unknown) {
  const source = object(value, 'ciRun');
  const authorization = object(source.authorization, 'ciRun.authorization');
  return {
    id: text(source.id, 'ciRun.id'), workspaceId: text(source.workspaceId, 'ciRun.workspaceId'),
    repository: text(source.repository, 'ciRun.repository'), pullRequestNumber: count(source.pullRequestNumber, 'ciRun.pullRequestNumber'),
    headRef: text(source.headRef, 'ciRun.headRef'),
    status: enumText(source.status, ['ACTIVE', 'PAUSED', 'FINISHED'] as const, 'ciRun.status'),
    activity: text(source.activity, 'ciRun.activity'), version: count(source.version, 'ciRun.version'),
    authorization: { maxAttempts: count(authorization.maxAttempts, 'ciRun.authorization.maxAttempts') },
    attemptsUsed: count(source.attemptsUsed, 'ciRun.attemptsUsed'), rerunsUsed: count(source.rerunsUsed, 'ciRun.rerunsUsed'),
    agentTaskId: optionalText(source.agentTaskId, 'ciRun.agentTaskId'), currentTurnId: optionalText(source.currentTurnId, 'ciRun.currentTurnId'),
    parentTaskId: optionalText(source.parentTaskId, 'ciRun.parentTaskId'), canMessage: flag(source.canMessage, 'ciRun.canMessage'),
    summary: optionalText(source.summary, 'ciRun.summary'), pauseReason: optionalText(source.pauseReason, 'ciRun.pauseReason'), finishReason: optionalText(source.finishReason, 'ciRun.finishReason'),
    createdAt: text(source.createdAt, 'ciRun.createdAt'), updatedAt: text(source.updatedAt, 'ciRun.updatedAt'),
    expectedRemoteHead: text(source.expectedRemoteHead, 'ciRun.expectedRemoteHead'),
    attempts: list(source.attempts ?? [], 'ciRun.attempts').map((value, index) => {
      const path = `ciRun.attempts[${index}]`;
      const attempt = object(value, path);
      return {
        number: count(attempt.number, `${path}.number`),
        observedCiResult: text(attempt.observedCiResult, `${path}.observedCiResult`),
        failures: list(attempt.failures ?? [], `${path}.failures`).map((failure, item) => text(object(failure, `${path}.failures[${item}]`).summary, `${path}.failures[${item}].summary`)),
        pushedSha: optionalText(attempt.pushedSha, `${path}.pushedSha`),
        updatedAt: text(attempt.updatedAt, `${path}.updatedAt`),
      };
    }),
  };
}

function parseAgentTurnSettings(value: unknown, path: string): AgentTurnSettingsDto {
  const source = object(value, path);
  return {
    ...defaults(value, path),
    laneId: optionalText(source.laneId, `${path}.laneId`),
    maximumRuntimeMillis: count(source.maximumRuntimeMillis, `${path}.maximumRuntimeMillis`),
    // Attachment contents and their paths stay in the backend; only their ids may cross.
    attachments: list(source.attachments ?? [], `${path}.attachments`).map((entry, index) => {
      const item = object(entry, `${path}.attachments[${index}]`);
      return {
        id: text(item.id, `${path}.attachments[${index}].id`),
        name: text(item.name, `${path}.attachments[${index}].name`),
        mediaType: text(item.mediaType, `${path}.attachments[${index}].mediaType`),
      };
    }),
  };
}

export function parseDevelopmentResult(value: unknown, path = 'developmentResult'): DevelopmentResultDto {
  const source = object(value, path);
  return {
    readyForDelivery: flag(source.readyForDelivery, `${path}.readyForDelivery`),
    message: optionalText(source.message, `${path}.message`),
    ...(source.asks === undefined ? {} : { asks: flag(source.asks, `${path}.asks`) }),
  };
}

export function parseAgentTurn(value: unknown, path = 'turn'): AgentTurnDto {
  const source = object(value, path);
  const origin = source.developmentOrigin === null || source.developmentOrigin === undefined ? null : object(source.developmentOrigin, `${path}.developmentOrigin`);
  return {
    workflowRequest: source.workflowRequest == null ? null
      : enumText(source.workflowRequest, ['CHERRY_PICK', 'REBASE', 'CONTEXT_BUILD', 'ASSISTANT_CONTINUATION'] as const, `${path}.workflowRequest`),
    plan: source.plan === null || source.plan === undefined ? null : list(source.plan, `${path}.plan`).map((value, index) => {
      const itemPath = `${path}.plan[${index}]`;
      const item = object(value, itemPath);
      return { text: text(item.text, `${itemPath}.text`), state: enumText(item.state, ['PENDING', 'IN_PROGRESS', 'COMPLETED'] as const, `${itemPath}.state`) };
    }),
    id: text(source.id, `${path}.id`),
    taskId: text(source.taskId, `${path}.taskId`),
    developmentOrigin: origin === null ? null : {
      kind: enumText(origin.kind, ['AUTO_COMMIT', 'PRIVACY_REPAIR', 'CREATE_DRAFT_PR', 'REFINE_SUMMARY'] as const, `${path}.developmentOrigin.kind`),
      parentUserTurnId: text(origin.parentUserTurnId, `${path}.developmentOrigin.parentUserTurnId`),
    },
    ...(source.developmentResult === undefined ? {} : { developmentResult: source.developmentResult === null ? null : parseDevelopmentResult(source.developmentResult, `${path}.developmentResult`) }),
    state: text(source.state, `${path}.state`),
    version: ruleRevision(source.version, `${path}.version`),
    createdAt: text(source.createdAt, `${path}.createdAt`),
    startedAt: optionalText(source.startedAt, `${path}.startedAt`),
    endedAt: optionalText(source.endedAt, `${path}.endedAt`),
    cancellationRequestedAt: optionalText(source.cancellationRequestedAt, `${path}.cancellationRequestedAt`),
    delivered: source.delivered === true,
    knownUnsent: source.knownUnsent === true,
    settings: source.settings === null || source.settings === undefined
      ? null
      : parseAgentTurnSettings(source.settings, `${path}.settings`),
    failureKind: source.failureKind === null || source.failureKind === undefined
      ? null
      : enumText(source.failureKind, ['AUTHENTICATION_REQUIRED'] as const, `${path}.failureKind`),
    terminalReason: optionalText(source.terminalReason, `${path}.terminalReason`),
    metrics: metrics(source.metrics, `${path}.metrics`),
    guidelines: textList(source.guidelines ?? [], `${path}.guidelines`),
    memories: source.memories === null || source.memories === undefined
      ? []
      : list(source.memories, `${path}.memories`).map((value, index) => {
        const memory = object(value, `${path}.memories[${index}]`);
        return { id: text(memory.id, `${path}.memories[${index}].id`), line: text(memory.line, `${path}.memories[${index}].line`) };
      }),
    start: turnStart(source.start),
    rule: source.rule == null ? null : parseRuleSource(source.rule, `${path}.rule`),
  };
}

const fields = (value: unknown): Record<string, unknown> => typeof value === 'object' && value !== null ? value as Record<string, unknown> : {};

/** What the user is told a turn began with. Nothing acts on it, so a part that cannot be read is left out and the turn still shows. */
function turnStart(value: unknown): TurnStartDto | null {
  if (value == null) return null;
  const source = fields(value);
  const refs = (part: unknown): WorkRefDto[] => (Array.isArray(part) ? part : []).flatMap(entry => {
    const ref = fields(entry);
    const { kind, name } = ref;
    const words = (word: unknown): string => optionalText(word) ?? '';
    return typeof kind !== 'string' || typeof name !== 'string' ? [] : [{ kind, name, title: words(ref.title), facts: words(ref.facts), state: words(ref.state),
      address: optionalText(ref.address), workspaceId: optionalText(ref.workspaceId) }];
  });
  return { from: refs(source.from), links: refs(source.links), more: Math.max(0, optionalCount(source.more) ?? 0), earlier: refs(source.earlier), unread: refs(source.unread),
    again: source.again === true };
}

/** Narrows a provider capability shape before it can decide which renderer controls exist. */
function parseAgentCapabilities(value: unknown, path = 'capabilities'): AgentCapabilitiesDto {
  const source = object(value, path);
  return {
    structuredPlans: flag(source.structuredPlans, `${path}.structuredPlans`),
    nestedAgentActivity: flag(source.nestedAgentActivity, `${path}.nestedAgentActivity`),
    steering: flag(source.steering, `${path}.steering`),
    permissionPolicies: textList(source.permissionPolicies, `${path}.permissionPolicies`),
    attachmentMediaTypes: textList(source.attachmentMediaTypes, `${path}.attachmentMediaTypes`),
  };
}

const PROVIDER_READINESS = [
  'READY',
  'AUTHENTICATION_REQUIRED',
  'CLI_MISSING',
  'UNSUPPORTED',
  'DEGRADED',
  'TEMPORARILY_UNAVAILABLE',
] as const satisfies readonly AgentProviderReadiness[];

export function parseAgentProviderStatus(value: unknown, path = 'provider'): AgentProviderStatus {
  const source = object(value, path);
  return {
    laneId: text(source.laneId, `${path}.laneId`),
    readiness: enumText(source.readiness, PROVIDER_READINESS, `${path}.readiness`),
    version: optionalText(source.version, `${path}.version`),
    diagnostic: text(source.diagnostic, `${path}.diagnostic`),
    capabilities: parseAgentCapabilities(source.capabilities, `${path}.capabilities`),
    signInCommand: optionalText(source.signInCommand, `${path}.signInCommand`),
  };
}

export function parseAgentProviderStatuses(value: unknown): AgentProviderStatus[] {
  return list(value, 'providers').map((provider, index) => parseAgentProviderStatus(provider, `providers[${index}]`));
}

function modelOption(value: unknown, path: string): ModelOptionDto {
  const source = object(value, path);
  const inputModalities = source.inputModalities === undefined || source.inputModalities === null
    ? undefined
    : textList(source.inputModalities, `${path}.inputModalities`);
  return {
    id: text(source.id, `${path}.id`),
    name: text(source.name, `${path}.name`),
    description: text(source.description, `${path}.description`),
    efforts: textList(source.efforts, `${path}.efforts`),
    defaultEffort: optionalText(source.defaultEffort, `${path}.defaultEffort`),
    ...(inputModalities === undefined ? {} : { inputModalities }),
    serviceTiers: list(source.serviceTiers ?? [], `${path}.serviceTiers`).map((entry, index) => {
      const tierPath = `${path}.serviceTiers[${index}]`;
      const tier = object(entry, tierPath);
      return {
        id: text(tier.id, `${tierPath}.id`),
        name: text(tier.name, `${tierPath}.name`),
        description: text(tier.description, `${tierPath}.description`),
      };
    }),
  };
}

function modelProvider(value: unknown, path: string): ModelProviderDto {
  const source = object(value, path);
  return {
    workspaceId: optionalText(source.workspaceId, `${path}.workspaceId`),
    id: text(source.id, `${path}.id`),
    label: text(source.label, `${path}.label`),
    readiness: enumText(source.readiness, PROVIDER_READINESS, `${path}.readiness`),
    version: optionalText(source.version, `${path}.version`),
    diagnostic: text(source.diagnostic, `${path}.diagnostic`),
    signInCommand: optionalText(source.signInCommand, `${path}.signInCommand`),
    capabilities: parseAgentCapabilities(source.capabilities, `${path}.capabilities`),
    models: list(source.models, `${path}.models`).map((model, index) => modelOption(model, `${path}.models[${index}]`)),
    selectedModel: text(source.selectedModel, `${path}.selectedModel`),
    selectedEffort: text(source.selectedEffort, `${path}.selectedEffort`),
  };
}

function modelApiKey(value: unknown, path: string): ModelApiKeyDto {
  const source = object(value, path);
  return {
    id: text(source.id, `${path}.id`),
    alias: text(source.alias, `${path}.alias`),
    provider: text(source.provider, `${path}.provider`),
    maskedKey: text(source.maskedKey, `${path}.maskedKey`),
    createdAt: text(source.createdAt, `${path}.createdAt`),
    models: textList(source.models, `${path}.models`),
    selectedModel: text(source.selectedModel, `${path}.selectedModel`),
  };
}

export function parseAgentModelSetting(value: unknown, path: string): AgentModelSettingDto {
  const source = object(value, path);
  const type = source.type;
  if (type !== 'DEVELOPMENT' && type !== 'REVIEW' && type !== 'BROWSER' && type !== 'MESSAGES') {
    throw new Error(`${path}.type is not an agent model type`);
  }
  return {
    type,
    explicit: flag(source.explicit, `${path}.explicit`),
    configId: text(source.configId, `${path}.configId`),
    label: text(source.label, `${path}.label`),
    model: text(source.model, `${path}.model`),
    modelLabel: text(source.modelLabel, `${path}.modelLabel`),
    effort: optionalText(source.effort, `${path}.effort`),
  };
}

export function parseModelSettings(value: unknown): ModelSettingsDto {
  const source = object(value, 'modelSettings');
  return {
    checkedAt: optionalText(source.checkedAt, 'modelSettings.checkedAt'),
    agents: list(source.agents, 'modelSettings.agents')
      .map((agent, index) => parseAgentModelSetting(agent, `modelSettings.agents[${index}]`)),
    providers: list(source.providers, 'modelSettings.providers')
      .map((provider, index) => modelProvider(provider, `modelSettings.providers[${index}]`)),
    apiKeys: list(source.apiKeys, 'modelSettings.apiKeys')
      .map((key, index) => modelApiKey(key, `modelSettings.apiKeys[${index}]`)),
    keyProviders: list(source.keyProviders, 'modelSettings.keyProviders').map((entry, index) => {
      const item = object(entry, `modelSettings.keyProviders[${index}]`);
      return {
        name: text(item.name, `modelSettings.keyProviders[${index}].name`),
        models: textList(item.models, `modelSettings.keyProviders[${index}].models`),
      };
    }),
  };
}

export function parseAgentSkillInput(value: unknown, path = 'agentSkill'): AgentSkillInput {
  const source = object(value, path);
  const scope = source.scope;
  if (scope !== 'GLOBAL' && scope !== 'DEVELOPMENT' && scope !== 'REVIEW') {
    throw new Error(`${path}.scope is not an agent skill scope`);
  }
  return {
    name: text(source.name, `${path}.name`),
    instructions: text(source.instructions, `${path}.instructions`),
    enabled: flag(source.enabled, `${path}.enabled`),
    scope,
  };
}

export function parseAgentSkills(value: unknown): AgentSkillDto[] {
  return list(value, 'agentSkills').map((entry, index) => {
    const path = `agentSkills[${index}]`;
    const source = object(entry, path);
    return {
      ...parseAgentSkillInput(source, path),
      id: text(source.id, `${path}.id`),
      builtIn: flag(source.builtIn, `${path}.builtIn`),
    };
  });
}

const RULE_EVENTS = ['REVIEW_REQUESTED', 'PULL_REQUEST_UPDATED', 'ISSUE_ASSIGNED', 'PULL_REQUEST_BEHIND', 'PULL_REQUEST_MERGED', 'PERMISSION_REQUESTED', 'PULL_REQUEST_READY',
  'CHORE_WAITING', 'CHECKS_FAILED', 'TASK_READY', 'REVIEWER_COMMENTED', 'REVIEW_FIX_REQUESTED'] as const;
const RULE_ACTIONS = ['REVIEW', 'TASK', 'REBASE', 'BACKPORT', 'ALLOW', 'MERGE', 'FIX', 'CHECK', 'RERUN', 'ANSWER'] as const;
const RULE_AGREEMENTS = ['REVIEWED', 'STARTED_TASK', 'UPDATED_BRANCH', 'OPENED_BACKPORT', 'ALLOWED', 'MERGED', 'ASKED_FOR_CHANGES', 'RERAN_CHECKS', 'SENT_ANSWERS'] as const;
const RULE_MODES = ['OBSERVE', 'SUGGEST', 'AUTO'] as const;
const RULE_VERDICTS = ['PENDING', 'AGREED', 'EDITED', 'DISAGREED'] as const;
const RULE_STEPS = ['TURN_ON', 'PUSH', 'KEEP'] as const;

export function parseAgentRuleDefinition(value: unknown, path = 'agentRule'): AgentRuleDefinitionDto {
  const source = object(value, path);
  const strings = (key: string) => textList(source[key], `${path}.${key}`);
  const rule = {
    name: text(source.name, `${path}.name`),
    event: enumText(source.event, RULE_EVENTS, `${path}.event`),
    repositories: strings('repositories'),
    paths: strings('paths'),
    labels: strings('labels'),
    authors: strings('authors'),
    hosts: strings('hosts'),
    operations: strings('operations'),
    ownedLines: flag(source.ownedLines, `${path}.ownedLines`),
    action: enumText(source.action, RULE_ACTIONS, `${path}.action`),
    agreement: enumText(source.agreement, RULE_AGREEMENTS, `${path}.agreement`),
    withinDays: count(source.withinDays, `${path}.withinDays`),
    body: text(source.body, `${path}.body`),
  };
  // The question names exactly one reviewer and repository. Never offer a broader permission under those words.
  if (rule.event === 'REVIEW_FIX_REQUESTED' && (rule.action !== 'ALLOW' || rule.agreement !== 'ALLOWED' || rule.authors.length !== 1 || rule.repositories.length !== 1)) {
    throw new Error(`Invalid Auto-Review fix scope at ${path}`);
  }
  return rule;
}

function parseAgentRule(value: unknown, path: string): AgentRuleDto {
  const source = object(value, path);
  return {
    id: text(source.id, `${path}.id`),
    text: text(source.text, `${path}.text`),
    version: ruleRevision(source.version, `${path}.version`),
    mode: enumText(source.mode, RULE_MODES, `${path}.mode`),
    removed: flag(source.removed, `${path}.removed`),
    saidNo: flag(source.saidNo, `${path}.saidNo`),
    recordSince: text(source.recordSince, `${path}.recordSince`),
    since: text(source.since, `${path}.since`),
    rule: parseAgentRuleDefinition(source.rule, `${path}.rule`),
    builtIn: flag(source.builtIn, `${path}.builtIn`),
    starter: flag(source.starter, `${path}.starter`),
    found: flag(source.found, `${path}.found`),
    able: flag(source.able, `${path}.able`),
    stopped: flag(source.stopped, `${path}.stopped`),
    inRow: count(source.inRow, `${path}.inRow`),
    needed: count(source.needed, `${path}.needed`),
  };
}

export function parseAgentRules(value: unknown): AgentRuleDto[] {
  return list(value, 'agentRules').map((entry, index) => parseAgentRule(entry, `agentRules[${index}]`));
}

/** What a notice asks about a rule. */
export function parseAgentRuleAsk(value: unknown, path = 'ruleAsk'): AgentRuleAskDto {
  const source = object(value, path);
  return { rule: parseAgentRule(source.rule, `${path}.rule`), step: enumText(source.step, RULE_STEPS, `${path}.step`), cases: parseAgentRuleRuns(source.cases) };
}

function ruleRevision(value: unknown, path: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) throw new Error(`Malformed ${path}`);
  return value;
}

/** The id of the Assistant's own decisions for the user, which the transcript and reports name as decided for you. */
export const DECIDE_FOR_ME = 'decide-for-me';

export function parseRuleAuthorization(value: unknown, path = 'ruleAuthorization'): RuleAuthorization {
  const source = object(value, path);
  const reason = optionalText(source.reason, `${path}.reason`);
  return { ruleId: text(source.ruleId, `${path}.ruleId`), ruleName: text(source.ruleName, `${path}.ruleName`), ruleVersion: ruleRevision(source.ruleVersion, `${path}.ruleVersion`),
    ...reason === null ? {} : { reason } };
}

function parseAgentRuleRun(value: unknown, path: string): AgentRuleRunDto {
  const source = object(value, path);
  return {
    subject: text(source.subject, `${path}.subject`),
    title: text(source.title, `${path}.title`),
    occurredAt: text(source.occurredAt, `${path}.occurredAt`),
    verdict: enumText(source.verdict, RULE_VERDICTS, `${path}.verdict`),
    suggestion: flag(source.suggestion, `${path}.suggestion`),
    skipped: optionalText(source.skipped, `${path}.skipped`),
    outcome: optionalText(source.outcome, `${path}.outcome`),
    authorization: source.authorization == null ? null : parseRuleAuthorization(source.authorization, `${path}.authorization`),
    because: optionalText(source.because, `${path}.because`),
  };
}

export function parseAgentRuleRuns(value: unknown): AgentRuleRunDto[] {
  return list(value, 'agentRuleRuns').map((entry, index) => parseAgentRuleRun(entry, `agentRuleRuns[${index}]`));
}

function parseRuleSource(value: unknown, path: string): RuleSourceDto {
  const source = object(value, path), run = object(source.run, `${path}.run`);
  return { id: text(run.ruleId, `${path}.run.ruleId`), name: text(source.name, `${path}.name`), event: enumText(source.event, RULE_EVENTS, `${path}.event`), run: parseAgentRuleRun(run, `${path}.run`) };
}

export function parseRuleTallies(value: unknown): RuleTallyDto[] {
  return list(value, 'ruleTallies').map((entry, index) => {
    const path = `ruleTallies[${index}]`;
    const source = object(entry, path);
    return { ruleId: text(source.ruleId, `${path}.ruleId`), times: count(source.times, `${path}.times`), items: count(source.items, `${path}.items`), last: text(source.last, `${path}.last`) };
  });
}

export function parseAgentQueuedInput(value: unknown, path = 'queuedInput') {
  const source = object(value, path);
  return {
    id: text(source.id, `${path}.id`),
    taskId: text(source.taskId, `${path}.taskId`),
    position: count(source.position, `${path}.position`),
    state: text(source.state, `${path}.state`),
    preview: text(source.preview, `${path}.preview`),
    settings: parseAgentTurnSettings(source.settings, `${path}.settings`),
    turnId: optionalText(source.turnId, `${path}.turnId`),
    pauseReason: optionalText(source.pauseReason, `${path}.pauseReason`),
    createdAt: text(source.createdAt, `${path}.createdAt`),
    updatedAt: text(source.updatedAt, `${path}.updatedAt`),
  };
}

export function parseAgentQueuedInputDraft(value: unknown): AgentQueuedInputDraftDto {
  const source = object(value, 'queuedInputDraft');
  const attachments = list(source.attachments, 'queuedInputDraft.attachments');
  const message = text(source.message, 'queuedInputDraft.message');
  return {
    message,
    // An older host has taken the message out of the queue by now, so it comes back whole.
    typed: optionalText(source.typed, 'queuedInputDraft.typed') ?? message,
    settings: parseAgentTurnSettings(source.settings, 'queuedInputDraft.settings'),
    attachments: attachments.map((entry, index) => parseAgentAttachment(entry, `queuedInputDraft.attachments[${index}]`)),
  };
}

export function parseAgentQueue(value: unknown): AgentQueuedInputDto[] {
  return list(value, 'queue').map((entry, index) => parseAgentQueuedInput(entry, `queue[${index}]`));
}

export function parseAgentInputDelivery(value: unknown, path = 'delivery') {
  const source = object(value, path);
  return {
    id: text(source.id, `${path}.id`),
    taskId: text(source.taskId, `${path}.taskId`),
    turnId: text(source.turnId, `${path}.turnId`),
    state: text(source.state, `${path}.state`),
    failure: optionalText(source.failure, `${path}.failure`),
    createdAt: text(source.createdAt, `${path}.createdAt`),
    updatedAt: text(source.updatedAt, `${path}.updatedAt`),
  };
}

export function parseAgentApproval(value: unknown, path = 'approval'): AgentApprovalDto {
  const source = object(value, path);
  const decision = text(source.decision, `${path}.decision`);
  if (decision !== 'ALLOW' && decision !== 'DENY') {
    throw new Error(`${path}.decision is not a decision the renderer can represent`);
  }
  return {
    approvalId: text(source.approvalId, `${path}.approvalId`),
    decision,
    forTask: source.forTask === true,
    resolvedAt: text(source.resolvedAt, `${path}.resolvedAt`),
    timedOut: source.timedOut === true,
  };
}

export function parseAgentRuntimeStopImpact(value: unknown, path = 'stopImpact') {
  const source = object(value, path);
  return {
    taskId: text(source.taskId, `${path}.taskId`),
    generation: text(source.generation, `${path}.generation`),
    activeTurnId: optionalText(source.activeTurnId, `${path}.activeTurnId`),
    liveProcess: source.liveProcess === true,
  };
}

export function parseReviewFixApproval(value: unknown): ReviewFixApprovalDto | null {
  if (value === null) return null;
  const source = object(value, 'reviewFixApproval');
  const comments = list(source.comments, 'reviewFixApproval.comments');
  if (comments.length === 0) throw new Error('Missing review comments');
  return {
    requestId: text(source.requestId, 'reviewFixApproval.requestId'),
    repo: text(source.repo, 'reviewFixApproval.repo'),
    number: count(source.number, 'reviewFixApproval.number'),
    author: text(source.author, 'reviewFixApproval.author'),
    comments: comments.map((item, index) => {
      const path = `reviewFixApproval.comments[${index}]`;
      const comment = object(item, path);
      return {
        commentId: count(comment.commentId, `${path}.commentId`), path: optionalText(comment.path, `${path}.path`), line: optionalCount(comment.line, `${path}.line`),
        url: optionalText(comment.url, `${path}.url`), comment: text(comment.comment, `${path}.comment`),
      };
    }),
  };
}

export function parseHeldReviewReplies(value: unknown): HeldReviewReplyDto[] {
  return list(value, 'held replies').map((item, index) => {
    const path = `heldReplies[${index}]`;
    const source = object(item, path);
    return {
      commentId: count(source.commentId, `${path}.commentId`),
      author: optionalText(source.author, `${path}.author`),
      comment: optionalText(source.comment, `${path}.comment`),
      url: optionalText(source.url, `${path}.url`),
      reply: text(source.reply, `${path}.reply`),
      fixed: flag(source.fixed, `${path}.fixed`),
      postAt: text(source.postAt, `${path}.postAt`),
    };
  });
}

const ANSWERS_STATES = ['WORKING', 'READY', 'MOVED', 'FAILED', 'STOPPED'] as const;
const TEST_RESULTS = ['PASSED', 'FAILED', 'NOT_RUN'] as const;
const PULL_CHORES = ['FAILING_CHECKS', 'CONFLICT'] as const;

function answerChange(value: unknown, path: string): AnswerChangeDto {
  const source = object(value, path);
  return { path: text(source.path, `${path}.path`), additions: count(source.additions, `${path}.additions`), deletions: count(source.deletions, `${path}.deletions`),
    patch: text(source.patch, `${path}.patch`), cut: flag(source.cut, `${path}.cut`) };
}

function answerDecision(value: unknown, path: string): NonNullable<ReviewAnswerDto['decision']> {
  const source = object(value, path);
  return { question: text(source.question, `${path}.question`), choices: list(source.choices, `${path}.choices`).map((item, index) => {
    const at = `${path}.choices[${index}]`;
    const choice = object(item, at);
    return { label: text(choice.label, `${at}.label`), reason: text(choice.reason, `${at}.reason`), reply: text(choice.reply, `${at}.reply`), change: flag(choice.change, `${at}.change`) };
  }) };
}

/** What a task holds for the user's click; null when nothing waits any more. */
export function parseReviewAnswers(value: unknown): ReviewAnswersDto | null {
  if (value === null) return null;
  const path = 'answers';
  const source = object(value, path);
  const tests = source.tests == null ? null : object(source.tests, `${path}.tests`);
  const moved = source.moved == null ? null : object(source.moved, `${path}.moved`);
  const fix = source.fix == null ? null : object(source.fix, `${path}.fix`);
  return {
    taskId: text(source.taskId, `${path}.taskId`), workspaceId: text(source.workspaceId, `${path}.workspaceId`), repo: text(source.repo, `${path}.repo`),
    number: count(source.number, `${path}.number`), url: text(source.url, `${path}.url`), state: enumText(source.state, ANSWERS_STATES, `${path}.state`),
    since: text(source.since, `${path}.since`), head: optionalText(source.head, `${path}.head`), commits: count(source.commits, `${path}.commits`),
    onto: optionalText(source.onto, `${path}.onto`), additions: count(source.additions, `${path}.additions`), deletions: count(source.deletions, `${path}.deletions`),
    tests: tests === null ? null : { result: enumText(tests.result, TEST_RESULTS, `${path}.tests.result`), failing: optionalText(tests.failing, `${path}.tests.failing`) },
    problem: optionalText(source.problem, `${path}.problem`),
    moved: moved === null ? null : { by: optionalText(moved.by, `${path}.moved.by`), commits: count(moved.commits, `${path}.moved.commits`) },
    fix: fix === null ? null : { id: count(fix.id, `${path}.fix.id`), chore: enumText(fix.chore, PULL_CHORES, `${path}.fix.chore`), ready: flag(fix.ready, `${path}.fix.ready`),
      said: optionalText(fix.said, `${path}.fix.said`) },
    answers: list(source.answers, `${path}.answers`).map((item, index) => {
      const at = `${path}.answers[${index}]`;
      const answer = object(item, at);
      return {
        commentId: count(answer.commentId, `${at}.commentId`), threadId: count(answer.threadId, `${at}.threadId`), author: text(answer.author, `${at}.author`),
        comment: text(answer.comment, `${at}.comment`), at: optionalText(answer.at, `${at}.at`), url: optionalText(answer.url, `${at}.url`),
        path: optionalText(answer.path, `${at}.path`), line: optionalCount(answer.line, `${at}.line`), code: optionalText(answer.code, `${at}.code`),
        ready: flag(answer.ready, `${at}.ready`), reply: optionalText(answer.reply, `${at}.reply`), changed: flag(answer.changed, `${at}.changed`),
        test: optionalText(answer.test, `${at}.test`), change: answer.change == null ? null : answerChange(answer.change, `${at}.change`),
        decision: answer.decision == null ? null : answerDecision(answer.decision, `${at}.decision`),
      };
    }),
    otherFiles: list(source.otherFiles, `${path}.otherFiles`).map((item, index) => answerChange(item, `${path}.otherFiles[${index}]`)),
  };
}

export function parseSentAnswers(value: unknown): SentAnswersDto {
  const source = object(value, 'sentAnswers');
  return { commits: count(source.commits, 'sentAnswers.commits'), replies: count(source.replies, 'sentAnswers.replies'), failed: count(source.failed, 'sentAnswers.failed'),
    changing: flag(source.changing, 'sentAnswers.changing') };
}

const STARTUP_PHASES: readonly AgentTaskStartupPhase[] = ['PROVIDER', 'REPOSITORY', 'NAMING', 'WORKTREE', 'ATTACHMENTS', 'SIGN_IN', 'SESSION'];

export function parseAgentTaskStartup(value: unknown, path = 'startup'): AgentTaskStartupDto {
  const phase = optionalText(object(value, path).phase, `${path}.phase`);
  // A phase this build does not know reads as "not started yet" rather than failing the poll.
  return { phase: STARTUP_PHASES.find((known) => known === phase) ?? null };
}

/** Whether the agent already had the message of a start that was stopped. */
export function parseAgentTaskStartStop(value: unknown): boolean {
  return flag(object(value, 'startupStop').sent, 'startupStop.sent');
}

export function parseAgentAttachment(value: unknown, path = 'attachment') {
  const source = object(value, path);
  const size = (field: string): number => {
    const number = source[field];
    if (typeof number !== 'number' || !Number.isSafeInteger(number) || number <= 0) {
      throw new Error(`${path}.${field} must be a positive integer`);
    }
    return number;
  };
  return {
    id: text(source.id, `${path}.id`),
    name: text(source.name, `${path}.name`),
    mediaType: text(source.mediaType, `${path}.mediaType`),
    byteSize: size('byteSize'),
    width: size('width'),
    height: size('height'),
  };
}

export function parseAgentCompletion(value: unknown, path = 'completion') {
  const source = object(value, path);
  return {
    taskId: text(source.taskId, `${path}.taskId`),
    summary: summary(source.summary, `${path}.summary`),
    completedAt: text(source.completedAt, `${path}.completedAt`),
    deleteAfter: text(source.deleteAfter, `${path}.deleteAfter`),
  };
}

export function parseUsageAccounts(value: unknown): UsageAccountDto[] {
  return list(value, 'usageAccounts').map(entry => {
    const account = object(entry, 'usageAccount');
    return { id: text(account.id, 'usageAccount.id'), label: text(account.label, 'usageAccount.label') };
  });
}

export function parseProviderUsage(value: unknown) {
  const source = object(value, 'providerUsage');
  const nonnegative = (value: unknown, path: string): number => {
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) throw new Error(`${path} is invalid`);
    return value;
  };
  const timestamp = (value: unknown, path: string): string | null => {
    const result = optionalText(value, path);
    if (result !== null && !Number.isFinite(Date.parse(result))) throw new Error(`${path} is invalid`);
    return result;
  };
  const checkedAt = timestamp(source.checkedAt, 'providerUsage.checkedAt');
  if (checkedAt === null) throw new Error('Missing usage timestamp');
  return {
    accountId: text(source.accountId, 'providerUsage.accountId'),
    plan: optionalText(source.plan, 'providerUsage.plan'),
    checkedAt,
    message: optionalText(source.message, 'providerUsage.message'),
    balances: list(source.balances, 'providerUsage.balances').map(entry => {
      const balance = object(entry, 'usageBalance');
      const currency = text(balance.currency, 'usageBalance.currency');
      if (!/^[A-Z]{3}$/.test(currency) || typeof balance.amount !== 'number' || !Number.isFinite(balance.amount)) throw new Error('Invalid balance');
      return { amount: balance.amount, currency };
    }),
    windows: list(source.windows, 'providerUsage.windows').map(entry => {
      const window = object(entry, 'usageWindow');
      const amount = window.amount == null ? null : object(window.amount, 'usageWindow.amount');
      const money = amount === null ? null : {
        used: nonnegative(amount.used, 'usageWindow.amount.used'),
        total: nonnegative(amount.total, 'usageWindow.amount.total'),
        currency: text(amount.currency, 'usageWindow.amount.currency'),
      };
      if (money !== null && (money.total === 0 || !/^[A-Z]{3}$/.test(money.currency))) throw new Error('Invalid quota amount');
      return {
        id: text(window.id, 'usageWindow.id'), label: text(window.label, 'usageWindow.label'),
        usedPercent: nonnegative(window.usedPercent, 'usageWindow.usedPercent'),
        startsAt: timestamp(window.startsAt, 'usageWindow.startsAt'),
        resetsAt: timestamp(window.resetsAt, 'usageWindow.resetsAt'), amount: money,
        readings: list(window.readings, 'usageWindow.readings').map(value => {
          const reading = object(value, 'usageReading');
          const at = timestamp(reading.at, 'usageReading.at');
          if (at === null) throw new Error('Missing reading time');
          return { at, usedPercent: nonnegative(reading.usedPercent, 'usageReading.usedPercent') };
        }),
      };
    }),
  };
}

export function parseTokenUsage(value: unknown): TokenUsageDto {
  const source = object(value, 'tokenUsage');
  const models = list(source.models, 'tokenUsage.models').map(model => text(model, 'tokenUsage.model'));
  const rows = (entries: unknown, path: string, width: number) => list(entries, path).map(entry => {
    const row = object(entry, path);
    const tokens = list(row.tokens, `${path}.tokens`).map(count => {
      if (typeof count !== 'number' || !Number.isSafeInteger(count) || count < 0) throw new Error(`${path}.tokens is invalid`);
      return count;
    });
    if (tokens.length !== width) throw new Error(`${path}.tokens has ${tokens.length} values`);
    return { date: text(row.date, `${path}.date`), tokens };
  });
  return { models, days: rows(source.days, 'tokenUsage.days', models.length + 1), hours: rows(source.hours, 'tokenUsage.hours', 24) };
}
