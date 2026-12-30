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
package io.github.shiftinglabs.shifting.app.assistant;

import com.google.common.collect.ImmutableList;
import com.google.common.collect.Iterables;
import io.github.shiftinglabs.shifting.agent.core.AgentApproval;
import io.github.shiftinglabs.shifting.agent.core.AgentConflictException;
import io.github.shiftinglabs.shifting.agent.core.AgentTask;
import io.github.shiftinglabs.shifting.agent.core.AgentTurnService;
import io.github.shiftinglabs.shifting.agent.core.ApprovalDecision;
import io.github.shiftinglabs.shifting.agent.core.ApprovalId;
import io.github.shiftinglabs.shifting.agent.core.SentWords;
import io.github.shiftinglabs.shifting.agent.core.TaskId;
import io.github.shiftinglabs.shifting.agent.core.TaskState;
import io.github.shiftinglabs.shifting.agent.core.TurnId;
import io.github.shiftinglabs.shifting.agent.core.store.AgentApprovalStore;
import io.github.shiftinglabs.shifting.agent.core.store.AgentTaskStore;
import io.github.shiftinglabs.shifting.app.access.RepositoryAccess;
import io.github.shiftinglabs.shifting.app.access.RepositoryDisclosure;
import io.github.shiftinglabs.shifting.app.agenda.AgendaRefs;
import io.github.shiftinglabs.shifting.app.agenda.AgendaRefs.Kind;
import io.github.shiftinglabs.shifting.app.agenda.ItemTaskStarter;
import io.github.shiftinglabs.shifting.app.agent.PullRequestTaskService;
import io.github.shiftinglabs.shifting.app.agent.runtime.TaskInput;
import io.github.shiftinglabs.shifting.app.context.QuestionFile;
import io.github.shiftinglabs.shifting.app.context.QuestionFiles;
import io.github.shiftinglabs.shifting.app.discussion.TalkOffer;
import io.github.shiftinglabs.shifting.app.items.HeldSources;
import io.github.shiftinglabs.shifting.app.review.AgentReviewProjection;
import io.github.shiftinglabs.shifting.app.review.AgentReviewService;
import io.github.shiftinglabs.shifting.app.review.ReviewFindingService;
import io.github.shiftinglabs.shifting.app.workspace.TaskPullRequestOwnership;
import io.github.shiftinglabs.shifting.app.workspace.WorkspaceHostingService;
import io.github.shiftinglabs.shifting.core.discussion.TalkAgent;
import io.github.shiftinglabs.shifting.core.domain.AgendaTarget;
import io.github.shiftinglabs.shifting.core.domain.AssistantFile;
import io.github.shiftinglabs.shifting.core.domain.AssistantItem;
import io.github.shiftinglabs.shifting.core.domain.AssistantReceipt;
import io.github.shiftinglabs.shifting.core.domain.AssistantReceipt.Operation;
import io.github.shiftinglabs.shifting.core.domain.AssistantTaskDraft;
import io.github.shiftinglabs.shifting.core.domain.HomeTaskStart;
import io.github.shiftinglabs.shifting.core.domain.PullRequest;
import io.github.shiftinglabs.shifting.core.domain.WorkLink;
import io.github.shiftinglabs.shifting.core.domain.Workspace;
import io.github.shiftinglabs.shifting.core.review.AgentReviewStore;
import io.github.shiftinglabs.shifting.core.store.HomeTaskStartStore;
import io.github.shiftinglabs.shifting.core.store.PullRequestStore;
import io.github.shiftinglabs.shifting.core.store.WorkLinkStore;
import io.github.shiftinglabs.shifting.core.store.WorkspaceStore;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;

import java.time.Clock;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import java.util.function.Supplier;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import static com.google.common.base.Preconditions.checkArgument;
import static io.github.shiftinglabs.shifting.agent.core.SentWords.typed;
import static io.github.shiftinglabs.shifting.agent.spi.ProviderApprovalRequest.QUESTION_TOOL;
import static io.github.shiftinglabs.shifting.app.agent.TaskTurnWords.DRAFT_PREFIX;
import static io.github.shiftinglabs.shifting.app.utils.ContextText.clip;
import static io.github.shiftinglabs.shifting.core.domain.StableIds.stableId;
import static java.util.Objects.requireNonNull;

/**
 * What the user's own message or click does with no model between: their words to a task, to the agents of the card they were sent from or
 * to a repository, and a card's own buttons. Each leaves the receipt the conversation shows.
 */
