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
package io.github.shiftinglabs.shifting.app.home;

import com.google.common.collect.HashMultimap;
import com.google.common.collect.SetMultimap;
import io.github.shiftinglabs.shifting.agent.core.AgentTask;
import io.github.shiftinglabs.shifting.agent.core.TaskId;
import io.github.shiftinglabs.shifting.agent.core.store.AgentTaskStore;
import io.github.shiftinglabs.shifting.app.agenda.AgendaRefs;
import io.github.shiftinglabs.shifting.app.home.DecisionHistory.Entry;
import io.github.shiftinglabs.shifting.app.items.WorkOrigins;
import io.github.shiftinglabs.shifting.app.items.WorkRefs;
import io.github.shiftinglabs.shifting.app.workspace.TaskPullRequestOwnership;
import io.github.shiftinglabs.shifting.core.domain.DecisionEvent;
import io.github.shiftinglabs.shifting.core.domain.PullRequest;
import io.github.shiftinglabs.shifting.core.domain.WorkLink;
import io.github.shiftinglabs.shifting.core.domain.WorkRef;
import io.github.shiftinglabs.shifting.core.domain.Workspace;
import io.github.shiftinglabs.shifting.core.store.DecisionEventStore;
import io.github.shiftinglabs.shifting.core.store.PullRequestStore;
import io.github.shiftinglabs.shifting.core.store.WorkLinkStore;
import io.github.shiftinglabs.shifting.core.store.WorkspaceStore;
import org.springframework.stereotype.Service;

import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.stream.Stream;

import static com.google.common.base.Preconditions.checkArgument;
import static com.google.common.collect.ImmutableList.toImmutableList;
import static com.google.common.collect.ImmutableSet.toImmutableSet;
import static io.github.shiftinglabs.shifting.app.home.DecisionHistory.ANSWERED;
import static io.github.shiftinglabs.shifting.app.home.DecisionHistory.ASKED;
import static io.github.shiftinglabs.shifting.app.utils.ContextText.clip;
import static io.github.shiftinglabs.shifting.app.utils.ContextText.ellipsize;
import static java.util.Comparator.comparing;
import static java.util.Objects.requireNonNull;

/** What Decide observed, enriched with retained task and review history when a card reads its context. */
@Service
public class DecisionTimelines
{
    // As long as a saved row may be.
    private static final int TITLE = 1000;
    private static final int TEXT = 65_536;

    private final DecisionEventStore events;
    private final DecisionHistory history;
    private final AgentTaskStore tasks;
    private final WorkspaceStore workspaces;
    private final PullRequestStore pulls;
    private final TaskPullRequestOwnership ownership;
    private final PullRequestStory stories;
    private final WorkOrigins origins;
    private final WorkRefs refs;
    private final WorkLinkStore links;

    public DecisionTimelines(DecisionEventStore events, DecisionHistory history, AgentTaskStore tasks, WorkspaceStore workspaces, PullRequestStore pulls,
            TaskPullRequestOwnership ownership, PullRequestStory stories, WorkOrigins origins, WorkRefs refs, WorkLinkStore links)
    {
        this.events = requireNonNull(events, "events is null");
        this.history = requireNonNull(history, "history is null");
        this.tasks = requireNonNull(tasks, "tasks is null");
        this.workspaces = requireNonNull(workspaces, "workspaces is null");
        this.pulls = requireNonNull(pulls, "pulls is null");
        this.ownership = requireNonNull(ownership, "ownership is null");
        this.stories = requireNonNull(stories, "stories is null");
        this.origins = requireNonNull(origins, "origins is null");
        this.refs = requireNonNull(refs, "refs is null");
        this.links = requireNonNull(links, "links is null");
    }

    public void record(List<DecisionEvent> observations)
    {
        checkArgument(observations.size() <= 100, "Too many events");
        for (DecisionEvent event : observations) {
            if (event.work().startsWith("task:")) {
                checkArgument(event.taskId().filter(id -> event.work().equals(AgendaRefs.task(id))).isPresent() && event.workspaceId().isPresent(), "Missing task identity");
                TaskId.valueOf(AgendaRefs.id(event.work()));
            }
            else {
                checkArgument(event.work().startsWith("pr:"), "Expected a pull request or task");
                AgendaRefs.Numbered pull = AgendaRefs.numbered(event.work()).orElseThrow(() -> new IllegalArgumentException("Missing pull request number"));
                checkArgument(pull.number() > 0 && pull.workspaceId().isPresent(), "Expected a scoped pull request");
                if (event.workspaceId().isPresent()) {
                    checkArgument(pull.workspaceId().equals(event.workspaceId()), "Wrong workspace");
                }
                else {
                    checkArgument(event.taskId().isEmpty() && event.reviewId().isEmpty(), "An account's pull request has no local task");
                    rowId(pull);
                }
            }
        }
        // Home can still show a task that was just deleted. What stays of it is saved already.
        Set<String> deleted = observations.stream().flatMap(event -> event.taskId().stream()).distinct().filter(this::deleted).collect(toImmutableSet());
        events.save(observations.stream().filter(event -> event.taskId().filter(deleted::contains).isEmpty()).collect(toImmutableList()));
    }

