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
import com.google.common.collect.ImmutableMap;
import com.google.common.collect.ImmutableSet;
import com.google.common.collect.Iterables;
import com.google.common.collect.Maps;
import com.google.common.collect.Sets;
import io.github.shiftinglabs.shifting.agent.core.AgentEventPayload.ActivityState;
import io.github.shiftinglabs.shifting.agent.core.AgentEventPayload.ToolActivity;
import io.github.shiftinglabs.shifting.agent.core.AgentTask;
import io.github.shiftinglabs.shifting.agent.core.AgentTurn;
import io.github.shiftinglabs.shifting.agent.core.ReviewTurnInputResolver;
import io.github.shiftinglabs.shifting.agent.core.ReviewTurnInputResolver.Reference;
import io.github.shiftinglabs.shifting.agent.core.SentWords;
import io.github.shiftinglabs.shifting.agent.core.TaskId;
import io.github.shiftinglabs.shifting.agent.core.TurnStart;
import io.github.shiftinglabs.shifting.agent.core.store.AgentTaskStore;
import io.github.shiftinglabs.shifting.agent.core.store.AgentTurnStore;
import io.github.shiftinglabs.shifting.app.agenda.AgendaRefs;
import io.github.shiftinglabs.shifting.app.agent.LookUpBridgeResolver;
import io.github.shiftinglabs.shifting.app.agent.runtime.TaskRequests;
import io.github.shiftinglabs.shifting.app.workspace.TaskPullRequestOwnership;
import io.github.shiftinglabs.shifting.core.domain.WorkLink;
import io.github.shiftinglabs.shifting.core.domain.WorkRef;
import io.github.shiftinglabs.shifting.core.store.TaskPullRequestLinkStore;
import io.github.shiftinglabs.shifting.core.store.WorkLinkStore;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.stereotype.Component;

import java.time.Clock;
import java.time.Duration;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.Executor;
import java.util.concurrent.FutureTask;
import java.util.concurrent.TimeoutException;
import java.util.function.BiConsumer;
import java.util.stream.Stream;

import static com.google.common.collect.ImmutableList.toImmutableList;
import static com.google.common.collect.ImmutableMap.toImmutableMap;
import static com.google.common.collect.ImmutableSet.toImmutableSet;
import static io.github.shiftinglabs.shifting.agent.core.AgentEventPayload.ActivityState.COMPLETED;
import static io.github.shiftinglabs.shifting.agent.core.AgentEventPayload.ActivityState.FAILED;
import static io.github.shiftinglabs.shifting.agent.core.AgentEventPayload.ActivityState.STARTED;
import static io.github.shiftinglabs.shifting.app.config.AsyncConfig.IO_EXECUTOR;
import static io.github.shiftinglabs.shifting.app.utils.ContextText.clip;
import static io.github.shiftinglabs.shifting.core.domain.WorkLink.Kind.CAME_FROM;
import static io.github.shiftinglabs.shifting.core.domain.WorkLink.Kind.NAMED;
import static io.github.shiftinglabs.shifting.core.domain.WorkLink.Kind.NOT_READ;
import static io.github.shiftinglabs.shifting.core.domain.WorkLink.Kind.READ;
import static io.github.shiftinglabs.shifting.core.domain.WorkLink.Kind.WORKS_ON;
import static java.util.Objects.requireNonNull;
import static java.util.concurrent.TimeUnit.NANOSECONDS;
import static java.util.stream.Collectors.joining;

/**
 * What an agent reads before a message: what its work started from, with the text, what that links to, earlier work on it and what could not
 * be read. A conversation gets the list once, and again after it was shortened. In between, a message brings a line for the task's own pull
 * request and one for each thing the message names. None of it counts as the user's words.
 */
@Component
public class StartList
{
    private static final Logger log = LoggerFactory.getLogger(StartList.class);
    /** How long a task's first turn waits in all for what it was started with. */
    private static final Duration READS = Duration.ofSeconds(5);
    // Together these are about the dozen lines that an agent reads before it starts. Everything else is a call of look_up away.
    private static final int FROM = 5;
    private static final int LINKS = 4;
    private static final int EARLIER = 2;
    private static final int UNREAD = 2;
    /** How many things of the user's words are read. Nobody means to start with a hundred. */
    private static final int NAMES = 10;
    /** Told elsewhere in the list, or only a mention. */
    private static final Set<String> ASIDE = ImmutableSet.of(LookUp.CAME, LookUp.OPENED, LookUp.NAMED_IN);

