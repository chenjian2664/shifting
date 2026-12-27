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
package io.github.shiftinglabs.shifting.app.jira;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.SerializationFeature;
import com.google.common.collect.ImmutableList;
import com.google.common.collect.ImmutableMap;
import io.github.shiftinglabs.shifting.integration.jira.JiraActivity;
import io.github.shiftinglabs.shifting.integration.jira.JiraActivityReader;
import io.github.shiftinglabs.shifting.integration.jira.JiraChange;
import io.github.shiftinglabs.shifting.integration.jira.JiraConnections;
import io.github.shiftinglabs.shifting.integration.jira.JiraDtos;
import io.github.shiftinglabs.shifting.integration.jira.JiraIssue;
import io.github.shiftinglabs.shifting.integration.jira.JiraNews;
import io.github.shiftinglabs.shifting.integration.jira.JiraQuery;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.http.converter.json.MappingJackson2HttpMessageConverter;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;

import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Optional;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;
import static org.springframework.test.web.servlet.setup.MockMvcBuilders.standaloneSetup;

class TestJiraController
{
    private static final String SITE = "/api/jira/connections/connection/sites/cloud";
    private static final String ISSUE = SITE + "/issues/10001";
    private static final Instant UPDATED = Instant.parse("2026-09-16T00:00:00Z");
    private final ObjectMapper mapper = new ObjectMapper().findAndRegisterModules().disable(SerializationFeature.WRITE_DATES_AS_TIMESTAMPS);
    private final JiraService jira = mock(JiraService.class);
    private final JiraConnections connections = mock(JiraConnections.class);
    private final JiraActivityReader activity = mock(JiraActivityReader.class);
    private final JiraNews news = mock(JiraNews.class);
    private MockMvc mvc;

    @BeforeEach
    void setUp()
    {
        mvc = standaloneSetup(new JiraController(connections, jira, activity, news)).setMessageConverters(new MappingJackson2HttpMessageConverter(mapper)).build();
    }

    @Test
    void attentionNamesTheLastChangeSeenOnEachTicket()
            throws Exception
    {
        JiraIssue issue = detail().issue();
        when(jira.attention()).thenReturn(ImmutableList.of(issue));
        when(activity.latest(issue)).thenReturn(Optional.of(new JiraActivity(JiraActivity.Kind.STATUS_CHANGED, UPDATED, Optional.empty(),
                Optional.of(new JiraDtos.Status("3", "In Progress", "indeterminate")), Optional.of(new JiraDtos.Status("6", "Blocked", "indeterminate")),
                Optional.empty(), ImmutableList.of())));
        JsonNode tickets = mapper.readTree(mvc.perform(get("/api/jira/attention")).andExpect(status().isOk()).andReturn().getResponse().getContentAsString());
        // The ticket stays flat, as every other Jira read sends it, with its last change beside it.
        assertThat(tickets.at("/0/key").asText()).isEqualTo(issue.key());
        assertThat(tickets.at("/0/issue").isMissingNode()).isTrue();
        assertThat(tickets.at("/0/latestActivity/kind").asText()).isEqualTo("STATUS_CHANGED");
        assertThat(tickets.at("/0/latestActivity/to/name").asText()).isEqualTo("Blocked");
        assertThat(tickets.at("/0/latestActivity/actor").isNull()).isTrue();
    }