@Component
class AssistantCommands
{
    private static final Logger log = LoggerFactory.getLogger(AssistantCommands.class);
    /** The key of the receipt that answers an offered comment, followed by the offer's item id, so it is answered once. */
    static final String COMMENT_ANSWER = "comment-offer:";
    /** The longest comment a card posts; twin of the comment card's limit. */
    static final int COMMENT = 16 * 1024;
    // The words that go to a repository the panel's @repo- list put in, before or after the command.
    private static final Pattern REPOSITORY = Pattern.compile("^\\s*@repo-(\\S+)(?:\\s+|$)", Pattern.CASE_INSENSITIVE);
    private static final Pattern CONTRIBUTE = Pattern.compile("^\\s*/contribute(?:\\s+|$)", Pattern.CASE_INSENSITIVE);
    // A card's own agents, named first: "@dev words" go to its development task, and "@reviewer words" to its agent review.
    static final Pattern AGENT = Pattern.compile("^\\s*@(dev|reviewer)(?:\\s+|$)", Pattern.CASE_INSENSITIVE);

    private final AgentApprovalStore approvals;
    private final AgentTaskStore tasks;
    private final AgentTurnService turns;
    private final ItemTaskStarter starts;
    private final PullRequestTaskService pullRequestTasks;
    private final PullRequestStore pullRequests;
    private final WorkspaceStore workspaces;
    private final AgentReviewStore reviews;
    private final AssistantPullRequests pulls;
    private final Clock clock;
    private final AssistantActionGuard guard;
    private final AgentReviewService reviewer;
    private final ReviewFindingService reviewMessages;
    private final WorkspaceHostingService hosting;
    private final CardTalks talks;
    private final HomeTaskStartStore homeStarts;
    private final AssistantFiles files;
    private final QuestionFiles questionFiles;
    private final WorkLinkStore links;
    private final TaskPullRequestOwnership ownership;
    private final HeldSources held;
    private final RepositoryDisclosure disclosure;

    AssistantCommands(
            AgentApprovalStore approvals,
            AgentTaskStore tasks,
            AgentTurnService turns,
            ItemTaskStarter starts,
            PullRequestTaskService pullRequestTasks,
            PullRequestStore pullRequests,
            WorkspaceStore workspaces,
            AgentReviewStore reviews,
            AssistantPullRequests pulls,
            Clock clock,
            AssistantActionGuard guard,
            AgentReviewService reviewer,
            ReviewFindingService reviewMessages,
            WorkspaceHostingService hosting,
            CardTalks talks,
            HomeTaskStartStore homeStarts,
            AssistantFiles files,
            QuestionFiles questionFiles,
            WorkLinkStore links,
            TaskPullRequestOwnership ownership,
            HeldSources held,
            RepositoryDisclosure disclosure)
    {
        this.approvals = requireNonNull(approvals, "approvals is null");
        this.tasks = requireNonNull(tasks, "tasks is null");
        this.turns = requireNonNull(turns, "turns is null");
        this.starts = requireNonNull(starts, "starts is null");
        this.pullRequestTasks = requireNonNull(pullRequestTasks, "pullRequestTasks is null");
        this.pullRequests = requireNonNull(pullRequests, "pullRequests is null");
        this.workspaces = requireNonNull(workspaces, "workspaces is null");
        this.reviews = requireNonNull(reviews, "reviews is null");
        this.pulls = requireNonNull(pulls, "pulls is null");
        this.clock = requireNonNull(clock, "clock is null");
        this.guard = requireNonNull(guard, "guard is null");
        this.reviewer = requireNonNull(reviewer, "reviewer is null");
        this.reviewMessages = requireNonNull(reviewMessages, "reviewMessages is null");
        this.hosting = requireNonNull(hosting, "hosting is null");
        this.talks = requireNonNull(talks, "talks is null");
        this.homeStarts = requireNonNull(homeStarts, "homeStarts is null");
        this.files = requireNonNull(files, "files is null");
        this.questionFiles = requireNonNull(questionFiles, "questionFiles is null");
        this.links = requireNonNull(links, "links is null");
        this.ownership = requireNonNull(ownership, "ownership is null");
        this.held = requireNonNull(held, "held is null");
        this.disclosure = requireNonNull(disclosure, "disclosure is null");
    }

