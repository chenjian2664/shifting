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

import com.google.common.cache.Cache;
import com.google.common.cache.CacheBuilder;
import com.google.common.collect.ImmutableList;
import com.google.common.collect.ImmutableMap;
import com.google.common.collect.ImmutableSet;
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
import io.github.shiftinglabs.shifting.app.agent.LookUpTools;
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
import java.time.Instant;
import java.util.ArrayList;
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
import java.util.function.BiFunction;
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
import static io.github.shiftinglabs.shifting.core.domain.WorkLink.Kind.READ;
import static io.github.shiftinglabs.shifting.core.domain.WorkLink.Kind.READ_COMMENTS;
import static io.github.shiftinglabs.shifting.core.domain.WorkLink.Kind.WORKS_ON;
import static java.util.Comparator.naturalOrder;
import static java.util.Objects.requireNonNull;
import static java.util.concurrent.TimeUnit.NANOSECONDS;
import static java.util.stream.Collectors.joining;
import static java.util.stream.Collectors.partitioningBy;

/**
 * What an agent reads before a message: what its work started from, with the text, what that links to, earlier work on it and what could not
 * be read. A conversation gets the list once, and again after it was shortened. In between, a message brings a line for the task's own pull
 * request, one for each of its tickets that has new comments, and one for each thing the message names. None of it counts as the user's words.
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
    /** Only a mention: what a task's agent opened, who else opened the thing, and the tasks where the user named it. */
    private static final Set<String> ASIDE = ImmutableSet.of(LookUp.OPENED, LookUp.READ_IN, LookUp.NAMED_IN);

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
    private final LookUpTools viewers;
    private final HeldSources held;
    private final Executor reads;
    private final Clock clock;
    /**
     * What users added to turns that could still publish by themselves. Something private that it names opens, and is saved, only in the next one. A
     * restart in between loses no more than that the user named it.
     */
    private final Cache<TaskId, List<SentWords>> waiting = CacheBuilder.newBuilder().maximumSize(100).build();

    StartList(LookUp items, OwnItems own, WorkOrigins origins, PrivateItems gate, TaskRequests requests, AgentTaskStore tasks, AgentTurnStore turns,
            TaskPullRequestOwnership ownership, TaskPullRequestLinkStore linked, WorkLinkStore links, LookUpTools viewers, HeldSources held,
            @Qualifier(IO_EXECUTOR) Executor reads, Clock clock)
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
        this.held = requireNonNull(held, "held is null");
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
     * An earlier task on the same thing.
     *
     * @param item empty when this task may know no more of it than its name
     * @param ref with the pull request that came of it
     * @param answer what its agent answered last
     */
    record Earlier(Optional<Item> item, WorkRef ref, Optional<String> answer) {}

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
            // What the user attached to any message is theirs to open, also after a restart.
            Viewer viewer = viewer(task, said.stream().map(TaskRequests.Request::message));
            Optional<SentWords> message = isSplit(turn) ? Optional.empty()
                    : said.stream().filter(request -> request.turnId().equals(turn.id().toString())).map(TaskRequests.Request::message).findFirst();
            // Before this message brings along anything new to the task.
            List<String> news = message.isEmpty() ? ImmutableList.of() : news(viewer, turn, all, said);
            boolean held = task.sessionReference().isPresent()
                    && ReviewTurnInputResolver.stillInConversation(all, previous -> previous.start().isPresent()).isPresent();
            if (gate.closed(task)) {
                Optional.ofNullable(waiting.asMap().remove(task.id())).orElse(ImmutableList.of()).forEach(added -> lines(viewer, Optional.of(added), ImmutableList.of()));
            }
            return (held ? Optional.<Reference>empty() : list(viewer, all, said, message, news, steps)).orElseGet(() -> lines(viewer, message, news));
        }
        catch (RuntimeException failure) {
            log.warn("What the work of task {} started from is not told", task.id(), failure);
            return Reference.NONE;
        }
    }

    /**
     * Saves what the user brings along with a message into a running turn, as for one that starts a turn. Its agent gets the message alone, and
     * opens with look_up what that names.
     */
    public void added(AgentTask task, SentWords message)
    {
        lines(viewer(task, Stream.of(message)), Optional.of(message), ImmutableList.of());
        if (!gate.closed(task)) {
            waiting.asMap().merge(task.id(), ImmutableList.of(message), (before, more) -> ImmutableList.<SentWords>builder().addAll(before).addAll(more).build());
        }
    }

    private Viewer viewer(AgentTask task, Stream<SentWords> messages)
    {
        Viewer viewer = viewers.viewer(task.id());
        return items.bringing(viewer, messages.flatMap(message -> attached(viewer, message).stream()));
    }

    /** Another agent wrote the request of a split, so nothing in it is the user's. */
    private static boolean isSplit(AgentTurn turn)
    {
        return turn.idempotencyKey().startsWith("related-work:");
    }

    /** The whole list; empty when the work began with the user's words alone. What a later message names is no reason for one: that gets a line. */
    private Optional<Reference> list(Viewer asking, List<AgentTurn> all, List<TaskRequests.Request> said, Optional<SentWords> message, List<String> news,
            BiConsumer<String, ToolActivity> steps)
    {
        // The message can have waited for long before this, and what was said on a ticket meanwhile stands in the texts below.
        Instant began = clock.instant();
        // Once in the life of a task, what it starts with is read anew. After that no turn waits for anybody.
        boolean first = all.stream().allMatch(turn -> turn.providerTurnReference().isEmpty());
        boolean again = all.stream().anyMatch(turn -> turn.start().isPresent());
        List<AttachedPage> pages = said.isEmpty() || isSplit(all.getFirst()) ? ImmutableList.of() : pages(asking, CAME_FROM, said.getFirst().message());
        List<AttachedPage> later = said.stream().skip(1).flatMap(request -> pages(asking, NAMED, request.message()).stream()).collect(toImmutableList());

        String self = WorkLink.task(asking.task().id().toString());
        Map<Boolean, List<WorkLink>> back = origins.of(self, Optional.empty()).stream().filter(link -> link.workspaceId().equals(asking.workspaceId()))
                .collect(partitioningBy(link -> link.from().equals(self)));
        List<String> further = items.names(asking, back.get(false));
        Map<String, Viewer> came = cameFrom(asking, items.names(asking, back.get(true)), pages, further);
        Set<String> now = message.stream().flatMap(sent -> named(asking, sent)).collect(toImmutableSet());
        // What was named before counts when the conversation does not hold it, and never takes the place of what this message names.
        List<String> words = Stream.concat(now.stream(), first || again ? namedBefore(asking, said, later, message) : Stream.of())
                .filter(name -> !came.containsKey(name)).distinct().limit(NAMES).collect(toImmutableList());
        Map<String, Viewer> names = new LinkedHashMap<>(came);
        words.forEach(name -> names.put(name, asking));
        Map<String, Entry> read = first ? read(names, READS, steps) : saved(asking, names.keySet());
        List<Entry> from = came.keySet().stream().map(read::get).collect(toImmutableList());
        List<Entry> named = words.stream().map(read::get).filter(entry -> from.stream().noneMatch(other -> sameItem(other, entry))).collect(toImmutableList());
        named.stream().flatMap(entry -> entry.item().stream()).forEach(item -> items.save(asking, NAMED, item));
        Set<String> attached = pages.stream().flatMap(page -> items.called(asking, page.address()).stream()).collect(toImmutableSet());
        from.stream().flatMap(entry -> entry.item().stream()).filter(item -> attached.contains(item.name())).forEach(item -> items.save(asking, CAME_FROM, item));

        List<Entry> told = told(from, named, now.stream().filter(read::containsKey).map(read::get).collect(toImmutableSet()));
        List<WorkRef> unread = (first ? Stream.concat(from.stream(), named.stream()).flatMap(entry -> unread(asking, entry).stream())
                : stillUnread(asking).filter(ref -> told.stream().noneMatch(entry -> entry.ref().name().equalsIgnoreCase(ref.name())))).collect(toImmutableList());
        if (unread.isEmpty() && (first || again ? told.isEmpty() : told.stream().noneMatch(from::contains))) {
            return Optional.empty();
        }
        Set<String> seen = Sets.newHashSet(LookUp.same(AgendaRefs.task(asking.task().id().toString())));
        Stream.concat(from.stream(), named.stream()).forEach(entry -> seen.add(LookUp.same(entry.ref().name())));
        List<String> mine = Stream.of(part(asking), mine(asking, seen).stream(), news.stream()).flatMap(each -> each).collect(toImmutableList());
        List<Item.Link> around = told.stream().flatMap(entry -> entry.opened().stream()).flatMap(opened -> opened.links().stream())
                .filter(link -> !ASIDE.contains(link.how()) && seen.add(LookUp.same(link.name()))).collect(toImmutableList());
        List<Item.Link> linksTo = around.stream().filter(link -> AgendaRefs.kind(link.name()) != AgendaRefs.Kind.TASK).collect(toImmutableList());
        List<WorkRef> shown = linksTo.stream().filter(link -> items.called(asking, link.name()).isPresent()).limit(LINKS).map(link -> counted(asking, link))
                .collect(toImmutableList());
        List<Item.Link> others = around.stream().filter(link -> AgendaRefs.kind(link.name()) == AgendaRefs.Kind.TASK).collect(toImmutableList());
        // Who worked on what this work came from is told before anything else that went on from it, such as a split, and before what the user only named.
        Set<String> workers = from.stream().flatMap(entry -> entry.opened().stream()).flatMap(opened -> opened.links().stream())
                .filter(link -> link.how().equals(LookUp.WORKED)).map(Item.Link::name).collect(toImmutableSet());
        List<Earlier> earlier = others.stream().flatMap(link -> tasks.find(TaskId.valueOf(AgendaRefs.id(link.name()))).stream())
                .sorted(Comparator.comparing((AgentTask task) -> !workers.contains(AgendaRefs.task(task.id().toString())))
                        .thenComparing(Comparator.comparing(AgentTask::createdAt).reversed()))
                .limit(EARLIER).map(task -> earlier(asking, task)).collect(toImmutableList());
        // The next round goes on from what was asked and answered last, and a public pull request does not say why it was made so. A repair has its
        // brief, and work that came from one of these tasks has its words already.
        Optional<Earlier> last = !asking.task().interactive() || from.stream().anyMatch(entry -> workers.contains(entry.ref().name())) ? Optional.empty()
                : earlier.stream().filter(task -> workers.contains(task.ref().name()) && task.item().filter(item -> !item.text().isBlank()).isPresent()).findFirst();
        TurnStart start = new TurnStart(told.stream().map(Entry::ref).collect(toImmutableList()), shown.stream().map(StartList::shownToTheUser).collect(toImmutableList()),
                linksTo.size() - shown.size(), earlier.stream().map(Earlier::ref).map(StartList::shownToTheUser).collect(toImmutableList()), unread, again);
        long beyond = Stream.concat(from.stream(), named.stream()).filter(entry -> !entry.ref().title().isBlank()).count() - told.size()
                + further.stream().filter(name -> !read.containsKey(name)).count();
        StartText text = new StartText(message)
                .started("Started from", told.stream().filter(from::contains))
                .started("The user named", told.stream().filter(named::contains))
                .section("Not listed here", beyond == 0 ? Stream.of()
                        : Stream.of(StartText.count((int) beyond, "more thing") + " that the work came from or the user named, with look_up without an item"))
                .links(shown, start.more(), told.stream().flatMap(entry -> entry.opened().stream()).mapToInt(LookUp.Opened::left).sum());
        told.stream().filter(entry -> !first || !beside(asking, entry, pages, message)).flatMap(entry -> entry.item().stream()).forEach(text::text);
        boolean whole = last.flatMap(Earlier::item).filter(text::asked).isPresent();
        text.earlier(earlier, whole ? last : Optional.empty(), others.size() - earlier.size()).unread(unread, UNREAD).section("Where the work stands", mine.stream());
        // An answer, and a request that an agent wrote, may retell what that task read, so what this one writes from now on goes no further than that.
        earlier.stream().filter(task -> task.answer().isPresent() || last.equals(Optional.of(task))).flatMap(task -> task.item().stream())
                .forEach(item -> items.save(asking, READ, item));
        // So may what the tasks before this one left, and they may be deleted.
        told.stream().filter(from::contains).flatMap(entry -> entry.item().stream()).forEach(item -> items.tell(asking, item));
        told.stream().flatMap(entry -> entry.item().stream()).forEach(item -> items.toldComments(asking, item, began));
        held.tell(asking.task(), held.sources(asking.task()));
        return Optional.of(new Reference(Optional.of(start), text.toString()));
    }

    /** What the work came from, by name, each with how it is read. What the work itself came from comes before what that came from. */
    private Map<String, Viewer> cameFrom(Viewer asking, List<String> direct, List<AttachedPage> pages, List<String> further)
    {
        Map<String, Viewer> came = new LinkedHashMap<>();
        // A start from a ticket has just read it, and holds it until this turn has begun.
        direct.forEach(name -> came.put(name, asking.unattended()));
        // An issue or a ticket has a work item beside it, which alone holds the user's own text and the Epic.
        own.work(asking).filter(OwnItems::saysMore).map(item -> AgendaRefs.work(item.id())).ifPresent(name -> came.putIfAbsent(name, asking));
        pages.stream().flatMap(page -> items.called(asking, page.address()).stream()).forEach(name -> came.putIfAbsent(name, asking));
        // A cherry-pick can have brought over twenty pull requests, and each that is read here asks the host.
        further.stream().limit(FROM).forEach(name -> came.putIfAbsent(name, asking.unattended()));
        return came;
    }

    /** What the list tells, the origins first. What this message names always stands in it, however much there is besides. */
    private static List<Entry> told(List<Entry> from, List<Entry> named, Set<Entry> now)
    {
        List<Entry> told = new ArrayList<>();
        Stream.concat(from.stream(), named.stream()).filter(entry -> !entry.ref().title().isBlank()).filter(entry -> told.size() < FROM || now.contains(entry))
                .forEach(told::add);
        return ImmutableList.copyOf(told);
    }

    /** What changed for the task's own work and on its tickets, and what this message names; nothing for a repair, whose brief says it. */
    private Reference lines(Viewer asking, Optional<SentWords> message, List<String> news)
    {
        if (!asking.task().interactive()) {
            return Reference.NONE;
        }
        message.ifPresent(sent -> pages(asking, NAMED, sent));
        Set<String> seen = Sets.newHashSet();
        List<String> mine = mine(asking, seen);
        List<Entry> named = message.stream().flatMap(sent -> named(asking, sent)).filter(name -> seen.add(lower(name))).limit(NAMES)
                .map(name -> alone(asking, name)).filter(entry -> !entry.ref().title().isBlank()).collect(toImmutableList());
        named.stream().flatMap(entry -> entry.item().stream()).forEach(item -> items.save(asking, NAMED, item));
        List<String> all = Stream.of(mine.stream(), news.stream(), named.stream().map(entry -> "named in this message: " + StartText.line(entry.ref())))
                .flatMap(each -> each).collect(toImmutableList());
        return all.isEmpty() ? Reference.NONE : new Reference(Optional.empty(), StartText.lines(all, message));
    }

    /**
     * The tickets that the task came from, read or was given by name, each with how many comments by others are new to it: those that Shifting first
     * read between the user's last message that reached the agent and this one, after the task had the ticket and was last told its comments. So each
     * comment is told once, however late it was read. One that comes while this message waits to be sent is told with the next.
     */
    private List<String> news(Viewer viewer, AgentTurn turn, List<AgentTurn> all, List<TaskRequests.Request> said)
    {
        Optional<Instant> last = all.stream().filter(earlier -> earlier.providerTurnReference().isPresent() && startedByUser(earlier, said)).map(AgentTurn::createdAt)
                .max(naturalOrder());
        if (last.isEmpty()) {
            return ImmutableList.of();
        }
        String key = WorkLink.task(viewer.task().id().toString());
        List<WorkLink> saved = links.from(key);
        Map<String, Instant> known = saved.stream().filter(link -> link.kind() == READ_COMMENTS).collect(toImmutableMap(WorkLink::to, WorkLink::at));
        Map<String, WorkLink> tickets = new LinkedHashMap<>();
        Stream.concat(origins.of(key, Optional.empty()).stream().filter(link -> link.workspaceId().equals(viewer.workspaceId())),
                        saved.stream().filter(link -> link.kind() == NAMED || link.kind() == READ))
                .filter(link -> link.to().startsWith("JIRA:"))
                .forEach(link -> tickets.merge(link.to(), link, (one, other) -> other.at().isBefore(one.at()) ? other : one));
        ImmutableList.Builder<String> news = ImmutableList.builder();
        tickets.values().forEach(link -> {
            Instant since = Stream.of(last.orElseThrow(), link.at(), known.getOrDefault(link.to(), link.at())).max(naturalOrder()).orElseThrow();
            items.names(viewer, ImmutableList.of(link)).forEach(name -> {
                int count = items.commentsReadBetween(viewer, name, since, turn.createdAt());
                if (count > 0) {
                    // Its agent may have opened the ticket a moment ago, and that copy has none of them.
                    items.forget(viewer, name);
                    news.add(name + " has " + StartText.count(count, "new comment"));
                }
            });
        });
        return news.build();
    }

    /** Whether a message of the user's started the turn. What they add to a running one brings no news with it. */
    private static boolean startedByUser(AgentTurn turn, List<TaskRequests.Request> said)
    {
        return said.stream().anyMatch(request -> request.turnId().equals(turn.id().toString()) && turn.startedAt().filter(started -> !request.at().isAfter(started)).isPresent());
    }

    /** What a message names. The text of a page stands in the message. Of one that is an issue or a ticket, more is known. */
    private Stream<String> named(Viewer viewer, SentWords message)
    {
        return Stream.concat(attached(viewer, message).stream().map(AttachedPage::address).filter(address -> items.moreThanAPage(viewer, address))
                .flatMap(address -> items.called(viewer, address).stream()), items.named(viewer, message.words()).stream());
    }

    /**
     * What the messages so far name, with every page of theirs but those of this message.
     *
     * @param pages those attached to any message after the first
     */
    private Stream<String> namedBefore(Viewer viewer, List<TaskRequests.Request> said, List<AttachedPage> pages, Optional<SentWords> message)
    {
        List<AttachedPage> here = message.map(sent -> attached(viewer, sent)).orElse(ImmutableList.of());
        return Stream.concat(pages.stream().filter(page -> !here.contains(page)).flatMap(page -> items.called(viewer, page.address()).stream()),
                said.stream().flatMap(request -> items.named(viewer, request.message().words()).stream()));
    }

    /**
     * The pages beside the user's words. Of one that not everyone reads only the address may have come along, and in a turn that can publish by itself
     * it stays that: once it was saved, the task would count as given something private.
     */
    private List<AttachedPage> attached(Viewer viewer, SentWords message)
    {
        return AttachedPage.attached(message).stream().filter(page -> page.hasText() || viewer.gate().closed(viewer.task()) || items.moreThanAPage(viewer, page.address())
                || viewer.gate().publicPage(page.address(), clock.instant())).collect(toImmutableList());
    }

    /**
     * The pages that the user attached to a message, each saved as a thing that opens from now on. One that is an issue or a ticket is saved as
     * that, once it is read.
     */
    private List<AttachedPage> pages(Viewer viewer, WorkLink.Kind kind, SentWords message)
    {
        List<AttachedPage> pages = attached(viewer, message);
        pages.stream().filter(page -> page.address().startsWith("http") && !items.moreThanAPage(viewer, page.address()))
                .forEach(page -> links.save(new WorkLink(WorkLink.task(viewer.task().id().toString()), kind, WorkLink.page(page.address()), viewer.workspaceId(), clock.instant(),
                        clip(page.title().isBlank() ? page.address() : page.title(), 200), Optional.of(page.address()))));
        return pages;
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
        return entry(viewer, name, items::opened);
    }

    /** One of which only a line is told, so its links are of no use, and to find them takes a while. */
    private Entry alone(Viewer viewer, String name)
    {
        return entry(viewer.saved(), name, items::alone);
    }

    private Entry entry(Viewer viewer, String name, BiFunction<Viewer, String, LookUp.Opened> read)
    {
        try {
            // Slack answers through the desktop's window or not at all, and no turn waits for that.
            LookUp.Opened opened = read.apply(items.kind(viewer, name).equals(WorkRef.SLACK) ? viewer.saved() : viewer, name);
            return new Entry(counted(opened.item()), Optional.of(opened), opened.item().failure());
        }
        catch (RuntimeException failure) {
            return new Entry(items.ref(viewer, new Item.Link("", name)), Optional.empty(),
                    Optional.of(LookUp.reason(failure)).filter(why -> !why.equals(SlackMessages.NOT_ASKED)));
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
        return items.closed(viewer, link.name()).isPresent() ? items.ref(viewer, link) : alone(viewer, link.name()).item().map(StartList::counted)
                .orElseGet(() -> items.ref(viewer, link));
    }

    /** What is saved of a thing, when the task may know more than its name. Asking for a closed one would tell the agent to ask the user for it. */
    private Optional<LookUp.Opened> known(Viewer viewer, String name)
    {
        return items.closed(viewer, name).isPresent() ? Optional.empty() : entry(viewer.saved(), name).opened();
    }

    private static WorkRef facts(WorkRef ref, Stream<String> facts)
    {
        return new WorkRef(ref.kind(), ref.name(), ref.title(), facts.filter(fact -> !fact.isEmpty()).collect(joining(" · ")), ref.state(), ref.address(), ref.workspaceId());
    }

    private Earlier earlier(Viewer viewer, AgentTask task)
    {
        String name = AgendaRefs.task(task.id().toString());
        Optional<LookUp.Opened> known = known(viewer, name);
        WorkRef ref = known.map(opened -> opened.item().ref()).orElseGet(() -> items.ref(viewer, new Item.Link("", name)));
        Stream<String> request = known.stream().flatMap(opened -> opened.links().stream()).filter(link -> link.how().equals(LookUp.REQUESTS)).limit(1)
                .map(link -> items.ref(viewer, link)).map(pull -> pull.name() + " " + pull.facts());
        return new Earlier(known.map(LookUp.Opened::item), facts(ref, Stream.concat(Stream.of(ref.facts()), request)), known.flatMap(_ -> own.answer(task)));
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

    /** What the task's agent could not open, and did not open since, the newest first. */
    private Stream<WorkRef> stillUnread(Viewer viewer)
    {
        return WorkRefs.stillUnread(links.from(WorkLink.task(viewer.task().id().toString()))).reversed().stream()
                .map(link -> items.unread(viewer, WorkRefs.name(link), WorkRefs.unread(link).facts()));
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
        // The one that merging and editing go to, then the saved ones, the newest first. One that was closed without merging is only among these.
        List<String> pulls = Stream.concat(ownership.linkedPullRequest(viewer.task()).map(pull -> HostedItems.name(viewer, pull.repo(), true, pull.number())).stream(),
                items.names(viewer, links.from(WorkLink.task(id)).stream().filter(link -> link.kind() == WORKS_ON).collect(toImmutableList())).reversed().stream())
                .collect(toImmutableList());
        // After the first has merged, the agent may open another on a branch of its own. The work goes on in that one.
        Optional<WorkRef> request = pulls.stream().filter(name -> items.line(viewer, name).filter(pull -> !ended(pull)).isPresent()).findFirst()
                .or(() -> pulls.stream().findFirst())
                .filter(name -> seen.add(lower(name))).map(name -> alone(viewer, name).ref());
        return Stream.concat(request.stream().map(ref -> "this task's pull request: " + StartText.line(ref) + (ended(ref) ? ". New work starts a new task" : "")),
                        linked.list(id).stream().map(link -> HostedItems.name(viewer, link.repo(), true, link.number())).filter(name -> seen.add(lower(name)))
                                .map(name -> "a pull request that the user linked to this task: " + StartText.line(items.ref(viewer, new Item.Link("", name)))))
                .collect(toImmutableList());
    }

    private static boolean ended(WorkRef pull)
    {
        return pull.state().equals("merged") || pull.state().equals("closed");
    }

    private static String lower(String name)
    {
        return name.toLowerCase(Locale.ROOT);
    }
}
