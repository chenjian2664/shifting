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

import io.github.shiftinglabs.shifting.agent.core.AgentTask;
import io.github.shiftinglabs.shifting.agent.core.TaskId;
import io.github.shiftinglabs.shifting.agent.core.store.AgentTaskStore;
import io.github.shiftinglabs.shifting.app.agenda.AgendaRefs;
import io.github.shiftinglabs.shifting.app.workspace.TaskPullRequestOwnership;
import io.github.shiftinglabs.shifting.core.domain.PullRequest;
import io.github.shiftinglabs.shifting.core.domain.WorkItemLink;
import io.github.shiftinglabs.shifting.core.domain.WorkLink;
import io.github.shiftinglabs.shifting.core.domain.WorkRef;
import io.github.shiftinglabs.shifting.core.hosting.HostingInstance;
import io.github.shiftinglabs.shifting.core.hosting.HostingRepository;
import io.github.shiftinglabs.shifting.core.store.HostingIdentityStore;
import org.springframework.stereotype.Component;

import java.util.List;
import java.util.Optional;
import java.util.Set;
import java.util.regex.Pattern;
import java.util.stream.Stream;

import static com.google.common.collect.ImmutableList.toImmutableList;
import static com.google.common.collect.ImmutableSet.toImmutableSet;
import static io.github.shiftinglabs.shifting.core.domain.WorkLink.Kind.NOT_READ;
import static io.github.shiftinglabs.shifting.core.domain.WorkLink.Kind.READ;
import static io.github.shiftinglabs.shifting.core.hosting.HostingProvider.GITLAB;
import static java.util.Objects.requireNonNull;

/** The things that saved links and stored rows name, as a page shows them. */
@Component
public class WorkRefs
{
    private static final Pattern TICKET = Pattern.compile("(?i)(?:https?://\\S+/browse/)?[a-z][a-z0-9_]*-\\d+");
    private static final Pattern PULL_REQUEST = Pattern.compile("[^:]+!\\d+");
    private static final Pattern ISSUE = Pattern.compile("[^:]+#\\d+");

    private final AgentTaskStore tasks;
    private final HostingIdentityStore identities;

    public WorkRefs(AgentTaskStore tasks, HostingIdentityStore identities)
    {
        this.tasks = requireNonNull(tasks, "tasks is null");
        this.identities = requireNonNull(identities, "identities is null");
    }

    /** What a link leads to, called as it was when that was saved. */
    public WorkRef to(WorkLink link)
    {
        String kind = link.to().substring(0, link.to().indexOf(':'));
        String id = link.to().substring(kind.length() + 1);
        String name = first(link.title());
        String title = rest(link.title());
        return switch (kind) {
            case "TASK" -> tasks.find(TaskId.valueOf(id)).map(task -> task(task, ""))
                    .orElseGet(() -> deletedTask(id, link.title().replaceFirst("^task “(.*?)”?$", "$1")));
            case "JIRA" -> of(WorkRef.TICKET, name, title, "", link);
            case "ISSUE" -> of(WorkRef.ISSUE, name, title, "", link);
            case "PULL" -> of(WorkRef.PULL_REQUEST, request(name, link), title, "", link);
            case "WORK" -> own(WorkRef.WORK_ITEM, AgendaRefs.work(id), link);
            case "EPIC" -> own(WorkRef.EPIC, AgendaRefs.epic(id), link);
            // The title of one that was read begins with what opens it, and people know it by who wrote it.
            case "SLACK" -> of(WorkRef.SLACK, SlackMessages.isName(name) && !title.isEmpty() ? title : link.title(), "", "", link);
            case "MAIL" -> of(WorkRef.MAIL, "mail:" + id, title("mail:" + id, link), "", link);
            default -> of(WorkRef.PAGE, link.address().orElse(id), title(link.address().orElse(id), link), "", link);
        };
    }

    /**
     * What a task could not read and did not read since, by its saved links, in their order. A ticket that was asked for by its address while its
     * site's sign-in was over is read by its key later.
     */
    public static List<WorkLink> stillUnread(List<WorkLink> saved)
    {
        Set<String> read = saved.stream().filter(link -> link.kind() == READ).flatMap(link -> Stream.concat(Stream.of(name(link)), link.address().stream()))
                .map(WorkLink::unopened).collect(toImmutableSet());
        return saved.stream().filter(link -> link.kind() == NOT_READ && !read.contains(WorkLink.unopened(ticket(name(link))))).collect(toImmutableList());
    }

    /** A ticket's address without what stands behind the key, such as the comment it goes to. In any other name that may tell which thing is meant. */
    private static String ticket(String name)
    {
        String address = name.replaceFirst("/?(?:[?#].*)?$", "");
        return TICKET.matcher(address).matches() ? address : name;
    }