    /**
     * The receipt for a card the user answered with its own button in the panel.
     *
     * @throws IllegalArgumentException when the approval is unknown or still pending
     */
    AssistantItem buttonReceipt(ApprovalId approvalId, String conversationId)
    {
        AgentApproval approval = approvals.find(approvalId).orElseThrow(() -> new IllegalArgumentException("Unknown approval " + approvalId));
        ApprovalDecision decision = approval.decision().orElseThrow(() -> new IllegalArgumentException("That card is not answered yet"));
        boolean question = approval.request().providerRequest().requestedPermissions().contains(QUESTION_TOOL);
        String verb = decision.decision() == ApprovalDecision.Decision.DENY ? "Denied" : question ? "Answered" : decision.forTask() ? "Allowed for this task" : "Allowed once";
        String title = tasks.find(approval.request().taskId()).map(AgentTask::title).orElse("a task");
        AssistantReceipt receipt = AssistantReceipt.done(question ? Operation.ANSWER_QUESTION : Operation.ANSWER_APPROVAL, target(approval.request().taskId()));
        return AssistantItem.receipt(conversationId, clock.instant(), verb + " · " + clip(title, 80), receipt);
    }

    /**
     * The user's own words to a task, typed on its report, sent with no model between them: a new turn, or the queue behind the turn at
     * work, as a reply the assistant sends does. Sent again under the same key, it is the same input.
     *
     * @throws IllegalArgumentException when the task is gone
     * @throws AgentConflictException when the task has ended, or is a review's, which its page answers
     */
    AssistantItem reply(String conversationId, TaskId taskId, String words, String key, List<QuestionFile> added)
    {
        AgentTask task = openTask(taskId);
        Sent sent = replied(task, words, send(task, "assistant-reply:" + key, words, added));
        return AssistantItem.receipt(conversationId, clock.instant(), sent.line(), sent.receipt(), key);
    }

    /**
     * The user's words from the bar to the task on screen, which they picked This task for, sent with no model between them: a new turn, or
     * the queue behind the turn at work. Sent again under the same key, it is the same input.
     *
     * @param onScreen the task page's task: ref
     * @return the receipt, without the key, which the user's message keeps
     * @throws IllegalArgumentException when no task is on screen, or it is gone
     * @throws AgentConflictException when the task has ended, or is a review's, which its page answers
     */
    AssistantItem sendToTaskOnScreen(String conversationId, Optional<String> onScreen, SentWords words, String key, List<AssistantFile> added)
    {
        TaskId taskId = onScreen.filter(ref -> AgendaRefs.kind(ref) == AgendaRefs.Kind.TASK).flatMap(ref -> AssistantRows.taskId(AgendaRefs.id(ref)))
                .orElseThrow(() -> new IllegalArgumentException("This task goes to the task on screen, and none is"));
        AgentTask task = openTask(taskId);
        Sent sent = replied(task, words.text(), send(task, "assistant-reply:" + key, () -> files.into(task, words, conversationId, added)));
        return AssistantItem.receipt(conversationId, clock.instant(), sent.line(), sent.receipt());
    }

    private Sent replied(AgentTask task, String words, TaskInput.Accepted sent)
    {
        return new Sent((sent.queuedInputId().isPresent() ? "Queued your words for " : "Sent your words to ") + clip(task.title(), 80),
                receipt(sent, target(task.id())).withWords(words));
    }

    /**
     * The user's own words to a task from a result card's button or reply box, which keeps its own receipt: a new turn, or the queue
     * behind the turn at work. Sent again under the same key, it is the same input.
     *
     * @return whether the words wait in the queue behind the turn at work
     * @throws IllegalArgumentException when the task is gone
     * @throws AgentConflictException when the task has ended, or is a review's, which its page answers
     */
    boolean send(TaskId taskId, String words, String key, List<QuestionFile> added)
    {
        return send(openTask(taskId), "assistant-reply:" + key, words, added).queuedInputId().isPresent();
    }

    /** The user's own words with what they added to them, which the task keeps from here on. */
    private TaskInput.Accepted send(AgentTask task, String input, String words, List<QuestionFile> added)
    {
        return TaskInput.accepted(turns, task.id(), input).orElseGet(() -> {
            QuestionFiles.Message sent = questionFiles.into(task, typed(words), added);
            return TaskInput.send(turns, task.id(), task.version(), sent.words(), sent.pictures(), input, task.worktreeMutationClaim().isPresent(), Optional.empty());
        });
    }

    private AgentTask openTask(TaskId taskId)
    {
        AgentTask task = tasks.find(taskId).orElseThrow(() -> new IllegalArgumentException("That task is gone"));
        if (task.state() != TaskState.OPEN) {
            throw new AgentConflictException("That task has ended");
        }
        if (!task.interactive()) {
            throw new AgentConflictException("Reply to a review from its page");
        }
        return task;
    }