    @Test
    void usesApiPrefixAndSeparatesCachedReadsFromExplicitRefresh()
            throws Exception
    {
        JiraDtos.Connection connection = new JiraDtos.Connection("connection", "connected",
                ImmutableList.of(new JiraDtos.Site("cloud", "Example", "https://example.atlassian.net")), Optional.empty(), Optional.empty(), Optional.empty(),
                Optional.of(new JiraDtos.Account("account", "Alice", Optional.empty())), Optional.empty(), "oauth", Optional.empty());
        when(connections.list()).thenReturn(ImmutableList.of(connection));
        JsonNode list = mapper.readTree(mvc.perform(get("/api/jira/connections")).andExpect(status().isOk()).andReturn().getResponse().getContentAsString());
        assertThat(list.at("/0/sites/0/id").asText()).isEqualTo("cloud");
        assertThat(list.at("/0/authorizationUrl").isNull()).isTrue();
        assertThat(list.at("/0/account/accountId").asText()).isEqualTo("account");
        assertThat(list.at("/0/account/email").isNull()).isTrue();
        assertThat(list.at("/0/duplicateOf").isNull()).isTrue();
        assertThat(list.get(0).has("brokerUrl")).isFalse();
        when(jira.detail("connection", "cloud", "10001", false)).thenReturn(detail());
        JsonNode item = mapper.readTree(mvc.perform(get(ISSUE)).andExpect(status().isOk()).andReturn().getResponse().getContentAsString());
        assertThat(item.at("/issue/updatedAt").asText()).isEqualTo(UPDATED.toString());
        assertThat(item.at("/issue/assignee").isNull()).isTrue();
        assertThat(item.at("/issue/completedAt").isNull()).isTrue();
        assertThat(item.path("fetchedAt").asText()).isEqualTo(UPDATED.toString());
        assertThat(item.path("error").isNull()).isTrue();
        when(jira.refreshDetail("connection", "cloud", "10001", false)).thenReturn(detail());
        mvc.perform(post(ISSUE + "/refresh")).andExpect(status().isOk());
        verify(jira).refreshDetail("connection", "cloud", "10001", false);
        when(jira.refreshDetail("connection", "cloud", "10001", true)).thenReturn(detail());
        mvc.perform(post(ISSUE + "/refresh").param("automatic", "true")).andExpect(status().isOk());
        verify(jira).refreshDetail("connection", "cloud", "10001", true);
        mvc.perform(get("/jira/connections")).andExpect(status().isNotFound());
    }

    @Test
    void aListIsAskedForInTheBodyAndReadOrRefreshed()
            throws Exception
    {
        String cursor = "next/token + value";
        JiraQuery team = new JiraQuery(Optional.of(7L), ImmutableList.of(8L, 9L), JiraQuery.Sprints.ACTIVE, false, ImmutableList.of("712020:dana"), Optional.of("team-1"), true);
        JiraDtos.IssuePage page = new JiraDtos.IssuePage(ImmutableList.of(detail().issue()), Optional.of(UPDATED), Optional.empty(), Optional.of("last"),
                ImmutableList.of(new JiraDtos.Sprint(8, "Lake 31", "active", Optional.empty(), Optional.empty(), Optional.of(82L))), ImmutableList.of());
        when(jira.issues("connection", "cloud", team, Optional.of("workspace"), false, Optional.empty())).thenReturn(page);
        when(jira.issues("connection", "cloud", team, Optional.of("workspace"), true, Optional.of(cursor))).thenReturn(page);
        // Exactly what the window sends.
        String query = """
                {"query":{"boardId":7,"sprintIds":[8,9],"sprints":"ACTIVE","mine":false,"people":["712020:dana"],"team":"team-1","completed":true},"workspaceId":"workspace","nextPageToken":%s}
                """;
        JsonNode read = send(post(SITE + "/issues"), query.formatted("null"));
        assertThat(read.at("/issues/0/key").asText()).isEqualTo("APP-7");
        assertThat(read.at("/sprints/0/boardId").asLong()).isEqualTo(82);
        assertThat(send(post(SITE + "/issues/refresh"), query.formatted('"' + cursor + '"')).path("nextPageToken").asText()).isEqualTo("last");
        send(post(SITE + "/issues"), "{\"query\":{\"boardId\":null,\"sprintIds\":[],\"sprints\":\"ANY\",\"mine\":true,\"people\":[],\"team\":null,\"completed\":false}}");
        verify(jira).issues("connection", "cloud", JiraQuery.ALL_MINE, Optional.empty(), false, Optional.empty());
    }

