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

import com.fasterxml.jackson.databind.ObjectMapper;
import com.google.common.collect.ImmutableList;
import io.github.shiftinglabs.shifting.agent.core.AgentTask;
import io.github.shiftinglabs.shifting.agent.core.RepositoryIdentity;
import io.github.shiftinglabs.shifting.agent.core.TaskId;
import io.github.shiftinglabs.shifting.agent.spi.AgentLaneId;
import io.github.shiftinglabs.shifting.agent.spi.AgentPermissionPolicy;
import io.github.shiftinglabs.shifting.app.items.HeldSources;
import io.github.shiftinglabs.shifting.app.service.settings.SourceAccess;
import io.github.shiftinglabs.shifting.app.service.settings.SourceLimit;
import io.github.shiftinglabs.shifting.app.workspace.WorkspaceHostingService;
import io.github.shiftinglabs.shifting.core.domain.Workspace;
import io.github.shiftinglabs.shifting.core.hosting.HostingInstance;
import io.github.shiftinglabs.shifting.core.hosting.HostingProvider;
import io.github.shiftinglabs.shifting.core.hosting.RepositoryVisibility;
import io.github.shiftinglabs.shifting.core.store.AppSettingsStore;
import io.github.shiftinglabs.shifting.core.store.HostingIdentityStore;
import io.github.shiftinglabs.shifting.core.store.WorkspaceStore;
import io.github.shiftinglabs.shifting.integration.jira.JiraConnections;
import io.github.shiftinglabs.shifting.integration.jira.JiraDtos;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.mockito.MockMakers;
import org.springframework.http.MediaType;
import org.springframework.http.converter.json.MappingJackson2HttpMessageConverter;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;

import java.net.URI;
import java.nio.file.Path;
import java.time.Instant;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;

import static io.github.shiftinglabs.shifting.agent.core.AgentTaskFixtures.created;
import static io.github.shiftinglabs.shifting.app.service.settings.SourceLimit.Kind.JIRA;
import static io.github.shiftinglabs.shifting.app.service.settings.SourceLimit.Kind.WEB;
import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;
import static org.mockito.Mockito.withSettings;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;
import static org.springframework.test.web.servlet.setup.MockMvcBuilders.standaloneSetup;

class TestSourceLimitController
{
    private static final String PATH = "/api/settings/source-limits";

    private final MemorySettings settings = new MemorySettings();
    private final SourceAccess access = new SourceAccess(settings, new ObjectMapper());
    private final WorkspaceStore workspaces = mock(WorkspaceStore.class);
    private final HostingIdentityStore identities = mock(HostingIdentityStore.class);
    private final JiraConnections jira = mock(JiraConnections.class);
    private final HeldSources held = mock(HeldSources.class);
    private final WorkspaceHostingService hosting = mock(WorkspaceHostingService.class);
    private final MockMvc mvc = standaloneSetup(new SourceLimitController(access, held, workspaces, identities, jira, hosting))
            .setMessageConverters(new MappingJackson2HttpMessageConverter(new ObjectMapper().findAndRegisterModules())).setControllerAdvice(new GlobalExceptionHandler()).build();

    @BeforeEach
    void setUp()
    {
        Workspace watched = mock(Workspace.class, withSettings().mockMaker(MockMakers.INLINE));
        when(watched.id()).thenReturn("ws1");
        when(workspaces.findAll()).thenReturn(ImmutableList.of(watched));
        Workspace earlier = mock(Workspace.class, withSettings().mockMaker(MockMakers.INLINE));
        when(earlier.id()).thenReturn("ws0");
        when(workspaces.findAllRetained()).thenReturn(ImmutableList.of(watched, earlier));
        when(workspaces.findById("ws1")).thenReturn(Optional.of(watched));
        when(identities.listInstances()).thenReturn(ImmutableList.of(new HostingInstance(1, HostingProvider.GITHUB, URI.create("https://github.com"),
                URI.create("https://api.github.com"))));
        when(jira.list()).thenReturn(ImmutableList.of(new JiraDtos.Connection("connection", "connected",
                ImmutableList.of(new JiraDtos.Site("cloud", "Demo", "https://demo.atlassian.net")), Optional.empty(), Optional.empty(), Optional.empty(), Optional.empty(),
                Optional.empty(), "oauth", Optional.empty())));
    }

    @Test
    void aSiteAndADomainKeepTheirChosenRepositories()
            throws Exception
    {
        save("JIRA", "cloud", false, "\"ws1\"").andExpect(status().isOk()).andExpect(jsonPath("$[0].host").value("demo.atlassian.net"));
        save("WEB", " https://Wiki.Demo.Example/start ", false, "").andExpect(status().isOk()).andExpect(jsonPath("$[1].id").value("wiki.demo.example"));

        // One that is no longer watched can still have a task on screen.
        mvc.perform(get(PATH + "/closed").param("address", "https://wiki.demo.example/a")).andExpect(jsonPath("$[0]").value("ws1")).andExpect(jsonPath("$[1]").value("ws0"));
        mvc.perform(get(PATH + "/closed").param("address", "https://other.example/a")).andExpect(jsonPath("$.length()").value(0));
        // Its account is gone, its saved tickets are not.
        when(jira.list()).thenReturn(ImmutableList.of());
        save("JIRA", "cloud", true, "").andExpect(status().isOk());
        assertThat(access.list()).filteredOn(limit -> limit.kind() == JIRA).containsExactly(new SourceLimit(JIRA, "cloud", "demo.atlassian.net", true, ImmutableList.of()));
        mvc.perform(delete(PATH).param("kind", "WEB").param("id", "wiki.demo.example")).andExpect(jsonPath("$.length()").value(1));
    }