    /** The message is made only for input the task does not have yet, since its files are copied as it is made. */
    TaskInput.Accepted send(AgentTask task, String input, Supplier<SentWords> message)
    {
        return TaskInput.accepted(turns, task.id(), input)
                .orElseGet(() -> TaskInput.send(turns, task.id(), task.version(), message.get(), input, task.worktreeMutationClaim().isPresent(), Optional.empty()));
    }

    /** Whether the message is for a repository, or starts its /contribute, which the app starts itself instead of a model reading it. */
    static boolean isTaskCommand(String text)
    {
        return REPOSITORY.matcher(text).find() || CONTRIBUTE.matcher(text).find();
    }

    /**
     * The user's own words for a repository, started with no model between: "@repo-name words" starts "words" there as its new-task
     * composer would, with its usual agent and the saved automation, and "/contribute @repo-name words" starts "/contribute words". Started
     * again under the same key, it is the same task.
     *
     * @return the receipt, without the key, which the user's message keeps
     * @throws IllegalArgumentException when no single watched repository is named, or nothing is said to it
     * @throws AgentConflictException when the repository's agent is not ready
     */
    AssistantItem startCommand(String conversationId, String text, String key, List<AssistantFile> added)
    {
        Matcher contribute = CONTRIBUTE.matcher(text);
        boolean contributes = contribute.find();
        String rest = contributes ? text.substring(contribute.end()) : text;
        Matcher repository = REPOSITORY.matcher(rest);
        checkArgument(repository.find(), "Name a watched repository after /contribute, such as @repo-name");
        String name = repository.group(1);
        rest = rest.substring(repository.end()).strip();
        String words = contributes ? ("/contribute " + rest).strip() : rest;
        checkArgument(!words.isEmpty(), "Say what to do in %s after @repo-%s", name, name);
        // The list puts in the name alone, and owner/name only for a name two watched repositories share.
        List<Workspace> matches = workspaces.findAll().stream()
                .filter(found -> found.monitoredRepository().fullName().equalsIgnoreCase(name) || found.monitoredRepository().repo().equalsIgnoreCase(name))
                .collect(ImmutableList.toImmutableList());
        checkArgument(!matches.isEmpty(), "No watched repository is named %s", name);
        checkArgument(matches.size() == 1, "More than one watched repository is named %s; start from its repository page", name);
        Workspace workspace = matches.getFirst();
        guard.before(key, "command", Operation.START_TASK, "ws:" + workspace.id());
        String input = "assistant-command:" + conversationId + ":" + key;
        TaskId taskId = new TaskId(stableId(input));
        ItemTaskStarter.Started started = starts.start(files.with(starts.freeText(workspace.id(), typed(words)), conversationId, added), Optional.empty(), taskId, input)
                .orElseThrow(() -> new AgentConflictException("The agent for " + workspace.monitoredRepository().fullName() + " isn't ready"));
        startedFromHome(started, words);
        guard.after(key, "command", true);
        guard.finished(key);
        return AssistantItem.receipt(conversationId, clock.instant(), contributes ? "Started /contribute" : "Started a task", started(started, input).withWords(text));
    }

    /**
     * The task a draft offered, from its Start button: the user's words as they left them there, with the notes read first. Clicked again, it
     * is the same task.
     *
     * @return the receipt
     * @throws IllegalArgumentException when the repository is not watched any more
     * @throws AgentConflictException when the repository's agent is not ready
     */
    AssistantItem startDraft(AssistantItem draft, String words, String notes)
    {
        AssistantTaskDraft value = draft.taskDraft().orElseThrow();
        String key = DRAFT_PREFIX + draft.id();
        TaskId taskId = new TaskId(UUID.fromString(value.taskId()));
        ItemTaskStarter.Start start = starts.freeText(value.workspaceId(), notes.isBlank() ? typed(words) : typed(words).briefed(draft.conversationId(), notes));
        checkHandoff(value.workspaceId(), taskId, start.message(), draft.files());
        value.from().ifPresent(ref -> cameFrom(taskId, value.workspaceId(), ref));
        ItemTaskStarter.Started started = starts.start(files.with(start, draft.conversationId(), draft.files()), Optional.empty(), taskId, key)
                .orElseThrow(() -> new AgentConflictException("The agent for " + value.repository() + " isn't ready"));
        startedFromHome(started, words);
        return AssistantItem.receipt(draft.conversationId(), clock.instant(), "Started “" + clip(started.task().title(), 80) + "”", started(started, key));
    }

