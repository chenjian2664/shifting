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
import io.github.shiftinglabs.shifting.agent.core.AgentTask;
import io.github.shiftinglabs.shifting.agent.core.store.AgentTaskStore;
import io.github.shiftinglabs.shifting.app.service.epic.EpicSources;
import io.github.shiftinglabs.shifting.app.service.settings.SourceAccess;
import io.github.shiftinglabs.shifting.app.service.settings.SourceLimit;
import io.github.shiftinglabs.shifting.core.domain.WorkLink;
import io.github.shiftinglabs.shifting.core.store.WorkLinkStore;
import org.springframework.stereotype.Component;

import java.util.List;
import java.util.Optional;
import java.util.stream.Stream;

import static com.google.common.collect.ImmutableList.toImmutableList;
import static io.github.shiftinglabs.shifting.core.domain.WorkLink.Kind.CAME_FROM;
import static io.github.shiftinglabs.shifting.core.domain.WorkLink.Kind.NAMED;
import static io.github.shiftinglabs.shifting.core.domain.WorkLink.Kind.READ;
import static java.util.Objects.requireNonNull;

/**
 * Which Jira sites and web pages a task has something of: what it came from, what the user named and what its agent opened, and the same for
 * every task that it came from. What it wrote may retell them, so it goes no further than they may.
 */
@Component
public class HeldSources
{
    private final WorkOrigins origins;
    private final WorkLinkStore links;
    private final AgentTaskStore tasks;
    private final SourceAccess access;

    public HeldSources(WorkOrigins origins, WorkLinkStore links, AgentTaskStore tasks, SourceAccess access)
    {
        this.origins = requireNonNull(origins, "origins is null");
        this.links = requireNonNull(links, "links is null");
        this.tasks = requireNonNull(tasks, "tasks is null");
        this.access = requireNonNull(access, "access is null");
    }

    /** Why nothing that the task wrote may reach the repository; empty when it may. */
    public Optional<String> refusal(String workspaceId, AgentTask task)
    {
        return held(task).stream().flatMap(link -> ticketSite(link).flatMap(site -> access.refusal(workspaceId, site))
                .or(() -> page(link).flatMap(address -> access.pageRefusal(workspaceId, address))).stream()).findFirst();
    }

    /** The open tasks that have something of a source. It stays in their conversations when the user limits the source. */
    public List<AgentTask> openTasks(SourceLimit source)
    {
        return tasks.listLive().stream().filter(AgentTask::interactive).filter(task -> held(task).stream().anyMatch(link -> of(link, source))).collect(toImmutableList());
    }

    private static boolean of(WorkLink link, SourceLimit source)
    {
        return switch (source.kind()) {
            case JIRA -> ticketSite(link).filter(source.id()::equals).isPresent();
            case WEB -> page(link).flatMap(SourceAccess::host).filter(source::covers).isPresent();
        };
    }

    private List<WorkLink> held(AgentTask task)
    {
        String key = WorkLink.task(task.id().toString());
        List<WorkLink> from = origins.of(key, Optional.empty());
        Stream<String> line = Stream.concat(Stream.of(key), from.stream().map(WorkLink::to).filter(each -> WorkLink.taskId(each).isPresent()));
        return Stream.concat(from.stream(), line.flatMap(each -> links.from(each).stream()).filter(link -> ImmutableList.of(CAME_FROM, NAMED, READ).contains(link.kind())))
                .distinct().collect(toImmutableList());
    }

    private static Optional<String> ticketSite(WorkLink link)
    {
        return EpicSources.ticket(link.to()).map(EpicSources.Ticket::cloudId);
    }

    private static Optional<String> page(WorkLink link)
    {
        return WorkLink.isPage(link.to()) ? link.address().or(() -> LookUp.name(link.to(), "")) : Optional.empty();
    }
}