    private boolean deleted(String taskId)
    {
        return DecisionHistory.taskId(taskId).filter(id -> tasks.find(id).isEmpty()).isPresent();
    }

    /**
     * Everything kept about a pull request or a task, newest first, also when no card on Home ever showed it.
     *
     * @param story whether to add what a pull request's own page tells besides
     */
    public List<Entry> timeline(String work, boolean story)
    {
        List<DecisionEvent> saved = events.history(work).stream().filter(this::sameRepository).collect(toImmutableList());
        Set<String> taskIds = saved.stream().flatMap(event -> event.taskId().stream()).collect(toImmutableSet());
        Set<String> reviewIds = saved.stream().flatMap(event -> event.reviewId().stream()).collect(toImmutableSet());
        Map<String, Entry> entries = new LinkedHashMap<>();
        saved.forEach(event -> entries.put(event.id(), new Entry(event.id(), event.at(), event.label(), event.text(), event.taskId(), event.reviewId())));
        // A source answer or resolved approval carries more detail than the short notification that announced it.
        String shown = saved.isEmpty() ? work : saved.getFirst().work();
        Optional<String> workspaceId = saved.isEmpty() ? workspace(work) : saved.getFirst().workspaceId();
        history.read(shown, workspaceId, taskIds, reviewIds).forEach(entry -> entries.put(entry.id(), entry));
        if (story) {
            AgendaRefs.numbered(shown).filter(_ -> workspaceId.isPresent()).ifPresent(pull -> stories.add(workspaceId.orElseThrow(), pull.number(), saved, entries));
        }
        else {
            // Home tells of a task's work by its messages. Only a story has this row, also once the task is deleted.
            entries.keySet().removeIf(id -> DecisionEvent.worker(id).isPresent());
        }
        return entries.values().stream().sorted(comparing(Entry::at).reversed().thenComparing(Entry::id)).collect(toImmutableList());
    }

    /** The pull requests whose history keeps something of the task when it is deleted. */
    public List<WorkRef> keptIn(AgentTask task)
    {
        return ownership.workLinks(task).stream().flatMap(link -> pullRequest(link).stream()).collect(toImmutableList());
    }

    /**
     * Saves what stays of a task that is about to be deleted. One without a pull request leaves nothing here.
     *
     * @return what removes the rest of its rows, once the task itself goes. Until then a delete can still fail, and the task keeps them
     */
    public Runnable keep(AgentTask task)
    {
        List<WorkLink> worked = ownership.workLinks(task);
        worked.forEach(links::save);
        // Also for a memory that the task saved, which goes no further than what the task came from.
        origins.keep(task);
        List<DecisionEvent> kept = worked.stream().flatMap(link -> pullRequest(link).stream().flatMap(pull -> kept(task, link, pull))).collect(toImmutableList());
        events.save(kept);
        return () -> events.keep(task.id().toString(), kept);
    }

    private Optional<WorkRef> pullRequest(WorkLink link)
    {
        return refs.pullRequest(link.to(), pulls.findByHostingRepository(WorkLink.repositoryId(link.to()).orElseThrow(), WorkLink.pullRequestNumber(link.to()).orElseThrow()));
    }

    private Stream<DecisionEvent> kept(AgentTask task, WorkLink link, WorkRef pull)
    {
        String workspaceId = task.workspaceId().orElseThrow();
        String work = "pr:" + workspaceId + ":" + pull.name().toLowerCase(Locale.ROOT).replace('!', '#');
        List<DecisionEvent> rows = history.kept(task, link.to()).stream()
                .map(row -> new DecisionEvent(work, Optional.of(workspaceId), row.taskId(), Optional.empty(), row.id(),
                        // Nothing else will tell what the task was called.
                        clip(DecisionEvent.worker(row.id()).isPresent() ? task.title() : pull.title(), TITLE), row.label(), ellipsize(row.text(), TEXT), row.at()))
                .collect(toImmutableList());
        // A delete that was cut off may have taken the conversation already. Then what it saved of it is all there is.
        return Stream.of(rows.stream(), saved(work, rows, ASKED), saved(work, rows, ANSWERED).limit(1)).flatMap(each -> each);
    }