    private final LookUp items;
    private final OwnItems own;
    private final WorkOrigins origins;
    private final PrivateItems gate;
    private final TaskRequests requests;
    private final AgentTaskStore tasks;
    private final AgentTurnStore turns;
    private final TaskPullRequestOwnership ownership;
    private final TaskPullRequestLinkStore linked;
    private final WorkLinkStore links;
    private final LookUpBridgeResolver viewers;
    private final Executor reads;
    private final Clock clock;

    StartList(LookUp items, OwnItems own, WorkOrigins origins, PrivateItems gate, TaskRequests requests, AgentTaskStore tasks, AgentTurnStore turns,
            TaskPullRequestOwnership ownership, TaskPullRequestLinkStore linked, WorkLinkStore links, LookUpBridgeResolver viewers, @Qualifier(IO_EXECUTOR) Executor reads,
            Clock clock)
    {
        this.items = requireNonNull(items, "items is null");
        this.own = requireNonNull(own, "own is null");
        this.origins = requireNonNull(origins, "origins is null");
        this.gate = requireNonNull(gate, "gate is null");
        this.requests = requireNonNull(requests, "requests is null");
        this.tasks = requireNonNull(tasks, "tasks is null");
        this.turns = requireNonNull(turns, "turns is null");
        this.ownership = requireNonNull(ownership, "ownership is null");
        this.linked = requireNonNull(linked, "linked is null");
        this.links = requireNonNull(links, "links is null");
        this.viewers = requireNonNull(viewers, "viewers is null");
        this.reads = requireNonNull(reads, "reads is null");
        this.clock = requireNonNull(clock, "clock is null");
    }

    /**
     * One thing the list tells.
     *
     * @param opened empty when only its line is known
     * @param failure why it could not be read, or not read again
     */
    record Entry(WorkRef ref, Optional<LookUp.Opened> opened, Optional<String> failure)
    {
        Optional<Item> item()
        {
            return opened.map(LookUp.Opened::item);
        }
    }

    /**
     * What goes before the message of this turn. It never fails the turn.
     *
     * @param steps hears each ticket that Jira is asked for while the turn waits, by its step's item id
     */
    public Reference before(AgentTask task, AgentTurn turn, BiConsumer<String, ToolActivity> steps)
    {
        try {
            List<AgentTurn> all = turns.list(task.id());
            List<TaskRequests.Request> said = requests.read(task.id());
            // Something private opens only in a turn that cannot publish by itself, and this decides whether this one can.
            gate.given(task);
            Viewer viewer = items.reaching(viewers.viewer(task.id()));
            Optional<SentWords> message = said.stream().filter(request -> request.turnId().equals(turn.id().toString())).map(TaskRequests.Request::message).findFirst();
            boolean held = task.sessionReference().isPresent()
                    && ReviewTurnInputResolver.stillInConversation(all, previous -> previous.start().isPresent()).isPresent();
            return (held ? Optional.<Reference>empty() : list(viewer, all, said, message, steps)).orElseGet(() -> lines(viewer, message));
        }
        catch (RuntimeException failure) {
            log.warn("What the work of task {} started from is not told", task.id(), failure);
            return Reference.NONE;
        }
    }

