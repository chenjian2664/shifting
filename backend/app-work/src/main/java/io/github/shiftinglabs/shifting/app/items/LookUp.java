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

import com.google.common.base.Splitter;
import com.google.common.cache.Cache;
import com.google.common.cache.CacheBuilder;
import com.google.common.cache.CacheLoader;
import com.google.common.cache.LoadingCache;
import com.google.common.collect.ImmutableList;
import com.google.common.collect.ListMultimap;
import com.google.common.collect.Multimaps;
import com.google.common.collect.Sets;
import io.github.shiftinglabs.shifting.agent.core.TaskId;
import io.github.shiftinglabs.shifting.agent.spi.LookUpBridge.Part;
import io.github.shiftinglabs.shifting.app.agenda.AgendaRefs;
import io.github.shiftinglabs.shifting.app.service.epic.EpicSources;
import io.github.shiftinglabs.shifting.core.domain.WorkLink;
import io.github.shiftinglabs.shifting.core.hosting.HostingInstance;
import io.github.shiftinglabs.shifting.core.hosting.HostingRepository;
import io.github.shiftinglabs.shifting.core.hosting.HostingTarget;
import io.github.shiftinglabs.shifting.core.store.HostingIdentityStore;
import io.github.shiftinglabs.shifting.core.store.WorkLinkStore;
import org.springframework.stereotype.Component;

import java.time.Clock;
import java.time.Duration;
import java.util.List;
import java.util.Locale;
import java.util.Optional;
import java.util.Set;
import java.util.stream.Stream;

import static com.google.common.base.Preconditions.checkArgument;
import static com.google.common.collect.ImmutableList.toImmutableList;
import static com.google.common.collect.ImmutableSet.toImmutableSet;
import static io.github.shiftinglabs.shifting.app.items.ItemText.fenced;
import static io.github.shiftinglabs.shifting.app.items.ItemText.quoted;
import static io.github.shiftinglabs.shifting.app.items.ItemText.visible;
import static io.github.shiftinglabs.shifting.app.utils.ContextText.clip;
import static io.github.shiftinglabs.shifting.app.utils.ContextText.cut;
import static io.github.shiftinglabs.shifting.app.utils.ContextText.ellipsize;
import static io.github.shiftinglabs.shifting.core.domain.WorkLink.Kind.CAME_FROM;
import static io.github.shiftinglabs.shifting.core.domain.WorkLink.Kind.READ;
import static io.github.shiftinglabs.shifting.core.domain.WorkLink.Kind.WORKS_ON;
import static java.util.Objects.requireNonNull;
import static java.util.stream.Collectors.joining;

/** Opens one thing a task's work touches and says what it links to, both ways as far as something is saved. */
@Component
public class LookUp
{
    // An answer stays under 12,000 characters: its first line, what stands before the text, then this much of it.
    private static final int ABOUT = 300;
    private static final int HEAD = 2500;
    private static final int PAGE = 8500;
    private static final int LINKS = 20;
    /** How many links of one kind stand before the text. */
    private static final int FEW = 5;
    private static final String TEXT_NAMES = "Its text names";
    private static final String COMMENTS_NAME = "Its comments name";
    static final String NAMED_BY = "Pull requests that name it";
    private static final String WENT_ON = "Went on in";
    private static final Set<AgendaRefs.Kind> OWN = Sets.immutableEnumSet(AgendaRefs.Kind.TASK, AgendaRefs.Kind.WORK, AgendaRefs.Kind.EPIC);

    private final List<ItemReader> readers;
    private final HostedItems hosted;
    private final WorkOrigins origins;
    private final WorkLinkStore links;
    private final HostingIdentityStore identities;
    private final Clock clock;
    // The next part of a long text goes on with the same text.
    private final Cache<Key, Item> recent = CacheBuilder.newBuilder().maximumSize(50).expireAfterWrite(Duration.ofMinutes(2)).build();
    private final Cache<Key, String> files = CacheBuilder.newBuilder().maximumSize(5).expireAfterWrite(Duration.ofMinutes(10)).build();
    // A private thing that opened leads on to what it links. After a restart the agent opens that thing again.
    private final LoadingCache<TaskId, Set<String>> reached = CacheBuilder.newBuilder().maximumSize(100).build(CacheLoader.from(() -> Sets.newConcurrentHashSet()));