    /** The task's saved rows of a kind, newest first, when there is none of it among these. */
    private Stream<DecisionEvent> saved(String work, List<DecisionEvent> rows, String kind)
    {
        Optional<String> task = rows.getFirst().taskId();
        return rows.stream().anyMatch(row -> row.id().startsWith(kind)) ? Stream.of()
                : events.history(work).stream().filter(row -> row.taskId().equals(task) && row.id().startsWith(kind));
    }

    /**
     * A renamed repository keeps its history. One that the workspace watched before has pull requests with the same numbers. A pull request
     * outside every workspace is saved by its own row.
     */
    private boolean sameRepository(DecisionEvent event)
    {
        return event.workspaceId().filter(workspace -> AgendaRefs.numbered(event.work()).filter(pull -> !ownership.names(workspace, pull.repo())).isPresent()).isEmpty();
    }

    /** The workspace a pull request's or a task's key names; none for an account's own pull request, which has no local task. */
    private Optional<String> workspace(String work)
    {
        return work.startsWith("task:") ? tasks.find(TaskId.valueOf(AgendaRefs.id(work))).flatMap(AgentTask::workspaceId)
                : AgendaRefs.numbered(work).flatMap(AgendaRefs.Numbered::workspaceId).flatMap(workspaces::findById).map(Workspace::id);
    }

    /** Between asks a card is still readable in Updates, until the task ends or the pull request closes. */
    public List<DecisionEvent> open()
    {
        List<DecisionEvent> latest = events.latest();
        SetMultimap<String, Integer> numbers = HashMultimap.create();
        Map<String, String> liveTasks = new HashMap<>();
        if (latest.stream().anyMatch(event -> event.work().startsWith("task:"))) {
            tasks.listLive().stream().filter(task -> !task.state().terminal() && task.archivedAt().isEmpty())
                    .forEach(task -> task.workspaceId().ifPresent(id -> liveTasks.put(AgendaRefs.task(task.id().toString()), id)));
        }
        // A long-lived workspace may have many old decisions. Resolve the cached rows once per workspace.
        latest.stream().filter(event -> event.work().startsWith("pr:")).forEach(event ->
                event.workspaceId().ifPresent(id -> numbers.put(id, AgendaRefs.numbered(event.work()).orElseThrow().number())));
        Map<String, Map<Integer, PullRequest>> watched = new HashMap<>();
        for (String workspace : numbers.keySet()) {
            workspaces.findHostingRepositoryId(workspace).ifPresent(id -> watched.put(workspace, pulls.findByHostingRepository(id, numbers.get(workspace))));
        }
        return latest.stream().filter(event -> {
            if (event.work().startsWith("task:")) {
                return event.workspaceId().filter(id -> id.equals(liveTasks.get(event.work()))).isPresent();
            }
            AgendaRefs.Numbered pull = AgendaRefs.numbered(event.work()).orElseThrow();
            Optional<PullRequest> row = event.workspaceId().isPresent()
                    ? event.workspaceId().map(watched::get).map(byNumber -> byNumber.get(pull.number()))
                    : pulls.findById(rowId(pull));
            return row.filter(pr -> pr.number() == pull.number() && pr.repo().equalsIgnoreCase(pull.repo()))
                    .filter(pr -> pr.closedAt() == null && pr.mergedAt() == null && !"closed".equalsIgnoreCase(pr.state()) && !"merged".equalsIgnoreCase(pr.state())).isPresent();
        }).map(this::withoutDeletedTask).collect(toImmutableList());
    }

    /** Nobody should ask for the log of a task that was deleted. */
    private DecisionEvent withoutDeletedTask(DecisionEvent event)
    {
        return event.taskId().filter(this::deleted).isEmpty() ? event
                : new DecisionEvent(event.work(), event.workspaceId(), Optional.empty(), event.reviewId(), event.id(), event.title(), event.label(), event.text(), event.at());
    }

    // Outside a workspace, the scope holds both the account and the local PR row, so even this list needs no hosting session.
    private static long rowId(AgendaRefs.Numbered pull)
    {
        String scope = pull.workspaceId().orElseThrow();
        checkArgument(scope.matches("account-[0-9]+-[0-9]+"), "Invalid account scope");
        return Long.parseLong(scope.substring(scope.lastIndexOf('-') + 1));
    }
}