    /** The whole list; empty when the work began with the user's words alone. */
    private Optional<Reference> list(Viewer viewer, List<AgentTurn> all, List<TaskRequests.Request> said, Optional<SentWords> message,
            BiConsumer<String, ToolActivity> steps)
    {
        // Once in the life of a task, what it starts with is read anew. After that no turn waits for anybody.
        boolean first = all.stream().allMatch(turn -> turn.providerTurnReference().isEmpty());
        boolean again = all.stream().anyMatch(turn -> turn.start().isPresent());
        // Another agent wrote the request of a split.
        List<AttachedPage> pages = said.isEmpty() || all.getFirst().idempotencyKey().startsWith("related-work:") ? ImmutableList.of()
                : pages(viewer, CAME_FROM, said.getFirst().message());
        List<AttachedPage> later = said.stream().skip(1).flatMap(request -> pages(viewer, NAMED, request.message()).stream()).collect(toImmutableList());
        Viewer asking = bringing(viewer, Stream.concat(pages.stream(), later.stream()));

        // What the work itself came from comes before what that came from.
        String key = WorkLink.task(viewer.task().id().toString());
        List<WorkLink> back = origins.of(key, Optional.empty()).stream().filter(link -> link.workspaceId().equals(viewer.workspaceId())).collect(toImmutableList());
        Map<String, Viewer> came = new LinkedHashMap<>();
        // A start from a ticket has just read it, and holds it until this turn has begun.
        items.names(asking, back.stream().filter(link -> link.from().equals(key)).collect(toImmutableList())).forEach(name -> came.put(name, asking.unattended()));
        // An issue or a ticket has a work item beside it, which alone holds the user's own text and the Epic.
        own.work(asking).filter(OwnItems::saysMore).map(item -> AgendaRefs.work(item.id())).ifPresent(name -> came.putIfAbsent(name, asking));
        pages.stream().flatMap(page -> items.called(asking, page.address()).stream()).forEach(name -> came.putIfAbsent(name, asking));
        items.names(asking, back).forEach(name -> came.putIfAbsent(name, asking.unattended()));
        Map<String, Viewer> words = new LinkedHashMap<>();
        if (first || again) {
            Stream.concat(later.stream().flatMap(page -> items.called(asking, page.address()).stream()),
                            said.stream().flatMap(request -> items.named(asking, request.message().words()).stream()))
                    .filter(name -> !came.containsKey(name)).distinct().limit(NAMES).forEach(name -> words.put(name, asking));
        }
        Map<String, Entry> read = first ? read(Stream.of(came, words).flatMap(names -> names.entrySet().stream()).collect(toImmutableMap(Map.Entry::getKey, Map.Entry::getValue)),
                READS, steps) : saved(asking, Iterables.concat(came.keySet(), words.keySet()));
        List<Entry> from = came.keySet().stream().map(read::get).collect(toImmutableList());
        List<Entry> named = words.keySet().stream().map(read::get).filter(entry -> from.stream().noneMatch(other -> sameItem(other, entry))).collect(toImmutableList());
        named.stream().flatMap(entry -> entry.item().stream()).forEach(item -> items.save(asking, NAMED, item));
        Set<String> attached = pages.stream().flatMap(page -> items.called(asking, page.address()).stream()).collect(toImmutableSet());
        from.stream().flatMap(entry -> entry.item().stream()).filter(item -> attached.contains(item.name())).forEach(item -> items.save(asking, CAME_FROM, item));

        List<Entry> told = Stream.concat(from.stream(), named.stream()).filter(entry -> !entry.ref().title().isBlank()).limit(FROM).collect(toImmutableList());
        List<WorkRef> unread = (first ? Stream.concat(from.stream(), named.stream()).flatMap(entry -> unread(asking, entry).stream())
                : stillUnread(asking).filter(ref -> told.stream().noneMatch(entry -> entry.ref().name().equalsIgnoreCase(ref.name())))).limit(UNREAD).collect(toImmutableList());
        if (told.isEmpty() && unread.isEmpty()) {
            return Optional.empty();
        }
        Set<String> seen = Sets.newHashSet(lower(AgendaRefs.task(viewer.task().id().toString())));
        Stream.concat(from.stream(), named.stream()).forEach(entry -> seen.add(lower(entry.ref().name())));
        List<String> mine = Stream.concat(part(asking), mine(asking, seen).stream()).collect(toImmutableList());
        List<Item.Link> around = told.stream().flatMap(entry -> entry.opened().stream()).flatMap(opened -> opened.links().stream())
                .filter(link -> !ASIDE.contains(link.how()) && seen.add(lower(link.name()))).collect(toImmutableList());
        List<Item.Link> linksTo = around.stream().filter(link -> AgendaRefs.kind(link.name()) != AgendaRefs.Kind.TASK).collect(toImmutableList());
        List<WorkRef> shown = linksTo.stream().filter(link -> items.called(asking, link.name()).isPresent()).limit(LINKS).map(link -> counted(asking, link))
                .collect(toImmutableList());
        List<AgentTask> earlier = around.stream().filter(link -> AgendaRefs.kind(link.name()) == AgendaRefs.Kind.TASK)
                .flatMap(link -> tasks.find(TaskId.valueOf(AgendaRefs.id(link.name()))).stream()).sorted(Comparator.comparing(AgentTask::createdAt).reversed()).limit(EARLIER)
                .collect(toImmutableList());
        TurnStart start = new TurnStart(told.stream().map(Entry::ref).collect(toImmutableList()), shown.stream().map(StartList::shownToTheUser).collect(toImmutableList()),
                linksTo.size() - shown.size(), earlier.stream().map(task -> withItsRequest(asking, task)).collect(toImmutableList()), unread, again);
        StartText text = new StartText(message)
                .started("Started from", told.stream().filter(from::contains))
                .started("The user named", told.stream().filter(named::contains))
                .links(shown, start.more())
                .earlier(start.earlier(), earlier.stream().map(own::answer).collect(toImmutableList()))
                .section("Could not be read", unread.stream().map(ItemText::line))
                .section("Where the work stands", mine.stream());
        told.stream().filter(entry -> !first || !beside(viewer, entry, pages, message)).flatMap(entry -> entry.item().stream()).forEach(text::text);
        return Optional.of(new Reference(Optional.of(start), text.toString()));
    }