    void checkHandoff(String workspace, TaskId receiver, SentWords message, List<AssistantFile> added)
    {
        ImmutableList.Builder<String> content = ImmutableList.<String>builder().add(message.text());
        added.forEach(file -> content.add(file.title()));
        RepositoryAccess.as(RepositoryAccess.ASSISTANT_ACTOR).run(() -> disclosure.checkConversation(workspace, receiver, content.build()));
    }

    /** Posts a comment the assistant offered, from its card's Post, in the words the user left there, as its page's comment box does. */
    AssistantItem postOffered(AssistantItem offer, String body, String key)
    {
        checkArgument(offer.kind() == AssistantItem.Kind.COMMENT, "only an offered comment is posted from its card");
        checkArgument(!body.isBlank() && body.length() <= COMMENT, "A comment has text, at most %s characters", COMMENT);
        AssistantWork.Done done = pulls.comment(Iterables.getOnlyElement(offer.targets().keySet()), body);
        return AssistantItem.receipt(offer.conversationId(), clock.instant(), done.line(), done.receipt(Operation.COMMENT), key);
    }

    /** Whether the message names an agent of its card first, which the app sends itself instead of a model reading it. */
    static boolean isAgentMessage(String text)
    {
        return AGENT.matcher(text).find();
    }

    /**
     * The user's words for an agent of the card they were sent from, with no model between. On a pull request, {@code @reviewer} goes to
     * its open agent review, or starts one with the words as its focus, and {@code @dev} goes to the development task of the user's own
     * pull request, which its page's button would open or make; on a task's own card, {@code @dev} goes to that task, or to a new one in
     * its repository once it ended. Sent again under the same key, it is the same input.
     *
     * @param shared the messages of the talk with the card's other agent that the user shares with these words, by id
     * @return the receipt, without the key, which the user's message keeps
     * @throws IllegalArgumentException when the card has no such agent, or nothing is said to it
     * @throws AgentConflictException when what is shared is not for that agent to be given now, and nothing is sent
     */
    AssistantItem sendToAgent(String conversationId, SentWords said, Optional<String> onScreen, String key, List<String> shared, List<AssistantFile> added)
    {
        Matcher mention = AGENT.matcher(said.text());
        checkArgument(mention.find(), "Name @dev or @reviewer first");
        boolean dev = mention.group(1).equalsIgnoreCase("dev");
        checkArgument(mention.end() < said.text().length(), "Say what to send after @%s", dev ? "dev" : "reviewer");
        SentWords words = said.startingAt(mention.end());
        String ref = onScreen.orElse("");
        String input = CardTalks.input(conversationId, key);
        Sent sent = switch (AgendaRefs.kind(ref)) {
            case PR -> {
                AgendaRefs.Numbered pr = AgendaRefs.numbered(ref).orElseThrow(() -> new IllegalArgumentException("That pull request ref is not valid"));
                yield dev ? toDevelopment(conversationId, pr, words, input, shared, added) : toReviewer(conversationId, pr, words, input, shared, added);
            }
            case TASK -> {
                checkArgument(dev && shared.isEmpty(), "A task without a pull request has no reviewer; use @dev");
                yield toTask(conversationId, AgendaRefs.id(ref), words, input, added);
            }
            default -> throw new IllegalArgumentException("@dev and @reviewer work from a pull request's or a task's card or page");
        };
        return AssistantItem.receipt(conversationId, clock.instant(), sent.line(), sent.receipt().withWords(said.text()));
    }

    private record Sent(String line, AssistantReceipt receipt) {}

    /** Words on a Slack card whose question a task has: they go to that task, as words to a card's {@code @dev} do. */
    AssistantItem sendToHandoff(String conversationId, SentWords sent, String taskId, String key, List<AssistantFile> added)
    {
        String text = sent.text();
        Matcher mention = AGENT.matcher(text);
        int start = mention.find() ? mention.end() : 0;
        checkArgument(start < text.length(), "Say what to send to the agent");
        SentWords words = sent.startingAt(start);
        // An ended task would start a new one with the user's own automation; a hand-off's task only ever investigates.
        checkArgument(AssistantRows.taskId(taskId).flatMap(tasks::find).filter(task -> task.state() == TaskState.OPEN && task.archivedAt().isEmpty()).isPresent(),
                "That task has ended; ask the Assistant again to hand the question off anew");
        Sent handed = toTask(conversationId, taskId, words, CardTalks.input(conversationId, key), added);
        return AssistantItem.receipt(conversationId, clock.instant(), handed.line(), handed.receipt().withWords(text));
    }