    private record Key(TaskId task, boolean attended, String name) {}

    private record Found(ItemReader reader, String name) {}

    /**
     * What an item links to, each once and the most telling first.
     *
     * @param left how many more there are of which the task may not know
     */
    private record Links(List<Item.Link> shown, int left) {}

    LookUp(List<ItemReader> readers, HostedItems hosted, WorkOrigins origins, WorkLinkStore links, HostingIdentityStore identities, Clock clock)
    {
        this.readers = ImmutableList.copyOf(readers);
        this.hosted = requireNonNull(hosted, "hosted is null");
        this.origins = requireNonNull(origins, "origins is null");
        this.links = requireNonNull(links, "links is null");
        this.identities = requireNonNull(identities, "identities is null");
        this.clock = requireNonNull(clock, "clock is null");
    }

    /**
     * One part of a thing, by the name the agent found.
     *
     * @param asked empty for the task itself, whose links are its own list
     */
    public String open(Viewer asking, Optional<String> asked, Optional<Part> part, Optional<String> file, int offset)
    {
        String task = WorkLink.task(asking.task().id().toString());
        Viewer viewer = asking.following(reached.getUnchecked(asking.task().id()));
        String wanted = asked.map(String::strip).orElseGet(() -> AgendaRefs.task(asking.task().id().toString()));
        Part shown = part.orElse(asked.isEmpty() ? Part.LINKS : Part.TEXT);
        try {
            Found found = find(viewer, wanted).orElseThrow(() -> new ItemUnavailableException("nothing Shifting can open goes by that name"));
            Item item = item(viewer, found, shown == Part.TEXT && offset == 0);
            if (!item.key().equals(task)) {
                links.save(new WorkLink(task, READ, item.key(), viewer.workspaceId(), clock.instant(), clip(item.name() + " " + item.title(), 200), Optional.empty()));
            }
            Links linked = links(viewer, item, item.key().equals(task));
            return item.name() + " " + quoted(item.title()) + " · " + ellipsize(item.about(), ABOUT) + " · " + item.age() + "\n" + switch (shown) {
                case TEXT -> (offset == 0 ? head(viewer, item, linked) : "") + page("Text", item.text(), offset);
                case COMMENTS -> page("Comments, newest first", String.join("\n\n", item.comments()), offset);
                case LINKS -> list(viewer, linked, offset);
                case FILE -> file.map(id -> file(viewer, found.reader(), item, id, offset))
                        .orElseGet(() -> page("Files, of which part=file with file=<id> reads one", String.join("\n", item.files()), offset));
            };
        }
        catch (ItemUnavailableException unavailable) {
            return clip(wanted, 300) + " could not be read: " + unavailable.getMessage();
        }
    }

    /** What a name of a pull or merge request says; empty for any other name. */
    public Optional<AgendaRefs.Numbered> request(Viewer viewer, String asked)
    {
        return hosted.request(viewer, asked.strip());
    }

    /** A repository on the task's own host, to be asked through its workspace's account. It throws, for {@link #reason}, when the task may not read there. */
    public HostingTarget target(Viewer viewer, String path)
    {
        return hosted.target(viewer.following(reached.getUnchecked(viewer.task().id())), path, path);
    }

    /** Why something could not be read, in words that are safe to show. */
    public static String reason(RuntimeException failure)
    {
        return ItemUnavailableException.reason(failure);
    }

    /** Saved things by their usual names or refs, each in one line, as far as the task may know of them. */
    public List<String> lines(Viewer viewer, List<String> names, int limit)
    {
        return names.stream().flatMap(name -> line(viewer, name).stream()).distinct().limit(limit).collect(toImmutableList());
    }