    /** What changed for the task's own work, and what this message names; nothing for a repair, whose brief says it. */
    private Reference lines(Viewer viewer, Optional<SentWords> message)
    {
        if (!viewer.task().interactive()) {
            return Reference.NONE;
        }
        List<AttachedPage> pages = message.map(sent -> pages(viewer, NAMED, sent)).orElse(ImmutableList.of());
        Viewer asking = bringing(viewer, pages.stream());
        Set<String> seen = Sets.newHashSet();
        List<String> mine = mine(asking, seen);
        // The text of a page stands in the message. Of one that is an issue or a ticket, more is known.
        List<Entry> named = Stream.concat(pages.stream().map(AttachedPage::address).filter(address -> items.moreThanAPage(asking, address))
                        .flatMap(address -> items.called(asking, address).stream()), message.stream().flatMap(sent -> items.named(asking, sent.words()).stream()))
                .filter(name -> seen.add(lower(name))).limit(NAMES).map(name -> entry(asking.saved(), name)).filter(entry -> !entry.ref().title().isBlank())
                .collect(toImmutableList());
        named.stream().flatMap(entry -> entry.item().stream()).forEach(item -> items.save(asking, NAMED, item));
        List<String> all = Stream.concat(mine.stream(), named.stream().map(entry -> "named in this message: " + StartText.line(entry.ref()))).collect(toImmutableList());
        return all.isEmpty() ? Reference.NONE : new Reference(Optional.empty(), StartText.lines(all, message));
    }

    /**
     * The pages that the user attached to a message, each saved as a thing that opens from now on. One that is an issue or a ticket is saved as
     * that, once it is read.
     */
    private List<AttachedPage> pages(Viewer viewer, WorkLink.Kind kind, SentWords message)
    {
        List<AttachedPage> pages = AttachedPage.in(message.typed().isPresent() ? message.beside() : message.text());
        pages.stream().filter(page -> !items.moreThanAPage(viewer, page.address()))
                .forEach(page -> links.save(new WorkLink(WorkLink.task(viewer.task().id().toString()), kind, WorkLink.page(page.address()), viewer.workspaceId(), clock.instant(),
                        clip(page.title().isBlank() ? page.address() : page.title(), 200), Optional.of(page.address()))));
        return pages;
    }

    /** The user brought in what a page of theirs is, too. */
    private Viewer bringing(Viewer viewer, Stream<AttachedPage> pages)
    {
        return viewer.following(pages.flatMap(page -> items.called(viewer, page.address()).stream()).map(StartList::lower).collect(toImmutableSet()));
    }

    private Map<String, Entry> saved(Viewer viewer, Iterable<String> names)
    {
        return Maps.toMap(names, name -> entry(viewer.saved(), name));
    }