    /**
     * What became of the conversation's messages to its card's agents, and what the next one to each would share. Only the user's own pull
     * request has both agents.
     */
    CardTalkView cardTalk(String conversationId, Optional<String> onScreen)
    {
        Optional<AgendaRefs.Numbered> pr = onScreen.filter(ref -> AgendaRefs.kind(ref) == Kind.PR).flatMap(AgendaRefs::numbered);
        Optional<Workspace> workspace = pr.flatMap(this::findWatchedWorkspace);
        if (workspace.filter(found -> stored(pr.orElseThrow()).filter(row -> row.mine(hosting.viewerLogin(found.id()))).isPresent()).isEmpty()) {
            return talks.view(conversationId, ImmutableList.of(), false);
        }
        String workspaceId = workspace.orElseThrow().id();
        Optional<AgentTask> developer = openTask(workspaceId, pr.orElseThrow());
        Optional<AgentTask> review = reviewer.find(workspaceId, pr.orElseThrow().repo(), pr.orElseThrow().number()).map(open -> reviewer.task(open.review().id()));
        ImmutableList.Builder<TalkOffer> offers = ImmutableList.builder();
        offers.add(talks.offer(conversationId, TalkAgent.DEVELOPER, developer, workspaceId));
        review.ifPresent(task -> offers.add(talks.offer(conversationId, TalkAgent.REVIEWER, Optional.of(task), workspaceId)));
        return talks.view(conversationId, offers.build(), review.isEmpty());
    }

    /** An ended task takes no new turn, so the page's button makes the next one, as words to the agent would. */
    Optional<AgentTask> openTask(String workspaceId, AgendaRefs.Numbered pr)
    {
        return pullRequestTasks.find(workspaceId, pr.repo(), pr.number()).filter(found -> found.state() != TaskState.COMPLETED);
    }

    private Optional<PullRequest> stored(AgendaRefs.Numbered pr)
    {
        return pullRequests.findIdByRepoAndNumber(pr.repo(), pr.number()).flatMap(pullRequests::findById);
    }

    private Sent toDevelopment(String conversationId, AgendaRefs.Numbered pr, SentWords words, String input, List<String> shared, List<AssistantFile> added)
    {
        Workspace workspace = watchedWorkspace(pr);
        PullRequest row = stored(pr).orElseThrow(() -> new IllegalArgumentException("That pull request isn't stored yet; open it first"));
        checkArgument(row.mine(hosting.viewerLogin(workspace.id())), "@dev works on your own pull requests; on someone else's, use @reviewer");
        Optional<AgentTask> open = openTask(workspace.id(), pr);
        boolean had = open.isPresent();
        if (open.flatMap(known -> TaskInput.accepted(turns, known.id(), input)).isEmpty()) {
            talks.check(conversationId, input, TalkAgent.DEVELOPER, open, shared);
        }
        AgentTask task = pullRequestTasks.assign(workspace.id(), pr.repo(), pr.number());
        TaskInput.Accepted accepted = send(task, input,
                () -> files.into(task, talks.words(conversationId, input, TalkAgent.DEVELOPER, task, words, shared), conversationId, added));
        if (had) {
            return sentToDeveloper(task, accepted);
        }
        return new Sent("Started the dev agent: “" + clip(task.title(), 80) + "”", AssistantReceipt.done(Operation.START_TASK, target(task.id()))
                .withDetail(Optional.of(pr.repo() + "#" + pr.number())).withTurnId(accepted.turnId().map(TurnId::toString)));
    }

    private Sent toReviewer(String conversationId, AgendaRefs.Numbered pr, SentWords words, String input, List<String> shared, List<AssistantFile> added)
    {
        Workspace workspace = watchedWorkspace(pr);
        Optional<AgentReviewProjection> open = reviewer.find(workspace.id(), pr.repo(), pr.number());
        if (open.isEmpty()) {
            checkArgument(added.isEmpty(), "This would start a new review, which reads only the pull request, so it can't take files. Remove them, or ask @dev or the Assistant");
            // A review reaches its own view of the code, so it is never given the talk.
            if (!shared.isEmpty()) {
                throw new AgentConflictException("The reviewer's review ended, so this would start a new one without the talk. Check, then send again");
            }
            Optional<AgentReviewProjection> started = reviewer.startIfAbsent(workspace.id(), pr.repo(), pr.number(), words.text(), () -> true);
            if (started.isPresent()) {
                return new Sent("Started a review of " + pr.repo() + "#" + pr.number() + " with your words as its focus",
                        AssistantReceipt.done(Operation.START_TASK, reviewTarget(workspace, started.orElseThrow())).withDetail(Optional.of(pr.repo() + "#" + pr.number())));
            }
            // Someone started one meanwhile: the words go to it.
            open = reviewer.find(workspace.id(), pr.repo(), pr.number());
        }
        AgentReviewProjection review = open.orElseThrow(() -> new IllegalStateException("That pull request's review ended meanwhile; try again"));
        // A busy reviewer takes the words after its current turn, as its own composer would.
        boolean busy = review.activeTurn().isPresent();
        AgentTask task = reviewer.task(review.review().id());
        if (TaskInput.accepted(turns, task.id(), input).isEmpty()) {
            SentWords sent = files.into(task, talks.words(conversationId, input, TalkAgent.REVIEWER, task, words, shared), conversationId, added);
            reviewMessages.sendMessage(review.review().id(), task.version(), sent, input,
                    busy ? ReviewFindingService.Delivery.QUEUE : ReviewFindingService.Delivery.TURN);
        }
        return new Sent(busy ? "Queued for the reviewer" : "Sent to the reviewer",
                AssistantReceipt.done(Operation.REPLY_TO_TASK, reviewTarget(workspace, review)).withDetail(waits(busy)));
    }