    @Test
    void newsAreReadRefreshedAndMarkedAsSeen()
            throws Exception
    {
        JiraNews.TicketNews ticket = new JiraNews.TicketNews("10001", UPDATED, ImmutableList.of(new JiraChange("7.0", JiraChange.Kind.PRIORITY, UPDATED,
                Optional.of(new JiraDtos.Person("ana", "Ana", Optional.empty())), Optional.of("priority"), Optional.of("Medium"), Optional.of("High"), Optional.empty())));
        when(news.news("connection", "cloud", ImmutableList.of("10001"), true)).thenReturn(ImmutableList.of(ticket));
        when(news.looked("connection", "cloud", ImmutableList.of("10001"))).thenReturn(ImmutableList.of(ticket));
        JsonNode read = send(post(SITE + "/news").param("refresh", "true"), "{\"issueIds\":[\"10001\"]}");
        assertThat(read.at("/0/lookedAt").asText()).isEqualTo(UPDATED.toString());
        assertThat(read.at("/0/changes/0/kind").asText()).isEqualTo("PRIORITY");
        assertThat(read.at("/0/changes/0/to").asText()).isEqualTo("High");
        send(post(SITE + "/news"), "{\"issueIds\":[\"10001\"]}");
        verify(news).news("connection", "cloud", ImmutableList.of("10001"), false);
        assertThat(send(post(SITE + "/looks"), "{\"issueIds\":[\"10001\"]}").at("/0/issueId").asText()).isEqualTo("10001");
    }

    @Test
    void sprintsBoardsAndPeopleAreFoundForTheFilters()
            throws Exception
    {
        when(jira.findBoards("connection", "cloud", "pro & co")).thenReturn(ImmutableList.of(new JiraDtos.Board(7, "Product", "scrum")));
        mvc.perform(get(SITE + "/boards").param("name", "pro & co")).andExpect(status().isOk());
        verify(jira).findBoards("connection", "cloud", "pro & co");
        mvc.perform(get(SITE + "/people").param("name", "dana")).andExpect(status().isOk());
        verify(jira).findPeople("connection", "cloud", "dana");
        mvc.perform(get(SITE + "/sprints")).andExpect(status().isOk());
        verify(jira).sprints("connection", "cloud", Optional.empty(), false);
        mvc.perform(post(SITE + "/sprints/refresh").param("boardId", "7")).andExpect(status().isOk());
        verify(jira).sprints("connection", "cloud", Optional.of(7L), true);
    }

    private JsonNode send(MockHttpServletRequestBuilder request, String body)
            throws Exception
    {
        return mapper.readTree(mvc.perform(request.contentType(MediaType.APPLICATION_JSON).content(body)).andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString());
    }

    @Test
    void configAndSignInRoutesTakeNoRendererOrigin()
            throws Exception
    {
        when(connections.configured()).thenReturn(true);
        JsonNode config = mapper.readTree(mvc.perform(get("/api/jira/config")).andExpect(status().isOk()).andReturn().getResponse().getContentAsString());
        assertThat(config.path("configured").asBoolean()).isTrue();
        JiraDtos.Connection pending = new JiraDtos.Connection("connection", "pending", ImmutableList.of(), Optional.of("https://broker.example/oauth/start"),
                Optional.of("ABCD1234"), Optional.empty(), Optional.empty(), Optional.empty(), "oauth", Optional.empty());
        when(connections.connect()).thenReturn(pending);
        when(connections.reconnect("connection")).thenReturn(pending);
        mvc.perform(post("/api/jira/connections")).andExpect(status().isOk());
        verify(connections).connect();
        mvc.perform(post("/api/jira/connections/connection/reconnect")).andExpect(status().isOk());
        verify(connections).reconnect("connection");
    }

    @Test
    void bindsTokenSetupAndReplacementWithoutExposingTheSecret()
            throws Exception
    {
        JiraDtos.Connection connected = new JiraDtos.Connection("connection", "connected",
                ImmutableList.of(new JiraDtos.Site("cloud", "Example", "https://example.atlassian.net")), Optional.empty(), Optional.empty(), Optional.empty(),
                Optional.of(new JiraDtos.Account("account", "Alice", Optional.empty())), Optional.empty(), "api_token", Optional.of("alice@example.com"));
        JiraController.Token request = new JiraController.Token("https://example.atlassian.net", "alice@example.com", "private-token-secret");
        when(connections.connectToken(request.siteUrl(), request.email(), request.token())).thenReturn(connected);
        when(connections.replaceToken("connection", request.siteUrl(), request.email(), request.token())).thenReturn(connected);
        String created = mvc.perform(post("/api/jira/connections/token").contentType(MediaType.APPLICATION_JSON).content(mapper.writeValueAsString(request)))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
        assertThat(created).contains("api_token", "alice@example.com").doesNotContain(request.token());
        String replaced = mvc.perform(put("/api/jira/connections/connection/token").contentType(MediaType.APPLICATION_JSON).content(mapper.writeValueAsString(request)))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
        assertThat(replaced).doesNotContain(request.token());
        assertThat(request.toString()).doesNotContain(request.token());
        verify(connections).replaceToken("connection", request.siteUrl(), request.email(), request.token());
        String malformed = mvc.perform(post("/api/jira/connections/token").contentType(MediaType.APPLICATION_JSON)
                        .content("{\"token\":{\"private-token-secret\":true}}"))
                .andExpect(status().isBadRequest()).andReturn().getResponse().getContentAsString();
        assertThat(malformed).contains("Invalid Jira request body").doesNotContain("private-token-secret");
    }