    /**
     * Who opens a name, and its usual form.
     *
     * @throws ItemUnavailableException when the name does not say which thing is meant
     */
    private Optional<Found> find(Viewer viewer, String asked)
    {
        return readers.stream().flatMap(reader -> reader.name(viewer, asked).map(name -> new Found(reader, name)).stream()).findFirst();
    }

    private Item item(Viewer viewer, Found found, boolean again)
    {
        Key key = new Key(viewer.task().id(), viewer.attended(), found.name());
        Optional<Item> kept = Optional.ofNullable(again ? null : recent.getIfPresent(key));
        if (kept.isPresent()) {
            return kept.orElseThrow().again();
        }
        Item item = found.reader().read(viewer, found.name());
        recent.put(key, item);
        return item;
    }

    private String file(Viewer viewer, ItemReader reader, Item item, String id, int offset)
    {
        Key key = new Key(viewer.task().id(), viewer.attended(), item.name() + " " + id);
        String text = files.getIfPresent(key);
        if (text == null) {
            try {
                text = reader.file(viewer, item, id);
            }
            catch (RuntimeException failure) {
                // What Shifting itself refuses says how to go on. An address may hold a key.
                return "File " + id + " could not be read: " + (failure instanceof IllegalArgumentException refused && !refused.getMessage().contains("://") ? refused.getMessage()
                        : ItemUnavailableException.reason(failure));
            }
            files.put(key, text);
        }
        return page("File " + id, text, offset);
    }

    /** What stands before the text: who wrote it, what else there is, and the first links of each kind. */
    private String head(Viewer viewer, Item item, Links linked)
    {
        String more = Stream.of(count(item.comments(), "comments"), count(item.files(), "files"), count(linked.shown(), "links")).filter(line -> !line.isEmpty())
                .collect(joining(" · "));
        ListMultimap<String, Item.Link> kinds = Multimaps.index(linked.shown(), Item.Link::how);
        Stream<String> first = kinds.keySet().stream().map(how -> how + ": " + kinds.get(how).stream().limit(FEW).map(link -> told(viewer, link)).collect(joining("; "))
                + (kinds.get(how).size() > FEW ? "; and " + (kinds.get(how).size() - FEW) + " more" : ""));
        String head = Stream.of(item.facts().stream(), Stream.of(more), first).flatMap(each -> each).filter(line -> !line.isBlank()).collect(joining("\n"));
        return Stream.of(ellipsize(head, HEAD), left(linked)).filter(line -> !line.isEmpty()).map(line -> line + "\n").collect(joining());
    }

    private static String count(List<?> all, String what)
    {
        return all.isEmpty() ? "" : all.size() + " " + (all.size() == 1 ? what.substring(0, what.length() - 1) : what) + " with part=" + (what.equals("files") ? "file" : what);
    }

    private static String left(Links linked)
    {
        return linked.left() == 0 ? "" : "Links left out because they may be private or belong to another repository: " + linked.left();
    }

    private String list(Viewer viewer, Links linked, int offset)
    {
        List<Item.Link> all = linked.shown();
        if (all.isEmpty()) {
            return "It links to nothing that Shifting knows. " + left(linked);
        }
        checkArgument(offset < all.size(), "offset is past the last link");
        int end = Math.min(all.size(), offset + LINKS);
        return "Links " + (offset + 1) + "–" + end + " of " + all.size() + (end < all.size() ? ", more with offset=" + end : "") + ":\n"
                + all.subList(offset, end).stream().map(link -> link.how() + ": " + told(viewer, link) + "\n").collect(joining()) + left(linked);
    }

    /** How a thing stands in a list: with its title and state, as just told or as saved, with why it is closed, or by its name alone. */
    private String told(Viewer viewer, Item.Link link)
    {
        String name = link.name();
        // The site of a private ticket is no more known in public than its title.
        String bare = name.contains("/browse/") ? name.substring(name.lastIndexOf('/') + 1) : name;
        return link.line().map(line -> name + " " + line).or(() -> line(viewer, name)).orElseGet(() -> closed(viewer, name).map(why -> bare + " · " + why).orElse(name));
    }