    /**
     * Reads all of them side by side, and waits for all of them together. What is late is told as it is saved.
     *
     * @param names what to read, each as whom
     */
    Map<String, Entry> read(Map<String, Viewer> names, Duration wait, BiConsumer<String, ToolActivity> steps)
    {
        Map<String, FutureTask<Entry>> reading = new LinkedHashMap<>();
        names.forEach((name, viewer) -> {
            reading.put(name, new FutureTask<>(() -> entry(viewer, name)));
            step(viewer, name, steps, STARTED, "Searching Jira ", "");
        });
        reading.values().forEach(reads::execute);
        long end = System.nanoTime() + wait.toNanos();
        ImmutableMap.Builder<String, Entry> entries = ImmutableMap.builder();
        reading.forEach((name, read) -> {
            Entry entry = finished(names.get(name), name, read, end);
            step(names.get(name), name, steps, entry.failure().isEmpty() ? COMPLETED : FAILED, entry.failure().isEmpty() ? "Read Jira " : "Couldn't read Jira ",
                    entry.failure().orElse(""));
            entries.put(name, entry);
        });
        return entries.buildOrThrow();
    }

    private Entry finished(Viewer viewer, String name, FutureTask<Entry> read, long end)
    {
        try {
            return read.get(Math.max(0, end - System.nanoTime()), NANOSECONDS);
        }
        catch (TimeoutException late) {
            Entry saved = entry(viewer.saved(), name);
            return new Entry(saved.ref(), saved.opened(), Optional.of("no answer"));
        }
        catch (ExecutionException broken) {
            throw new IllegalStateException("Could not read " + name, broken.getCause());
        }
        catch (InterruptedException stopped) {
            Thread.currentThread().interrupt();
            throw new IllegalStateException("Stopped while reading " + name, stopped);
        }
    }

    /** Jira is asked for a ticket that the user names, whatever is saved of it. */
    private void step(Viewer viewer, String name, BiConsumer<String, ToolActivity> steps, ActivityState state, String what, String summary)
    {
        if (viewer.attended() && items.kind(viewer, name).equals(WorkRef.TICKET)) {
            String key = name.substring(name.lastIndexOf('/') + 1);
            steps.accept("jira:" + key, new ToolActivity("Jira", state, summary, Optional.empty(), Optional.of(what + key)));
        }
    }

    private Entry entry(Viewer viewer, String name)
    {
        try {
            LookUp.Opened opened = items.opened(viewer, name);
            return new Entry(counted(opened.item()), Optional.of(opened), opened.item().failure());
        }
        catch (RuntimeException failure) {
            return new Entry(items.ref(viewer, new Item.Link("", name)), Optional.empty(), Optional.of(LookUp.reason(failure)));
        }
    }

    private static boolean sameItem(Entry one, Entry other)
    {
        return one.item().map(Item::key).equals(other.item().map(Item::key)) && one.item().isPresent();
    }

    /** A thing with how much was said on it and how much it links to. */
    private static WorkRef counted(Item item)
    {
        WorkRef ref = item.ref();
        if (!ImmutableSet.of(WorkRef.TICKET, WorkRef.ISSUE, WorkRef.PULL_REQUEST).contains(ref.kind())) {
            return ref;
        }
        return facts(ref, Stream.of(ref.facts(), StartText.count(item.comments().size(), "comment"), StartText.count(item.links().size(), "link")));
    }

    /** A link with the same, as far as it is saved. */
    private WorkRef counted(Viewer viewer, Item.Link link)
    {
        WorkRef ref = items.ref(viewer, link);
        // Asking for a closed thing would tell the agent to ask the user for it.
        return items.closed(viewer, link.name()).isPresent() ? ref : entry(viewer.saved(), link.name()).item().map(StartList::counted).orElse(ref);
    }

    private static WorkRef facts(WorkRef ref, Stream<String> facts)
    {
        return new WorkRef(ref.kind(), ref.name(), ref.title(), facts.filter(fact -> !fact.isEmpty()).collect(joining(" · ")), ref.state(), ref.address(), ref.workspaceId());
    }

