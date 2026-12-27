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
import com.google.common.collect.ImmutableSet;
import io.github.shiftinglabs.shifting.agent.core.AgentStorageException;
import io.github.shiftinglabs.shifting.agent.core.AgentTask;
import io.github.shiftinglabs.shifting.agent.core.TaskId;
import io.github.shiftinglabs.shifting.agent.core.store.AgentTaskStore;
import io.github.shiftinglabs.shifting.app.agent.TaskFiles;
import io.github.shiftinglabs.shifting.app.agent.runtime.TaskRequests;
import io.github.shiftinglabs.shifting.app.service.settings.SourceAccess;
import io.github.shiftinglabs.shifting.app.slack.SlackAddress;
import io.github.shiftinglabs.shifting.core.domain.WorkLink;
import io.github.shiftinglabs.shifting.core.domain.WorkRef;
import io.github.shiftinglabs.shifting.core.store.WorkLinkStore;
import org.springframework.stereotype.Component;

import java.time.Instant;
import java.util.List;
import java.util.Locale;
import java.util.Optional;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import static com.google.common.collect.ImmutableList.toImmutableList;
import static com.google.common.collect.ImmutableSet.toImmutableSet;
import static io.github.shiftinglabs.shifting.app.items.ItemText.time;
import static io.github.shiftinglabs.shifting.app.service.settings.SourceAccess.NOT_ALLOWED;
import static io.github.shiftinglabs.shifting.app.utils.ContextText.clip;
import static io.github.shiftinglabs.shifting.core.domain.WorkLink.Kind.CAME_FROM;
import static io.github.shiftinglabs.shifting.core.domain.WorkLink.Kind.NAMED;
import static java.util.Comparator.comparing;
import static java.util.Objects.requireNonNull;