    /** Its name, title and state; empty when the task may not know of it, or nothing is saved. */
    private Optional<String> line(Viewer viewer, String asked)
    {
        return found(viewer, asked).filter(found -> found.reader().closed(viewer, found.name()).isEmpty())
                .flatMap(found -> found.reader().line(viewer, found.name()).map(line -> found.name() + " " + line));
    }

    private Optional<String> closed(Viewer viewer, String asked)
    {
        return found(viewer, asked).flatMap(found -> found.reader().closed(viewer, found.name()));
    }

    private Optional<Found> found(Viewer viewer, String asked)
    {
        try {
            return find(viewer, asked);
        }
        catch (ItemUnavailableException unclear) {
            return Optional.empty();
        }
    }

    /**
     * What came before it, who made it, what its service says, what was made from it, what a task's agent opened, and what its text and its
     * comments name. A thing the task may not know of is left out, unless what the agent reads names it anyway.
     */
    private Links links(Viewer viewer, Item item, boolean own)
    {
        boolean request = WorkLink.repositoryId(item.key()).isPresent();
        // What a pull request came from is what its tasks came from. A task knows its own start, also one in another repository.
        Stream<Item.Link> before = Stream.concat(Stream.of(item.key()), request ? item.tasks().stream().map(WorkLink::task) : Stream.of())
                .flatMap(key -> origins.of(key, Optional.of(item.key())).stream()).filter(link -> own || link.workspaceId().equals(viewer.workspaceId()))
                .filter(link -> !item.tasks().contains(WorkLink.taskId(link.to()).orElse(""))).map(link -> new Item.Link("Came from", name(viewer, link.to(), link.title())));
        Stream<Item.Link> by = item.tasks().stream().map(task -> new Item.Link("Worked on in", AgendaRefs.task(task)));
        List<WorkLink> saved = links.from(item.key());
        Stream<Item.Link> made = saved.stream().filter(link -> link.kind() == WORKS_ON).map(link -> new Item.Link("Pull requests", name(viewer, link.to(), link.title())));
        Stream<Item.Link> opened = saved.stream().filter(link -> link.kind() == READ).map(link -> new Item.Link("Read", name(viewer, link.to(), link.title())));
        Stream<Item.Link> after = links.to(item.key()).stream().filter(link -> link.kind() == CAME_FROM && !item.tasks().contains(WorkLink.taskId(link.from()).orElse("")))
                .map(link -> new Item.Link(WENT_ON, name(viewer, link.from(), "")));
        List<String> text = names(viewer, String.join("\n", item.title(), String.join("\n", item.facts()), item.text()), item.home());
        List<String> comments = names(viewer, String.join("\n", item.comments()), item.home());
        // Neither the thing itself nor the task that asks is news.
        Set<String> seen = Sets.newHashSet(lower(item.name()), lower(AgendaRefs.task(viewer.task().id().toString())));
        List<Item.Link> all = Stream.of(before, by, made, item.links().stream(), after, opened, text.stream().map(name -> new Item.Link(TEXT_NAMES, name)),
                        comments.stream().map(name -> new Item.Link(COMMENTS_NAME, name)))
                .flatMap(each -> each).map(link -> usual(viewer, link)).filter(link -> !link.name().isBlank() && seen.add(lower(link.name()))).collect(toImmutableList());
        // The task's own list opens nothing: it may have read a thing while everyone could.
        if (item.restricted() && !own) {
            // An agent's answer names what anybody told that agent, and work and tasks take an issue's title. What such a text names leads nowhere.
            boolean kept = OWN.contains(AgendaRefs.kind(item.name()));
            all.stream().filter(link -> !kept || !link.how().equals(TEXT_NAMES) && !link.how().equals(COMMENTS_NAME))
                    .forEach(link -> reached.getUnchecked(viewer.task().id()).add(lower(link.name())));
        }
        Set<String> read = Stream.concat(text.stream(), comments.stream()).map(LookUp::lower).collect(toImmutableSet());
        List<Item.Link> shown = own ? all : all.stream().filter(link -> read.contains(lower(link.name())) || !hidden(viewer, link)).collect(toImmutableList());
        return new Links(shown, all.size() - shown.size());
    }