    private Sent toTask(String conversationId, String taskId, SentWords words, String input, List<AssistantFile> added)
    {
        AgentTask task = AssistantRows.taskId(taskId).flatMap(tasks::find).orElseThrow(() -> new IllegalArgumentException("That task is gone"));
        if (task.state() != TaskState.OPEN || task.archivedAt().isPresent()) {
            // An ended task takes no new turn, so the words start the next one in its repository.
            String workspace = task.workspaceId().orElseThrow(() -> new IllegalArgumentException("That task has no repository to start the next one in"));
            TaskId next = new TaskId(stableId(input));
            // Before the start, since a stop right after it would lose what the task came from.
            links.save(goesOn(next, workspace, task));
            ItemTaskStarter.Started started = starts.start(files.with(starts.freeText(workspace, words), conversationId, added), Optional.empty(), next, input)
                    .orElseThrow(() -> new AgentConflictException("The agent for that repository isn't ready"));
            startedFromHome(started, words.text());
            return new Sent("Started a new task: “" + clip(started.task().title(), 80) + "”", started(started, input));
        }
        return sentToDeveloper(task, send(task, input, () -> files.into(task, words, conversationId, added)));
    }

    private WorkLink goesOn(TaskId next, String workspaceId, AgentTask before)
    {
        return new WorkLink(WorkLink.task(next.toString()), WorkLink.Kind.CAME_FROM, WorkLink.task(before.id().toString()), workspaceId, clock.instant(),
                WorkLink.taskTitle(clip(before.title(), 200)), Optional.empty());
    }

    /**
     * Saves what a new task is about, by the ref of that, before its start: a stop right after it would lose what the task came from. It starts on the
     * user's words in any case.
     */
    void cameFrom(TaskId task, String workspaceId, String ref)
    {
        try {
            origin(task, workspaceId, ref).ifPresent(links::save);
        }
        catch (RuntimeException failure) {
            log.warn("The task {} starts without a link to what it is about", task, failure);
        }
    }

    /** That link, which is empty when the task could not read the thing: it is gone, kept out of the repository, or opens only in another one. */
    Optional<WorkLink> origin(TaskId task, String workspaceId, String ref)
    {
        try {
            // Of what is closed there the agent would get nothing, and yet count as holding it. A pull request opens whatever its tasks had.
            return found(task, workspaceId, ref).filter(link -> WorkLink.repositoryId(link.to()).isPresent() || held.refusal(workspaceId, link).isEmpty());
        }
        catch (RuntimeException failure) {
            log.warn("What a new task in {} is about cannot be told", workspaceId, failure);
            return Optional.empty();
        }
    }

    private Optional<WorkLink> found(TaskId task, String workspaceId, String ref)
    {
        return switch (AgendaRefs.kind(ref)) {
            case PR -> AgendaRefs.numbered(ref).flatMap(pr -> findWatchedWorkspace(pr).flatMap(source -> pullRequest(task, workspaceId, source.id(), pr.repo(), pr.number())));
            // A review is of a pull request, or of what a task has not proposed yet.
            case REVIEW -> reviews.findReview(AgendaRefs.id(ref)).flatMap(review -> review.number().isPresent()
                    ? pullRequest(task, workspaceId, review.workspaceId(), review.repo(), review.number().getAsInt())
                    : review.sourceTaskId().flatMap(id -> found(task, workspaceId, AgendaRefs.task(id))));
            case TASK -> AssistantRows.taskId(AgendaRefs.id(ref)).flatMap(tasks::find).filter(before -> before.workspaceId().equals(Optional.of(workspaceId)))
                    .map(before -> goesOn(task, workspaceId, before));
            default -> starts.origin(task, workspaceId, ref, clock.instant());
        };
    }