    @Test
    void preservesNullAndPrimitiveEditValuesAndVersion()
            throws Exception
    {
        Map<String, Object> fields = new LinkedHashMap<>();
        fields.put("assignee", null);
        fields.put("labels", ImmutableList.of("bug", "sprint"));
        fields.put("priority", "2");
        fields.put("duedate", "2026-09-30");
        when(jira.update("connection", "cloud", "10001", UPDATED, fields)).thenReturn(detail());
        mvc.perform(patch(ISSUE).contentType(MediaType.APPLICATION_JSON)
                        .content(mapper.writeValueAsString(ImmutableMap.of("fields", fields, "expectedUpdatedAt", UPDATED))))
                .andExpect(status().isOk());
        verify(jira).update("connection", "cloud", "10001", UPDATED, fields);
        Map<String, Object> transitionFields = ImmutableMap.of("resolution", "1", "summary", "Deliver selection");
        when(jira.transition("connection", "cloud", "10001", UPDATED, "31", transitionFields)).thenReturn(detail());
        mvc.perform(post(ISSUE + "/transitions").contentType(MediaType.APPLICATION_JSON)
                        .content(mapper.writeValueAsString(ImmutableMap.of("transitionId", "31", "fields", transitionFields, "expectedUpdatedAt", UPDATED))))
                .andExpect(status().isOk());
        verify(jira).transition("connection", "cloud", "10001", UPDATED, "31", transitionFields);
    }

    @Test
    void bindsSprintCommentAndEpicCommandsWithoutLosingNullBacklog()
            throws Exception
    {
        when(jira.move("connection", "cloud", "10001", UPDATED, Optional.empty())).thenReturn(detail());
        mvc.perform(post(ISSUE + "/sprint").contentType(MediaType.APPLICATION_JSON)
                        .content("{\"sprintId\":null,\"expectedUpdatedAt\":\"" + UPDATED + "\"}"))
                .andExpect(status().isOk());
        verify(jira).move("connection", "cloud", "10001", UPDATED, Optional.empty());
        when(jira.move("connection", "cloud", "10001", UPDATED, Optional.of(8L))).thenReturn(detail());
        mvc.perform(post(ISSUE + "/sprint").contentType(MediaType.APPLICATION_JSON)
                        .content(mapper.writeValueAsString(ImmutableMap.of("sprintId", 8, "expectedUpdatedAt", UPDATED))))
                .andExpect(status().isOk());
        verify(jira).move("connection", "cloud", "10001", UPDATED, Optional.of(8L));
        Map<String, String> mentions = ImmutableMap.of("@Sam Lee", "712020:sam");
        when(jira.comment("connection", "cloud", "10001", "@Sam Lee ready for review", mentions, "request-1234567890", Optional.empty())).thenReturn(detail());
        mvc.perform(post(ISSUE + "/comments").contentType(MediaType.APPLICATION_JSON)
                        .content(mapper.writeValueAsString(ImmutableMap.of("body", "@Sam Lee ready for review", "mentions", mentions, "operationId", "request-1234567890"))))
                .andExpect(status().isOk());
        verify(jira).comment("connection", "cloud", "10001", "@Sam Lee ready for review", mentions, "request-1234567890", Optional.empty());
        when(jira.comment("connection", "cloud", "10001", "Agreed", ImmutableMap.of(), "request-1234567891", Optional.of("5"))).thenReturn(detail());
        mvc.perform(post(ISSUE + "/comments").contentType(MediaType.APPLICATION_JSON)
                        .content(mapper.writeValueAsString(ImmutableMap.of("body", "Agreed", "mentions", ImmutableMap.of(), "operationId", "request-1234567891", "parentId", "5"))))
                .andExpect(status().isOk());
        verify(jira).comment("connection", "cloud", "10001", "Agreed", ImmutableMap.of(), "request-1234567891", Optional.of("5"));
        when(jira.editComment("connection", "cloud", "10001", "5", "Updated @Sam Lee", mentions, "2026-09-26T01:00:00.000+0000")).thenReturn(detail());
        mvc.perform(put(ISSUE + "/comments/5").contentType(MediaType.APPLICATION_JSON)
                        .content(mapper.writeValueAsString(ImmutableMap.of("body", "Updated @Sam Lee", "mentions", mentions, "expectedUpdated", "2026-09-26T01:00:00.000+0000"))))
                .andExpect(status().isOk());
        verify(jira).editComment("connection", "cloud", "10001", "5", "Updated @Sam Lee", mentions, "2026-09-26T01:00:00.000+0000");
        when(jira.epic("connection", "cloud", "10001", true)).thenReturn(detail());
        mvc.perform(put(ISSUE + "/epic").contentType(MediaType.APPLICATION_JSON).content("{\"isEpic\":true}"))
                .andExpect(status().isOk());
        verify(jira).epic("connection", "cloud", "10001", true);
        when(jira.assignWorkspace("connection", "cloud", "10001", "workspace")).thenReturn(detail());
        mvc.perform(put(ISSUE + "/workspace").contentType(MediaType.APPLICATION_JSON).content("{\"workspaceId\":\"workspace\"}"))
                .andExpect(status().isOk());
        verify(jira).assignWorkspace("connection", "cloud", "10001", "workspace");
    }