    private WorkRef withItsRequest(Viewer viewer, AgentTask task)
    {
        Entry entry = entry(viewer.saved(), AgendaRefs.task(task.id().toString()));
        return facts(entry.ref(), Stream.concat(Stream.of(entry.ref().facts()), entry.opened().stream().flatMap(opened -> opened.links().stream())
                .filter(link -> link.how().equals(LookUp.REQUESTS)).limit(1).map(link -> items.ref(viewer, link)).map(request -> request.name() + " " + request.facts())));
    }

    private static WorkRef shownToTheUser(WorkRef ref)
    {
        return ref.facts().startsWith("private, ") ? facts(ref, Stream.of("private")) : ref;
    }

    /** Whether the message itself, or a repair's brief before it, holds the text. */
    private static boolean beside(Viewer viewer, Entry entry, List<AttachedPage> pages, Optional<SentWords> message)
    {
        return switch (entry.ref().kind()) {
            case WorkRef.TASK -> !viewer.task().interactive();
            case WorkRef.PAGE -> pages.stream().anyMatch(page -> page.address().equals(entry.ref().name()) && page.text().isPresent());
            case WorkRef.SLACK -> message.filter(sent -> sent.text().contains("<slack-messages>")).isPresent();
            default -> false;
        };
    }

    /** Why the user or the agent does without something. An older copy is better than nothing, and says that it is one. */
    private Optional<WorkRef> unread(Viewer viewer, Entry entry)
    {
        return entry.failure().map(why -> items.unread(viewer, entry.ref().name(), why)).map(ref -> {
            if (entry.opened().isEmpty()) {
                items.save(viewer, ref);
                return ref;
            }
            return facts(ref, Stream.of(ref.facts() + ", told as " + entry.item().orElseThrow().age()));
        });
    }

    /** What the task's agent could not open, and did not open since. */
    private Stream<WorkRef> stillUnread(Viewer viewer)
    {
        List<WorkLink> saved = links.from(WorkLink.task(viewer.task().id().toString()));
        return saved.reversed().stream().filter(link -> link.kind() == NOT_READ).map(link -> {
            String name = link.title().substring(0, link.title().indexOf(' '));
            return saved.stream().anyMatch(other -> other.kind() == READ && other.title().startsWith(name + " ")) ? Optional.<WorkRef>empty()
                    : Optional.of(items.unread(viewer, name, link.title().substring(name.length() + 1)));
        }).flatMap(Optional::stream);
    }

    /** What of an Epic is this task's. */
    private Stream<String> part(Viewer viewer)
    {
        return own.work(viewer).stream().flatMap(item -> item.epicId().stream().map(epic -> "this task delivers only " + AgendaRefs.work(item.id()) + "; the other work of "
                + StartText.line(items.ref(viewer, new Item.Link("", AgendaRefs.epic(epic)))) + " belongs to tasks of its own"));
    }

    /** The task's own pull request as Shifting last saved it, and those that the user linked to the task by hand. */
    private List<String> mine(Viewer viewer, Set<String> seen)
    {
        String id = viewer.task().id().toString();
        // One that was closed without merging is no longer the task's current one, and its saved link still names it.
        Optional<WorkRef> request = ownership.linkedPullRequest(viewer.task()).map(pull -> HostedItems.name(viewer, pull.repo(), true, pull.number()))
                .or(() -> items.names(viewer, links.from(WorkLink.task(id)).stream().filter(link -> link.kind() == WORKS_ON).collect(toImmutableList())).stream()
                        .reduce((_, newer) -> newer))
                .filter(name -> seen.add(lower(name))).map(name -> entry(viewer.saved(), name).ref());
        return Stream.concat(request.stream().map(ref -> "this task's pull request: " + StartText.line(ref)
                                + (ref.state().equals("merged") || ref.state().equals("closed") ? ". New work starts a new task" : "")),
                        linked.list(id).stream().map(link -> HostedItems.name(viewer, link.repo(), true, link.number())).filter(name -> seen.add(lower(name)))
                                .map(name -> "a pull request that the user linked to this task: " + StartText.line(items.ref(viewer, new Item.Link("", name)))))
                .collect(toImmutableList());
    }

    private static String lower(String name)
    {
        return name.toLowerCase(Locale.ROOT);
    }
}