    private Optional<WorkLink> pullRequest(TaskId task, String workspaceId, String sourceWorkspaceId, String repo, int number)
    {
        boolean sameHost = workspaces.findById(workspaceId).map(Workspace::server).equals(workspaces.findById(sourceWorkspaceId).map(Workspace::server));
        return sameHost ? ownership.origin(task, workspaceId, sourceWorkspaceId, repo, number) : Optional.empty();
    }

    private Sent sentToDeveloper(AgentTask task, TaskInput.Accepted sent)
    {
        String line = sent.queuedInputId().isPresent() ? "Queued for the dev agent: “" : "Sent to the dev agent: “";
        return new Sent(line + clip(task.title(), 80) + "”", receipt(sent, target(task.id())));
    }

    /** The receipt of words a task took, now or behind its turn at work. */
    private static AssistantReceipt receipt(TaskInput.Accepted sent, Optional<AgendaTarget> target)
    {
        return AssistantReceipt.done(Operation.REPLY_TO_TASK, target).withDetail(waits(sent.queuedInputId().isPresent())).withTurnId(sent.turnId().map(TurnId::toString));
    }

    static Optional<String> waits(boolean queued)
    {
        return queued ? Optional.of("After its current turn") : Optional.empty();
    }

    /** The watched workspace of a pull request, by its hosting repository, as its page finds it. */
    Workspace watchedWorkspace(AgendaRefs.Numbered pr)
    {
        return findWatchedWorkspace(pr).orElseThrow(() -> new IllegalArgumentException("That pull request's repository is not watched"));
    }

    private Optional<Workspace> findWatchedWorkspace(AgendaRefs.Numbered pr)
    {
        return pullRequests.findIdByRepoAndNumber(pr.repo(), pr.number()).flatMap(pullRequests::findHostingIdentity)
                .flatMap(identity -> workspaces.findByHostingRepositoryId(identity.repositoryId())).filter(found -> workspaces.isWatched(found.id()));
    }

    private static Optional<AgendaTarget> reviewTarget(Workspace workspace, AgentReviewProjection review)
    {
        return Optional.of(AgendaTarget.of(AgendaTarget.Kind.REVIEW, workspace.id(), review.review().id()));
    }

    /** Keeps the user's words as what a task they just started from Home began from, which the work list names it by. */
    void startedFromHome(ItemTaskStarter.Started started, String words)
    {
        if (started.fresh() && !words.isBlank()) {
            homeStarts.save(new HomeTaskStart(started.task().id().toString(), clip(words, HomeTaskStart.PROMPT), clock.instant()));
        }
    }

    /** A task just started: where it runs, its agent and the automation it delivers with, and the turn it began. */
    AssistantReceipt started(ItemTaskStarter.Started started, String key)
    {
        AgentTask task = started.task();
        ImmutableList.Builder<String> detail = ImmutableList.<String>builder().add(task.repository().toString(), started.agent());
        switch (started.automation().level()) {
            case COMMIT -> {}
            case DRAFT_PR -> detail.add("Auto-Draft PR");
            case CI_FIX -> detail.add("CI fix");
            case REVIEW_FIX -> detail.add("Auto-Review fix");
            case MERGE -> detail.add("Auto-merge");
        }
        Optional<String> turnId = turns.findTurnByIdempotencyKey(task.id(), key).map(turn -> turn.id().toString());
        Optional<AgendaTarget> target = task.workspaceId().map(workspace -> AgendaTarget.of(AgendaTarget.Kind.TASK, workspace, task.id().toString()));
        return AssistantReceipt.done(Operation.START_TASK, target).withDetail(Optional.of(String.join(" · ", detail.build()))).withTurnId(turnId);
    }

    /** Where a task opens: its review's page for a review task, else its own. */
    Optional<AgendaTarget> target(TaskId taskId)
    {
        Optional<AgentTask> task = tasks.find(taskId);
        if (task.isPresent() && task.orElseThrow().interactive()) {
            return task.orElseThrow().workspaceId().map(workspace -> AgendaTarget.of(AgendaTarget.Kind.TASK, workspace, taskId.toString()));
        }
        return reviews.findReviewByTask(taskId.toString()).map(review -> AgendaTarget.of(AgendaTarget.Kind.REVIEW, review.workspaceId(), review.id()));
    }
}
