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
package io.github.shiftinglabs.shifting.app.web;

import com.google.common.collect.ImmutableList;
import com.google.common.net.InternetDomainName;
import io.github.shiftinglabs.shifting.app.items.HeldSources;
import io.github.shiftinglabs.shifting.app.service.settings.SourceAccess;
import io.github.shiftinglabs.shifting.app.service.settings.SourceLimit;
import io.github.shiftinglabs.shifting.app.workspace.WorkspaceHostingService;
import io.github.shiftinglabs.shifting.core.domain.Workspace;
import io.github.shiftinglabs.shifting.core.store.HostingIdentityStore;
import io.github.shiftinglabs.shifting.core.store.WorkspaceStore;
import io.github.shiftinglabs.shifting.integration.jira.JiraConnections;
import io.github.shiftinglabs.shifting.integration.jira.JiraDtos;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;
import java.util.stream.Stream;

import static com.google.common.base.Preconditions.checkArgument;
import static com.google.common.collect.ImmutableList.toImmutableList;
import static io.github.shiftinglabs.shifting.app.service.settings.SourceLimit.Kind.JIRA;
import static io.github.shiftinglabs.shifting.app.service.settings.SourceLimit.Kind.WEB;
import static io.github.shiftinglabs.shifting.core.hosting.RepositoryVisibility.PUBLIC;
import static java.util.Objects.requireNonNull;

/** The repositories that may use a Jira site or a web domain, as the Jira and Browser settings show and change them. */
@RestController
@RequestMapping("/api/settings/source-limits")
public class SourceLimitController
{
    private final SourceAccess access;
    private final HeldSources held;
    private final WorkspaceStore workspaces;
    private final HostingIdentityStore identities;
    private final JiraConnections jira;
    private final WorkspaceHostingService hosting;

    public SourceLimitController(SourceAccess access, HeldSources held, WorkspaceStore workspaces, HostingIdentityStore identities, JiraConnections jira,
            WorkspaceHostingService hosting)
    {
        this.access = requireNonNull(access, "access is null");
        this.held = requireNonNull(held, "held is null");
        this.workspaces = requireNonNull(workspaces, "workspaces is null");
        this.identities = requireNonNull(identities, "identities is null");
        this.jira = requireNonNull(jira, "jira is null");
        this.hosting = requireNonNull(hosting, "hosting is null");
    }

    @GetMapping
    public List<SourceLimit> list()
    {
        return access.list();
    }

    @PutMapping
    public List<SourceLimit> save(@RequestBody LimitRequest request)
    {
        List<SourceLimit> saved = access.list();
        // One that was chosen before may have gone since.
        request.workspaceIds().stream().filter(id -> saved.stream().noneMatch(line -> line.workspaceIds().contains(id)))
                .forEach(id -> checkArgument(workspaces.findById(id).isPresent(), "Unknown repository"));
        return access.save(switch (request.kind()) {
            case JIRA -> new SourceLimit(JIRA, request.id(), site(request.id(), saved), request.allRepositories(), request.workspaceIds());
            case WEB -> {
                String domain = domain(request.id());
                checkUseful(domain);
                yield new SourceLimit(WEB, domain, domain, request.allRepositories(), request.workspaceIds());
            }
        });
    }

    /** A site that is no longer connected keeps its line, since its saved tickets stay. */
    private String site(String cloudId, List<SourceLimit> saved)
    {
        return sites().filter(site -> site.id().equals(cloudId)).map(JiraDtos.Site::url).findFirst().flatMap(SourceAccess::host)
                .or(() -> saved.stream().filter(line -> line.kind() == JIRA && line.id().equals(cloudId)).map(SourceLimit::host).findFirst())
                .orElseThrow(() -> new IllegalArgumentException("Unknown Jira site"));
    }

    private Stream<JiraDtos.Site> sites()
    {
        return jira.list().stream().flatMap(connection -> connection.sites().stream());
    }

    private static String domain(String name)
    {
        String entered = name.strip();
        return SourceAccess.host(entered.contains("://") ? entered : "https://" + entered).filter(InternetDomainName::isValid)
                .filter(host -> !InternetDomainName.from(host).isRegistrySuffix())
                .orElseThrow(() -> new IllegalArgumentException("Enter a website such as docs.demo.example"));
    }

    /** A line that does nothing would look like one that protects something. */
    private void checkUseful(String domain)
    {
        sites().flatMap(site -> SourceAccess.host(site.url()).stream()).filter(new SourceLimit(WEB, domain, domain, true, ImmutableList.of())::covers).findFirst()
                .ifPresent(site -> {
                    throw new IllegalArgumentException(site + " is a Jira site. Choose its repositories in the Jira settings");
                });
        checkArgument(identities.listInstances().stream().noneMatch(host -> domain.equals(host.webBaseUrl().getHost())),
                "Shifting opens %s through your account there, so it can't be limited here", domain);
    }

    @DeleteMapping
    public List<SourceLimit> remove(@RequestParam SourceLimit.Kind kind, @RequestParam String id)
    {
        return access.remove(kind, id);
    }

    /** Removes every line at once, also from a list that no longer reads, in which no single one can be changed. */
    @DeleteMapping("/all")
    public List<SourceLimit> removeAll()
    {
        return access.removeAll();
    }

    /**
     * The open tasks that have something of the source already.
     *
     * @param id a Jira site's cloud id, or a website as the user typed it
     */
    @GetMapping("/tasks")
    public List<OpenTask> tasks(@RequestParam SourceLimit.Kind kind, @RequestParam String id)
    {
        String source = kind == WEB ? domain(id) : id;
        String host = kind == WEB ? source : sites().filter(site -> site.id().equals(id)).findFirst().flatMap(site -> SourceAccess.host(site.url())).orElse(id);
        return held.openTasks(new SourceLimit(kind, source, host, true, ImmutableList.of())).stream()
                .map(task -> new OpenTask(task.id().toString(), task.workspaceId().orElseThrow(), task.title())).collect(toImmutableList());
    }

    /** The watched repositories that anyone can read. */
    @GetMapping("/public")
    public List<String> publicRepositories()
    {
        return workspaces.findAll().stream().map(Workspace::id).filter(id -> hosting.visibility(id) == PUBLIC).collect(toImmutableList());
    }

    /** The repositories to which a page may not be attached, by the address it has after every redirect. One that is no longer watched can still have open tasks. */
    @GetMapping("/closed")
    public List<String> closed(@RequestParam String address)
    {
        return workspaces.findAllRetained().stream().map(Workspace::id).filter(id -> access.pageRefusal(id, address).isPresent()).collect(toImmutableList());
    }

    /**
     * One source's repositories.
     *
     * @param id a Jira site's cloud id, or a website as the user typed it
     */
    public record LimitRequest(SourceLimit.Kind kind, String id, boolean allRepositories, List<String> workspaceIds)
    {
        public LimitRequest
        {
            requireNonNull(kind, "kind is null");
            requireNonNull(id, "id is null");
            workspaceIds = ImmutableList.copyOf(workspaceIds);
        }
    }

    public record OpenTask(String taskId, String workspaceId, String title) {}
}