    /** What could not be read, with the reason as its facts. Such a link holds only the name it goes by. */
    public static WorkRef unread(WorkLink link)
    {
        String name = first(link.title());
        String kind = switch (AgendaRefs.kind(name)) {
            case TASK -> WorkRef.TASK;
            case WORK -> WorkRef.WORK_ITEM;
            case EPIC -> WorkRef.EPIC;
            default -> name.startsWith("mail:") ? WorkRef.MAIL : SlackMessages.isName(name) ? WorkRef.SLACK
                    : TICKET.matcher(name).matches() ? WorkRef.TICKET : PULL_REQUEST.matcher(name).matches() ? WorkRef.PULL_REQUEST
                    : ISSUE.matcher(name).matches() ? WorkRef.ISSUE : WorkRef.PAGE;
        };
        return of(kind, name, "", rest(link.title()), link);
    }

    /** A task as it is now. Only a task the user talks to has a page. */
    public static WorkRef task(AgentTask task, String facts)
    {
        return new WorkRef(WorkRef.TASK, AgendaRefs.task(task.id().toString()), task.title(), facts, "", Optional.empty(), task.workspaceId().filter(_ -> task.interactive()));
    }

    /** A task that no page shows any more. */
    public static WorkRef deletedTask(String id, String title)
    {
        return new WorkRef(WorkRef.TASK, AgendaRefs.task(id), title, "deleted", "", Optional.empty(), Optional.empty());
    }

    /** The ticket or the issue that a work item has, as it was when the work took it. */
    public static WorkRef source(WorkItemLink source)
    {
        return source.jiraSource().map(ticket -> new WorkRef(WorkRef.TICKET, ticket.key(), ticket.title(), "", "", Optional.of(ticket.url()), Optional.empty()))
                .or(() -> source.issueSource().map(issue -> new WorkRef(WorkRef.ISSUE, issue.repo() + "#" + issue.number(), issue.title(), "", "", Optional.of(issue.url()),
                        Optional.empty()))).orElseGet(() -> WorkRef.of(WorkRef.LINK, source.reference().label(), source.reference().title()));
    }

    /**
     * A pull request by the key that links use; empty when its repository is no longer known.
     *
     * @param stored its row, when Shifting has read it
     */
    public Optional<WorkRef> pullRequest(String key, Optional<PullRequest> stored)
    {
        int number = WorkLink.pullRequestNumber(key).orElseThrow();
        return WorkLink.repositoryId(key).flatMap(identities::findRepository).flatMap(repository -> identities.findInstance(repository.instanceId()).map(host -> {
            String name = repository.fullPath() + (host.provider() == GITLAB ? "!" : "#") + number;
            return new WorkRef(WorkRef.PULL_REQUEST, name, stored.map(PullRequest::title).orElse(""), "", stored.map(WorkRefs::state).orElse(""),
                    Optional.of(address(host, repository, number)), Optional.empty());
        }));
    }

    /** A saved link marks every request the way GitHub does, and only its address tells which host it is on. */
    private static String request(String name, WorkLink link)
    {
        return link.address().filter(address -> address.contains("/merge_requests/")).isPresent() ? name.replace('#', '!') : name;
    }

    private static String address(HostingInstance host, HostingRepository repository, int number)
    {
        return host.provider().pullRequestUrl(host.webBaseUrl(), repository.fullPath(), number).toString();
    }

    private static String state(PullRequest pr)
    {
        return pr.mergedAt() != null || "merged".equalsIgnoreCase(pr.state()) ? "merged" : TaskPullRequestOwnership.isEnded(pr) ? "closed" : pr.draft() ? "draft" : "open";
    }

    /** A ticket goes by its address where several sites are connected, and still shows as its key. */
    private static WorkRef of(String kind, String name, String title, String facts, WorkLink link)
    {
        return new WorkRef(kind, kind.equals(WorkRef.TICKET) ? name.substring(name.lastIndexOf('/') + 1) : name, title, facts, "",
                link.address().or(() -> Optional.of(name).filter(value -> value.contains("://"))), Optional.empty());
    }

    private static WorkRef own(String kind, String name, WorkLink link)
    {
        return new WorkRef(kind, name, title(name, link), "", "", Optional.empty(), Optional.of(link.workspaceId()));
    }

    /** What a link calls its thing besides the name, with which the title of a read one begins. */
    private static String title(String name, WorkLink link)
    {
        return first(link.title()).equals(name) ? rest(link.title()) : link.title();
    }

    /** The name that the title of a link begins with, when it leads to something that was read or could not be. */
    static String name(WorkLink link)
    {
        return first(link.title());
    }

    private static String first(String title)
    {
        return title.strip().split("\\s+", 2)[0];
    }

    private static String rest(String title)
    {
        return title.strip().substring(first(title).length()).strip();
    }
}