    @Test
    void saysWhichRepositoriesArePublicAndWhichTasksHaveSomethingAlready()
            throws Exception
    {
        when(hosting.visibility("ws1")).thenReturn(RepositoryVisibility.PRIVATE);
        mvc.perform(get(PATH + "/public")).andExpect(jsonPath("$.length()").value(0));
        when(hosting.visibility("ws1")).thenReturn(RepositoryVisibility.PUBLIC);
        mvc.perform(get(PATH + "/public")).andExpect(jsonPath("$[0]").value("ws1"));

        AgentTask task = created(TaskId.random(), Optional.of("ws1"), true, "Raise the limit", AgentLaneId.CLAUDE_CLI, RepositoryIdentity.valueOf("owner/repo"),
                Path.of("/tmp/limits"), AgentPermissionPolicy.AUTO, Instant.EPOCH);
        when(held.openTasks(new SourceLimit(WEB, "wiki.demo.example", "wiki.demo.example", true, ImmutableList.of()))).thenReturn(ImmutableList.of(task));
        mvc.perform(get(PATH + "/tasks").param("kind", "WEB").param("id", "https://Wiki.demo.example/a")).andExpect(jsonPath("$[0].title").value("Raise the limit"));
        // A page on the Jira site itself counts for the site.
        when(held.openTasks(new SourceLimit(JIRA, "cloud", "demo.atlassian.net", true, ImmutableList.of()))).thenReturn(ImmutableList.of(task));
        mvc.perform(get(PATH + "/tasks").param("kind", "JIRA").param("id", "cloud")).andExpect(jsonPath("$[0].title").value("Raise the limit"));
        // One that was saved before the Jira site above which it stands was connected.
        when(held.openTasks(new SourceLimit(WEB, "atlassian.net", "atlassian.net", true, ImmutableList.of()))).thenReturn(ImmutableList.of(task));
        mvc.perform(get(PATH + "/tasks").param("kind", "WEB").param("id", "atlassian.net")).andExpect(status().isOk());
    }

    @ParameterizedTest
    @CsvSource({"JIRA,unknown", "WEB,com", "WEB,not a domain", "WEB,github.com", "WEB,https://demo.atlassian.net/browse/DEMO-7", "WEB,atlassian.net",
            "WEB,stra\u00dfe.example"})
    void whatWouldProtectNothingIsRefused(String kind, String id)
            throws Exception
    {
        save(kind, id, false, "").andExpect(status().isBadRequest());
        assertThat(access.list()).isEmpty();
    }

    @Test
    void aRequestThatLeavesSomethingOutOpensNothing()
            throws Exception
    {
        save("JIRA", "cloud", false, "\"unknown\"").andExpect(status().isBadRequest());
        mvc.perform(put(PATH).contentType(MediaType.APPLICATION_JSON).content("{\"kind\":\"JIRA\",\"id\":\"cloud\"}")).andExpect(status().isBadRequest());
        assertThat(access.list()).isEmpty();
        settings.put("sources.limits", "broken");
        mvc.perform(get(PATH)).andExpect(status().is5xxServerError());
        save("JIRA", "cloud", true, "").andExpect(status().is5xxServerError());
        mvc.perform(delete(PATH).param("kind", "JIRA").param("id", "cloud")).andExpect(status().is5xxServerError());
        assertThat(settings.get("sources.limits")).contains("broken");

        // Only taking every limit away gets out of a list that no longer reads.
        mvc.perform(delete(PATH + "/all")).andExpect(status().isOk()).andExpect(jsonPath("$.length()").value(0));
        assertThat(settings.get("sources.limits")).isEmpty();
        mvc.perform(get(PATH)).andExpect(status().isOk()).andExpect(jsonPath("$.length()").value(0));
    }

    private ResultActions save(String kind, String id, boolean all, String workspaceIds)
            throws Exception
    {
        return mvc.perform(put(PATH).contentType(MediaType.APPLICATION_JSON)
                .content("{\"kind\":\"" + kind + "\",\"id\":\"" + id + "\",\"allRepositories\":" + all + ",\"workspaceIds\":[" + workspaceIds + "]}"));
    }

    private static final class MemorySettings
            implements AppSettingsStore
    {
        private final Map<String, String> values = new HashMap<>();

        @Override
        public Optional<String> get(String key)
        {
            return Optional.ofNullable(values.get(key));
        }

        @Override
        public List<String> keys(String prefix)
        {
            return values.keySet().stream().filter(key -> key.startsWith(prefix)).toList();
        }

        @Override
        public void put(String key, String value)
        {
            values.put(key, value);
        }

        @Override
        public void delete(String key)
        {
            values.remove(key);
        }
    }
}