    /**
     * Anything of Shifting's own that is not of the task's repository, anything only another account reads, and, where everyone reads along,
     * anything not known to be public or brought in.
     */
    private boolean hidden(Viewer viewer, Item.Link link)
    {
        boolean anyAccount = link.how().equals(NAMED_BY) || link.how().equals(WENT_ON);
        return (viewer.guarded() || anyAccount || OWN.contains(AgendaRefs.kind(link.name()))) && link.line().isEmpty() && line(viewer, link.name()).isEmpty()
                && found(viewer, link.name()).filter(found -> found.reader().isPublic(viewer, found.name())).isEmpty();
    }

    private List<String> names(Viewer viewer, String text, Optional<String> home)
    {
        String visible = visible(text);
        return readers.stream().flatMap(reader -> reader.named(viewer, visible, home).stream()).collect(toImmutableList());
    }

    /** A pick's ref and the key are one ticket. */
    private Item.Link usual(Viewer viewer, Item.Link link)
    {
        return AgendaRefs.kind(link.name()) != AgendaRefs.Kind.JIRA ? link
                : new Item.Link(link.how(), found(viewer, link.name()).map(Found::name).orElse(link.name()), link.line());
    }

    /** What a saved link's other thing is called: as it opens now, or as it was called then. */
    private String name(Viewer viewer, String key, String title)
    {
        Optional<HostingRepository> repository = WorkLink.repositoryId(key).flatMap(identities::findRepository);
        if (repository.isPresent()) {
            String path = repository.orElseThrow().fullPath();
            int number = WorkLink.pullRequestNumber(key).orElseThrow();
            HostingInstance host = identities.findInstance(repository.orElseThrow().instanceId()).orElseThrow();
            return host.webBaseUrl().equals(viewer.server().webBaseUrl()) ? HostedItems.name(viewer, path, true, number)
                    : host.provider().pullRequestUrl(host.webBaseUrl(), path, number).toString();
        }
        Optional<String> named = name(key, title);
        if (named.isEmpty()) {
            return quoted(title);
        }
        String name = named.orElseThrow();
        // A saved ticket goes by the key it has now.
        Optional<String> ticket = EpicSources.ticket(key).map(source -> AgendaRefs.jira(source.cloudId(), source.issueId()));
        try {
            return ticket.flatMap(ref -> find(viewer, ref)).or(() -> find(viewer, name)).map(Found::name).orElse(name);
        }
        catch (ItemUnavailableException unclear) {
            return name;
        }
    }

    /**
     * What a saved link's other thing is called without looking: Shifting's own by its id, and an issue, a ticket or a request as its title
     * begins. Empty for one that nothing opens, such as a Slack message, whose title is only what somebody wrote.
     */
    static Optional<String> name(String key, String title)
    {
        String kind = key.substring(0, key.indexOf(':') + 1);
        String id = key.substring(kind.length());
        return switch (kind) {
            case "TASK:" -> Optional.of(AgendaRefs.task(id));
            case "WORK:" -> Optional.of(AgendaRefs.work(id));
            case "EPIC:" -> Optional.of(AgendaRefs.epic(id));
            case "JIRA:", "ISSUE:", "PULL:" -> Optional.of(first(title));
            default -> Optional.empty();
        };
    }

    private static String first(String title)
    {
        return Splitter.on(' ').splitToList(title).getFirst();
    }

    private static String lower(String name)
    {
        return name.toLowerCase(Locale.ROOT);
    }

    private static String page(String what, String text, int offset)
    {
        if (text.isBlank()) {
            return what + ": none.";
        }
        checkArgument(offset < text.length() && (offset == 0 || !Character.isLowSurrogate(text.charAt(offset))), "offset is not where a part begins");
        String shown = cut(text.substring(offset), PAGE);
        int end = offset + shown.length();
        return what + ", characters " + (offset + 1) + "–" + end + " of " + text.length() + (end < text.length() ? ", more with offset=" + end : "") + ":\n" + fenced(shown);
    }
}