    @Test
    void unlinksTheExactTaskTheUserSaw()
            throws Exception
    {
        when(jira.unlinkTask("connection", "cloud", "10001", "task-id")).thenReturn(detail());
        mvc.perform(delete(ISSUE + "/task/task-id")).andExpect(status().isOk());
        verify(jira).unlinkTask("connection", "cloud", "10001", "task-id");
    }

    @Test
    void resolvesATicketLinkKeyOnlyThroughExplicitRefresh()
            throws Exception
    {
        when(jira.refreshIssueByKey("connection", "cloud", "APP-7")).thenReturn(detail().issue());
        JsonNode issue = mapper.readTree(mvc.perform(post(SITE + "/keys/APP-7/refresh")).andExpect(status().isOk()).andReturn().getResponse().getContentAsString());
        assertThat(issue.path("id").asText()).isEqualTo("10001");
        verify(jira).refreshIssueByKey("connection", "cloud", "APP-7");
    }

    @Test
    void childAndLinkRoutesReachJiraOnlyThroughPosts()
            throws Exception
    {
        mvc.perform(post(SITE + "/link-types")).andExpect(status().isOk());
        verify(jira).linkTypes("connection", "cloud");
        mvc.perform(post(ISSUE + "/local-children").contentType(MediaType.APPLICATION_JSON)
                        .content("{\"id\":\"child-id\",\"title\":\"Add the flag\",\"description\":\"Preserve context\"}"))
                .andExpect(status().isOk());
        verify(jira).createLocalChild("connection", "cloud", "10001", "child-id", "Add the flag", "Preserve context");
        mvc.perform(post(ISSUE + "/links").contentType(MediaType.APPLICATION_JSON).content("{\"typeId\":\"10000\",\"outward\":false,\"key\":\"APP-8\"}"))
                .andExpect(status().isOk());
        verify(jira).link("connection", "cloud", "10001", "10000", false, "APP-8");
    }

    private static JiraDtos.Detail detail()
    {
        JiraIssue issue = new JiraIssue("connection", "cloud", "10001", "APP-7", "https://example.atlassian.net/browse/APP-7", "Selection", "Body",
                "Story", new JiraDtos.Status("3", "In progress", "indeterminate"), Optional.empty(), ImmutableList.of(), Optional.empty(), Optional.empty(), false, false,
                UPDATED, Optional.empty(), Optional.empty(), ImmutableList.of(), false, Optional.empty(), Optional.empty());
        return JiraDtos.Detail.builder().issue(issue).fetchedAt(Optional.of(UPDATED)).build();
    }
}