/** Web pages and the Slack messages of a card, as the task that the user gave them to holds them. Nobody is asked for them again. */
@Component
class Pages
        implements ItemReader
{
    /** The most of a page's saved text that is opened, in bytes. */
    private static final int LIMIT = 1_000_000;
    private static final int TITLE = 200;
    private static final Pattern SLACK_CARD = Pattern.compile("slack:\\S+");
    private static final Pattern SLACK_MESSAGES = Pattern.compile("(?s)<slack-messages>\\n(.*?)\\n</slack-messages>");

    private final WorkLinkStore links;
    private final AgentTaskStore tasks;
    private final TaskRequests requests;
    private final SourceAccess access;

    Pages(WorkLinkStore links, AgentTaskStore tasks, TaskRequests requests, SourceAccess access)
    {
        this.links = requireNonNull(links, "links is null");
        this.tasks = requireNonNull(tasks, "tasks is null");
        this.requests = requireNonNull(requests, "requests is null");
        this.access = requireNonNull(access, "access is null");
    }

    @Override
    public Optional<String> name(Viewer viewer, String asked)
    {
        return given(viewer, asked).isEmpty() ? Optional.empty() : Optional.of(asked);
    }

    /** The tasks of the repository that got it from the user, oldest first. A card brings its messages along, and the name of a thread does not. */
    private List<WorkLink> given(Viewer viewer, String name)
    {
        return key(name).stream().flatMap(key -> links.to(key).stream()).filter(link -> (link.kind() == CAME_FROM || link.kind() == NAMED && WorkLink.isPage(link.to()))
                && WorkLink.taskId(link.from()).isPresent() && link.workspaceId().equals(viewer.workspaceId())).collect(toImmutableList());
    }

    private static Optional<String> key(String name)
    {
        return SLACK_CARD.matcher(name).matches() ? Optional.of(WorkLink.slack(name))
                : name.startsWith("https://") || name.startsWith("http://") ? Optional.of(WorkLink.page(name)) : Optional.empty();
    }

    /** An address in a text is only an address. The text shows it, and nothing more opens. */
    @Override
    public List<String> named(Viewer viewer, String text, Optional<String> home)
    {
        return ImmutableList.of();
    }

    @Override
    public Optional<String> limit(Viewer viewer, String name)
    {
        return kind(viewer, name).equals(WorkRef.SLACK) ? Optional.empty() : access.pageRefusal(viewer.workspaceId(), name).map(_ -> NOT_ALLOWED);
    }

    @Override
    public Optional<String> closed(Viewer viewer, String name)
    {
        return isPublic(viewer, name) ? Optional.empty() : own(viewer, name).closed(names(name));
    }

    @Override
    public boolean isPublic(Viewer viewer, String name)
    {
        return viewer.gate().publicPage(name, held(viewer, name).map(Held::at).orElse(Instant.MAX));
    }

    /**
     * A page in a message of a task.
     *
     * @param at when that was sent: the name of a repository in the address is as old as that, and a link has only the first time
     */
    private record Held(WorkLink link, AgentTask holder, AttachedPage page, Instant at) {}

    /** The page as it was last sent with its text. One that came by its address alone takes nothing away from that. */
    private Optional<Held> held(Viewer viewer, String name)
    {
        return given(viewer, name).reversed().stream().flatMap(link -> holder(link).stream().flatMap(holder -> messages(holder).reversed().stream()
                .flatMap(sent -> AttachedPage.attached(sent.message()).stream().filter(page -> page.address().equals(name)).limit(1)
                        .map(page -> new Held(link, holder, page, sent.at()))))).sorted(comparing(held -> !held.page().hasText())).findFirst();
    }

    /** What a deleted task came from is still known, but its messages are gone. */
    private Optional<WorkLink> newest(List<WorkLink> given)
    {
        return given.reversed().stream().filter(link -> holder(link).isPresent()).findFirst();
    }

    /** A task knows what it was given itself. */
    private Viewer own(Viewer viewer, String name)
    {
        String task = WorkLink.task(viewer.task().id().toString());
        return given(viewer, name).stream().anyMatch(link -> link.from().equals(task)) ? viewer.following(ImmutableSet.of(name.toLowerCase(Locale.ROOT))) : viewer;
    }

    private static List<String> names(String name)
    {
        return ImmutableList.of(name, key(name).orElseThrow());
    }

    @Override
    public Optional<WorkRef> line(Viewer viewer, String name)
    {
        List<WorkLink> given = given(viewer, name).reversed();
        // One that came by its address alone does not say what the page is called.
        return given.stream().filter(link -> !link.title().equals(clip(name, TITLE))).findFirst().or(() -> given.stream().findFirst())
                .map(link -> ref(viewer, name, link.title(), link, ""));
    }

    @Override
    public String kind(Viewer viewer, String name)
    {
        return SLACK_CARD.matcher(name).matches() ? WorkRef.SLACK : WorkRef.PAGE;
    }

    private WorkRef ref(Viewer viewer, String name, String title, WorkLink link, String facts)
    {
        return new WorkRef(kind(viewer, name), name, title, facts, "", link.address(), Optional.empty());
    }

    @Override
    public Item read(Viewer viewer, String name)
    {
        if (!isPublic(viewer, name)) {
            own(viewer, name).check(name, names(name));
        }
        List<WorkLink> given = given(viewer, name);
        Set<String> started = given.stream().filter(link -> link.kind() == CAME_FROM).flatMap(link -> WorkLink.taskId(link.from()).stream()).collect(toImmutableSet());
        return (kind(viewer, name).equals(WorkRef.SLACK) ? newest(given).map(link -> slack(viewer, name, link, started, messages(holder(link).orElseThrow())))
                : held(viewer, name).map(held -> page(viewer, name, held, started))).orElseThrow(() -> new ItemUnavailableException("no longer kept"));
    }

    private Optional<AgentTask> holder(WorkLink link)
    {
        return WorkLink.taskId(link.from()).map(TaskId::valueOf).flatMap(tasks::find);
    }

    private Item page(Viewer viewer, String name, Held held, Set<String> started)
    {
        AttachedPage page = held.page();
        WorkLink link = held.link();
        Optional<String> text = page.text().or(() -> page.file().flatMap(file -> TaskFiles.read(held.holder(), file, LIMIT)));
        String facts = !page.hasText() ? "without its text" : page.linkCount() == 0 ? "" : page.linkCount() == 1 ? "1 link" : page.linkCount() + " links";
        String missing = !page.hasText() ? "Its text did not come along. If you need it, ask the user to attach the page" : "Its text went with the task's folder";
        String title = page.title().isBlank() ? link.title() : clip(page.title(), TITLE);
        return new Item(link.to(), ref(viewer, name, title, link, facts), (page.hasText() ? "read " : "given ") + time(held.at()), !isPublic(viewer, name), started,
                Optional.empty(), ImmutableList.of(text.isPresent() ? "" : missing,
                        page.links().size() < page.linkCount() ? "Only its first " + page.links().size() + " links are here" : "").stream().filter(fact -> !fact.isEmpty())
                        .collect(toImmutableList()), text.orElse(""), ImmutableList.of(),
                page.links().stream().map(to -> new Item.Link("Its links", to.address(), Optional.of(new WorkRef(WorkRef.LINK, to.address(), to.words(), "", "",
                        Optional.of(to.address()), Optional.empty())))).collect(toImmutableList()), ImmutableList.of());
    }

    private Item slack(Viewer viewer, String name, WorkLink link, Set<String> started, List<TaskRequests.Request> messages)
    {
        String said = messages.stream().map(sent -> SLACK_MESSAGES.matcher(sent.message().text())).filter(Matcher::find).map(found -> found.group(1)).findFirst()
                .orElseThrow(() -> new ItemUnavailableException("no longer kept"));
        // A card can also stand for a day of a channel, of which its address is only the first message.
        List<String> now = link.address().flatMap(SlackAddress::of).filter(thread -> thread.card().equals(name)).map(SlackAddress::link).stream()
                .map(thread -> "The thread as it is now opens at " + thread).collect(toImmutableList());
        return new Item(link.to(), ref(viewer, name, link.title(), link, ""), "read " + time(link.at()), true, started, Optional.empty(), now, said, ImmutableList.of(),
                ImmutableList.of(), ImmutableList.of());
    }

    /** None once the task's log is gone. */
    private List<TaskRequests.Request> messages(AgentTask holder)
    {
        try {
            return requests.read(holder.id());
        }
        catch (AgentStorageException gone) {
            return ImmutableList.of();
        }
    }
}
