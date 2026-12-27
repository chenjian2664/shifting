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
package io.github.shiftinglabs.shifting.integration.jira.impl;

import com.fasterxml.jackson.core.StreamReadFeature;
import com.fasterxml.jackson.databind.DeserializationFeature;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.MapperFeature;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.cfg.CoercionAction;
import com.fasterxml.jackson.databind.cfg.CoercionInputShape;
import com.fasterxml.jackson.databind.json.JsonMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.fasterxml.jackson.databind.type.LogicalType;
import com.fasterxml.jackson.datatype.jdk8.Jdk8Module;
import com.google.common.collect.ImmutableList;
import com.google.common.collect.ImmutableMap;
import com.google.common.collect.ImmutableSet;
import io.github.shiftinglabs.shifting.core.domain.RecentReason;
import io.github.shiftinglabs.shifting.core.domain.StableIds;
import io.github.shiftinglabs.shifting.core.store.AppSettingsStore;
import io.github.shiftinglabs.shifting.integration.jira.JiraClient.TicketId;
import io.github.shiftinglabs.shifting.integration.jira.JiraDtos;
import io.github.shiftinglabs.shifting.integration.jira.JiraIssue;
import io.github.shiftinglabs.shifting.integration.jira.JiraIssueContext;
import io.github.shiftinglabs.shifting.integration.jira.JiraQuery;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.EnumSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.mockito.ArgumentMatchers;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

import java.math.BigDecimal;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeoutException;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;

import static java.util.concurrent.TimeUnit.MILLISECONDS;
import static java.util.concurrent.TimeUnit.SECONDS;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.argThat;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.ArgumentMatchers.startsWith;
import static org.mockito.Mockito.clearInvocations;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.doReturn;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

class TestDefaultJiraClient
{
    private static final Instant UPDATED = Instant.parse("2026-09-26T01:00:00Z");
    private final ObjectMapper mapper = new ObjectMapper().findAndRegisterModules();
    private final DefaultJiraConnections remote = mock(DefaultJiraConnections.class);
    private final AppSettingsStore settings = mock(AppSettingsStore.class);
    private final JiraCache cache = new JiraCache(settings, mapper);
    private final JiraIssueContext context = mock(JiraIssueContext.class);
    private final DefaultJiraClient jira = new DefaultJiraClient(remote, cache, new JiraActivityLog(cache), context, new JiraSiteFields(remote), responses());
    private final Map<String, String> saved = new ConcurrentHashMap<>();

    @AfterEach
    void stopReads()
    {
        jira.close();
    }

    @BeforeEach
    void setup()
            throws Exception
    {
        doAnswer(call -> {
            call.<Runnable>getArgument(5).run();
            return remote.request(call.getArgument(0), call.getArgument(1), call.getArgument(2), call.getArgument(3), call.getArgument(4));
        }).when(remote).request(anyString(), anyString(), anyString(), anyString(), any(), any());
        when(context.metadata(any())).thenAnswer(call -> call.getArgument(0));
        when(settings.get(anyString())).thenAnswer(call -> Optional.ofNullable(saved.get(call.getArgument(0))));
        when(settings.keys(anyString(), anyString())).thenCallRealMethod();
        when(settings.keysHolding(anyString(), any())).thenCallRealMethod();
        when(settings.keys(anyString())).thenAnswer(call -> saved.keySet().stream().filter(key -> key.startsWith(call.getArgument(0))).collect(ImmutableList.toImmutableList()));
        doAnswer(call -> {
            saved.put(call.getArgument(0), call.getArgument(1));
            return null;
        }).when(settings).put(anyString(), anyString());
        doAnswer(call -> {
            saved.remove(call.<String>getArgument(0));
            return null;
        }).when(settings).delete(anyString());
        // The site is watched already, in the shape older releases saved it, so listing tickets starts no read of its own.
        saved.put("jira.scopes", "[{\"connectionId\":\"connection\",\"cloudId\":\"cloud\",\"boardId\":82,\"mine\":false}]");
        when(remote.site("connection", "cloud")).thenReturn(new JiraDtos.Site("cloud", "Example", "https://example.atlassian.net"));
        when(remote.get("connection")).thenReturn(new JiraDtos.Connection("connection", "connected", ImmutableList.of(), Optional.empty(), Optional.empty(), Optional.empty(),
                Optional.of(new JiraDtos.Account("me", "Me", Optional.empty())), Optional.empty(), "api_token", Optional.of("me@example.com")));
        when(remote.request(eq("connection"), eq("cloud"), anyString(), eq("GET"), any())).thenAnswer(call -> {
            String path = call.getArgument(2);
            if (path.startsWith("/rest/api/3/issue/1001?")) {
                return ticket();
            }
            if (path.startsWith("/rest/api/3/search/jql")) {
                return json("{\"issues\":[]}");
            }
            if (path.contains("/comment?")) {
                return json("{\"comments\":[],\"total\":0}");
            }
            if (path.contains("/transitions")) {
                return json("{\"transitions\":[]}");
            }
            if (path.endsWith("/remotelink")) {
                return json("[]");
            }
            if (path.equals("/rest/api/3/field")) {
                return json("""
                        [{"id":"customfield_20","name":"Sprint","schema":{"type":"array","items":"json","custom":"com.pyxis.greenhopper.jira:gh-sprint"}},
                         {"id":"customfield_30","name":"Team","schema":{"type":"team","custom":"com.atlassian.jira.plugin.system.customfieldtypes:atlassian-team"}}]
                        """);
            }
            if (path.endsWith("/editmeta")) {
                return json("{\"fields\":{\"assignee\":{\"schema\":{\"type\":\"user\"},\"allowedValues\":[{\"accountId\":\"alice\",\"displayName\":\"Alice\"}]}}}");
            }
            if (path.contains("/user/assignable")) {
                return json("[]");
            }
            throw new AssertionError("Unexpected request " + path);
        });
    }

    @ParameterizedTest
    @ValueSource(strings = {
            "{}", "[]", "{\"values\":{}}", "{\"values\":[null]}", "{\"values\":[{}]}",
            "{\"values\":[{\"id\":1,\"name\":123,\"type\":\"scrum\"}]}",
            "{\"values\":[{\"id\":1.5,\"name\":\"Board\",\"type\":\"scrum\"}]}",
            "{\"values\":[],\"isLast\":\"true\"}", "{\"values\":[],\"total\":1.5}", "{\"values\":[],\"total\":-1}"})
    void malformedBoardPagesFail(String response)
            throws Exception
    {
        doReturn(json(response)).when(remote).request(eq("connection"), eq("cloud"), startsWith("/rest/agile/1.0/board?"), eq("GET"), any());
        assertThatThrownBy(() -> jira.findBoards("connection", "cloud", "pro")).isInstanceOfSatisfying(ResponseStatusException.class,
                failure -> assertThat(failure.getStatusCode()).isEqualTo(HttpStatus.BAD_GATEWAY));
    }

    @Test
    void boardsAndPeopleAreFoundByNameInOneRequest()
            throws Exception
    {
        doReturn(json("{\"values\":[{\"id\":7,\"name\":\"Product\",\"type\":\"scrum\",\"location\":{}}],\"isLast\":false,\"total\":300}"))
                .when(remote).request("connection", "cloud", "/rest/agile/1.0/board?name=pro%20%26%20co&maxResults=20", "GET", Optional.empty());
        assertThat(jira.findBoards("connection", "cloud", " pro & co ")).containsExactly(new JiraDtos.Board(7, "Product", "scrum"));
        doReturn(json("""
                [{"accountId":"dana","displayName":"Dana","active":true,"accountType":"atlassian"},{"accountId":"old","displayName":"Dan","active":false},
                 {"accountId":"bot","displayName":"Dan bot","accountType":"app"}]
                """)).when(remote).request("connection", "cloud", "/rest/api/3/user/search?query=dan&maxResults=20", "GET", Optional.empty());
        assertThat(jira.findPeople("connection", "cloud", "dan")).containsExactly(new JiraDtos.Person("dana", "Dana", Optional.empty()));
        assertThatThrownBy(() -> jira.findPeople("connection", "cloud", " ")).isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    void aWorkTypeHasTheStatusesOfItsOwnWorkflow()
            throws Exception
    {
        doReturn(json("""
                [{"id":"10001","name":"Story","subtask":false,"statuses":[{"id":"1","name":"To do","statusCategory":{"id":2,"key":"new"}},
                 {"id":"5","name":"Done","statusCategory":{"id":3,"key":"done"}}]},
                 {"id":"10002","name":"Bug","subtask":false,"statuses":[{"id":"6","name":"Fixed"}]}]
                """)).when(remote).request("connection", "cloud", "/rest/api/3/project/ENG/statuses", "GET", Optional.empty());
        assertThat(jira.statuses("connection", "cloud", "ENG", "Story")).containsExactly(new JiraDtos.Status("1", "To do", "new"), new JiraDtos.Status("5", "Done", "done"));
        assertThat(jira.statuses("connection", "cloud", "ENG", "Bug")).containsExactly(new JiraDtos.Status("6", "Fixed", ""));
        assertThat(jira.statuses("connection", "cloud", "ENG", "Spike")).as("a type that was renamed since the ticket was read").extracting(JiraDtos.Status::name)
                .containsExactly("To do", "Done", "Fixed");
    }

    @Test
    void cacheReadsNeverFetchCredentialsOrRemoteData()
            throws Exception
    {
        JiraIssue issue = JiraMapping.issue("connection", "cloud", "https://example.atlassian.net", ticket());
        cache.write("connection.cloud.issue.1001", issue);
        assertThat(jira.issue("connection", "cloud", "1001").title()).isEqualTo("A ticket");
        verifyNoInteractions(remote);
    }

    @Test
    void cachedSearchSkipsRemovedConnectionsWhileExistingLinksKeepTheirTickets()
            throws Exception
    {
        JiraIssue kept = JiraMapping.issue("connection", "cloud", "https://example.atlassian.net", ticket());
        JiraIssue removed = JiraMapping.issue("disconnected", "cloud", "https://example.atlassian.net", completedTicket("3001"));
        cache.write("connection.cloud.issue.1001", kept);
        cache.write("disconnected.cloud.issue.3001", removed);
        JiraDtos.Connection connection = remote.get("connection");
        when(remote.list()).thenReturn(ImmutableList.of(connection));

        assertThat(jira.searchableCachedIssues()).containsExactly(kept);
        assertThat(jira.cachedIssues()).containsExactlyInAnyOrder(kept, removed);
        verify(remote, never()).request(anyString(), anyString(), anyString(), anyString(), any());
    }

    @Test
    void aSavedTicketComesFromAnAccountThatCanOpenItAndThenFromTheNewestCopy()
            throws Exception
    {
        ObjectNode moved = (ObjectNode) ticket();
        ((ObjectNode) moved.path("fields")).put("updated", "2026-10-01T00:00:00.000+0000");
        ImmutableMap.of("a-removed", moved, "b-ended", moved, "c-old", ticket(), "d-new", moved).forEach((account, ticket) ->
                cache.write(account + ".cloud.issue.1001", JiraMapping.issue(account, "cloud", "https://example.atlassian.net", ticket)));
        JiraDtos.Connection ended = connection("b-ended", "error");

        doReturn(ImmutableList.of(ended, connection("c-old", "connected"), connection("d-new", "connected"))).when(remote).list();
        assertThat(jira.cachedIssue("cloud", "1001")).map(JiraIssue::connectionId).contains("d-new");
        doReturn(ImmutableList.of(ended, connection("c-old", "connected"))).when(remote).list();
        assertThat(jira.cachedIssue("cloud", "1001")).map(JiraIssue::connectionId).contains("c-old");
        doReturn(ImmutableList.of(ended)).when(remote).list();
        assertThat(jira.cachedIssue("cloud", "1001")).map(JiraIssue::connectionId).contains("b-ended");
        doReturn(ImmutableList.of()).when(remote).list();
        assertThat(jira.cachedIssue("cloud", "1001")).isEmpty();
    }

    private static JiraDtos.Connection connection(String id, String state)
    {
        return new JiraDtos.Connection(id, state, ImmutableList.of(), Optional.empty(), Optional.empty(), Optional.empty(), Optional.empty(), Optional.empty(), "api_token",
                Optional.empty());
    }

    @Test
    void linkedTicketReadsAreBoundToTheOriginalConnectionAndSite()
            throws Exception
    {
        JiraIssue kept = JiraMapping.issue("connection", "cloud", "https://example.atlassian.net", ticket());
        cache.write("connection.cloud.issue.1001", kept);
        saved.put("jira.other.cloud.issue.1001", "unrelated body");
        saved.put("jira.connection.another.issue.1001", "unrelated body");
        doReturn(ImmutableList.of(remote.get("connection"))).when(remote).list();

        assertThat(jira.cachedIssues("connection", "cloud")).containsExactly(kept);
        assertThat(jira.cachedIssues("other", "cloud")).isEmpty();
        verify(settings, never()).get("jira.other.cloud.issue.1001");
        verify(settings, never()).get("jira.connection.another.issue.1001");
    }

    @Test
    void targetedCatalogReadRetainsTheNewestSnapshotAcrossCredentialsAndSkipsUnrelatedBodies()
            throws Exception
    {
        JiraIssue old = JiraMapping.issue("connection", "cloud", "https://example.atlassian.net", ticket());
        ObjectNode updated = (ObjectNode) ticket();
        ((ObjectNode) updated.path("fields")).put("updated", "2026-10-01T00:00:00.000+0000");
        JiraIssue fresh = JiraMapping.issue("disconnected", "cloud", "https://example.atlassian.net", updated);
        cache.write("connection.cloud.issue.1001", old);
        cache.write("disconnected.cloud.issue.1001", fresh);
        saved.put("jira.connection.cloud.issue.1002", "unrelated body");
        assertThat(jira.cachedIssues(ImmutableSet.of(new TicketId("cloud", "1001")))).containsExactly(fresh);
        verify(settings, never()).get("jira.connection.cloud.issue.1002");
        verifyNoInteractions(remote);
    }

    @Test
    void attentionIncludesTheAccountsOwnTicketsOfConnectedSitesWithoutRemoteReads()
            throws Exception
    {
        String mine = mapper.writeValueAsString(JiraQuery.ALL_MINE);
        saved.put("jira.watched", "[{\"connectionId\":\"connection\",\"cloudId\":\"cloud\",\"query\":" + mine + "},"
                + "{\"connectionId\":\"disconnected\",\"cloudId\":\"cloud\",\"query\":" + mine + "}]");
        JiraIssue unassigned = JiraMapping.issue("connection", "cloud", "https://example.atlassian.net", ticket());
        JiraIssue doneParent = JiraMapping.issue("connection", "cloud", "https://example.atlassian.net", assigned(completedTicket("2001"), "me")).withChildren(true);
        JiraIssue theirs = JiraMapping.issue("connection", "cloud", "https://example.atlassian.net", assigned(completedTicket("4001"), "alice"));
        when(context.metadata(argThat(issue -> issue != null && issue.id().equals("2001"))))
                .thenAnswer(call -> ((JiraIssue) call.getArgument(0)).withMetadata(true, Optional.of(new JiraDtos.TaskLink("task", "workspace", true)), Optional.empty()));
        cache.write("connection.cloud.issue.1001", unassigned);
        cache.write("connection.cloud.issue.2001", doneParent);
        cache.write("connection.cloud.issue.4001", theirs);
        String list = ".cloud.list." + StableIds.stableId(JiraQuery.ALL_MINE.toString());
        cache.write("connection" + list,
                new JiraDtos.IssuePage(ImmutableList.of(unassigned, doneParent, theirs), Optional.of(UPDATED), Optional.empty(), Optional.empty()));
        JiraIssue disconnected = JiraMapping.issue("disconnected", "cloud", "https://example.atlassian.net", completedTicket("3001"));
        cache.write("disconnected.cloud.issue.3001", disconnected);
        cache.write("disconnected" + list, new JiraDtos.IssuePage(ImmutableList.of(disconnected), Optional.of(UPDATED), Optional.empty(), Optional.empty()));
        JiraDtos.Connection connection = remote.get("connection");
        when(remote.list()).thenReturn(ImmutableList.of(connection));

        List<JiraIssue> attention = jira.attention();
        assertThat(attention).extracting(JiraIssue::id).containsExactly("2001");
        assertThat(attention.getLast().assignee().map(JiraDtos.Person::accountId)).contains("me");
        assertThat(attention.getLast().isEpic()).isTrue();
        assertThat(attention.getLast().hasChildren()).isTrue();
        assertThat(attention.getLast().status().category()).isEqualTo("done");
        assertThat(attention.getLast().task()).contains(new JiraDtos.TaskLink("task", "workspace", true));
        verify(remote, never()).request(anyString(), anyString(), anyString(), anyString(), any());
    }

    @Test
    void aTicketSavedWithoutSayingWhetherItsTaskIsOverStillReads()
            throws Exception
    {
        JiraIssue linked = JiraMapping.issue("connection", "cloud", "https://example.atlassian.net", ticket())
                .withMetadata(false, Optional.of(new JiraDtos.TaskLink("task", "workspace", true)), Optional.empty());
        saved.put("jira.connection.cloud.issue.1001", cache.encode(linked).replace(",\"ended\":true", ""));
        assertThat(jira.issue("connection", "cloud", "1001").task()).contains(new JiraDtos.TaskLink("task", "workspace", false));
    }

    @Test
    void ticketLinkKeyResolvesToTheIssueIdItIsCachedUnder()
            throws Exception
    {
        doReturn(ticket()).when(remote).request(eq("connection"), eq("cloud"), startsWith("/rest/api/3/issue/ENG-7?"), eq("GET"), any());
        JiraDtos.Connection connection = remote.get("connection");
        when(remote.list()).thenReturn(ImmutableList.of(connection));
        assertThat(jira.projects()).isEmpty();
        assertThat(jira.refreshIssueByKey("connection", "cloud", "ENG-7").id()).isEqualTo("1001");
        assertThat(jira.projects()).containsExactly("ENG");
        assertThat(jira.projects("connection", "cloud")).containsExactly("ENG");
        assertThat(jira.projects("connection", "elsewhere")).isEmpty();
        assertThat(jira.cachedIssuesWithKey("ENG-7")).extracting(JiraIssue::id).containsExactly("1001");
        assertThat(jira.cachedIssuesWithKey("ENG-70")).isEmpty();
        assertThat(jira.issue("connection", "cloud", "1001").key()).isEqualTo("ENG-7");
        assertThatThrownBy(() -> jira.issue("connection", "cloud", "ENG-7")).isInstanceOf(ResponseStatusException.class);
        assertThatThrownBy(() -> jira.refreshIssueByKey("connection", "cloud", "1001")).isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    void aTicketsWebLinksComeWithItAndNeverCostTheTicket()
            throws Exception
    {
        doReturn(json("""
                [{"id":1,"relationship":"mentioned in","object":{"url":"https://wiki.example.com/limits","title":"Upload limits"}},
                 {"id":2,"object":{"url":"https://github.com/owner/repo/issues/31"}},{"id":3,"object":{"url":"","title":"Nowhere"}},{"id":4}]
                """)).when(remote).request("connection", "cloud", "/rest/api/3/issue/1001/remotelink", "GET", Optional.empty());

        ImmutableList<JiraDtos.WebLink> pages = ImmutableList.of(new JiraDtos.WebLink("Upload limits", "https://wiki.example.com/limits"),
                new JiraDtos.WebLink("", "https://github.com/owner/repo/issues/31"));
        assertThat(jira.detail("connection", "cloud", "1001", true).webLinks()).contains(pages);
        assertThat(jira.detail("connection", "cloud", "1001", false).webLinks()).as("as it was saved").contains(pages);

        doThrow(new ResponseStatusException(HttpStatus.FORBIDDEN)).when(remote).request("connection", "cloud", "/rest/api/3/issue/1001/remotelink", "GET", Optional.empty());
        JiraDtos.Detail without = jira.detail("connection", "cloud", "1001", true);
        assertThat(without.webLinks()).isEmpty();
        assertThat(without.issue().title()).isEqualTo("A ticket");
        // A copy from before they were read says so, too.
        saved.computeIfPresent("jira.connection.cloud.issue.1001.detail", (_, copy) -> copy.replaceFirst(",\"webLinks\":[^,}]*", ""));
        assertThat(jira.detail("connection", "cloud", "1001", false).webLinks()).isEmpty();
    }

    @Test
    void findsSavedTicketsByWhatTheirTextOrTheirCommentsHold()
            throws Exception
    {
        JiraDtos.Connection connection = remote.get("connection");
        when(remote.list()).thenReturn(ImmutableList.of(connection));
        JsonNode comment = json("""
                {"id":"1","author":{"accountId":"alice","displayName":"Alice"},"created":"2026-12-01T10:00:00.000+0000","body":{"type":"doc","version":1,"content":[
                  {"type":"paragraph","content":[{"type":"text","text":"Same as ENG-9, see my-org/my_repo#12 and "},
                   {"type":"inlineCard","attrs":{"url":"https://github.com/my-org/my_repo/pull/13"}}]}]}}
                """);
        JiraIssue ticket = JiraMapping.issue("connection", "cloud", "https://example.atlassian.net", ticket()).withComments(
                ImmutableList.of(JiraMapping.comment("https://example.atlassian.net", Optional.empty(), comment)), false);
        cache.write("connection.cloud.issue.1001", ticket);
        cache.write("connection.cloud.issue.1001.detail", ImmutableMap.of("said", "ENG-10"));
        cache.write("gone.cloud.issue.1002", JiraMapping.issue("gone", "cloud", "https://example.atlassian.net", completedTicket("1002")));

        // A text is saved as Markdown inside JSON, where a name has other signs in it, and an address has none.
        for (ImmutableList<String> parts : ImmutableList.of(ImmutableList.of("ENG-9"), ImmutableList.of("my-org/my_repo", "12"), ImmutableList.of("MY-ORG/MY_REPO", "13"),
                ImmutableList.of("example.atlassian.net"))) {
            assertThat(jira.cachedIssuesHolding(parts, _ -> true)).as("%s", parts).extracting(JiraIssue::id).containsExactly("1001");
        }
        assertThat(jira.cachedIssuesHolding(ImmutableList.of("ENG-10"), _ -> true)).as("only what is the ticket's own").isEmpty();
        // Nothing more is read of one that nobody wants.
        clearInvocations(context);
        assertThat(jira.cachedIssuesHolding(ImmutableList.of("ENG-9"), _ -> false)).isEmpty();
        verify(context, never()).metadata(any());
    }

    @Test
    void childSearchPreventsTreatingParentStoryAsLeaf()
            throws Exception
    {
        when(remote.request(eq("connection"), eq("cloud"), startsWith("/rest/api/3/search/jql"), eq("GET"), any()))
                .thenReturn(json("{\"issues\":[{\"id\":\"1002\"}]}"));
        assertThat(jira.refreshIssue("connection", "cloud", "1001").hasChildren()).isTrue();
        when(remote.request(eq("connection"), eq("cloud"), startsWith("/rest/api/3/search/jql"), eq("GET"), any()))
                .thenReturn(json("{\"issues\":[]}"));
        assertThat(jira.refreshIssue("connection", "cloud", "1001").hasChildren()).isFalse();
    }

    @Test
    void detailListsChildrenAndLinksAsThisTicketReadsThem()
            throws Exception
    {
        assertThat(jira.detail("connection", "cloud", "1001", true).children()).isEmpty();
        verify(remote).request(eq("connection"), eq("cloud"), startsWith("/rest/api/3/search/jql"), eq("GET"), any());

        ObjectNode parent = (ObjectNode) ticket();
        ((ObjectNode) parent.path("fields")).set("subtasks", json("[{\"id\":\"1002\"}]"));
        ((ObjectNode) parent.path("fields")).set("issuelinks", json("""
                [{"id":"1","type":{"inward":"is blocked by","outward":"blocks"},"outwardIssue":{"id":"2001","key":"ENG-9","fields":{"summary":"Blocked"}}},
                 {"id":"2","type":{"inward":"is blocked by","outward":"blocks"},"inwardIssue":{"id":"2002","key":"ENG-10","fields":{"summary":"Blocker"}}}]
                """));
        doReturn(parent).when(remote).request(eq("connection"), eq("cloud"), startsWith("/rest/api/3/issue/1001?"), eq("GET"), any());
        List<String> searches = new ArrayList<>();
        when(remote.request(eq("connection"), eq("cloud"), startsWith("/rest/api/3/search/jql"), eq("GET"), any())).thenAnswer(call -> {
            searches.add(URLDecoder.decode(call.getArgument(2), StandardCharsets.UTF_8));
            return json("""
                    {"issues":[{"id":"1002","key":"ENG-8","fields":{"summary":"Add the flag","issuetype":{"name":"Subtask"},"priority":{"id":"2","name":"P2"},
                      "status":{"id":"3","name":"In Progress","statusCategory":{"key":"indeterminate"}},"assignee":{"accountId":"alice","displayName":"Alice"}}}],
                     "nextPageToken":"next"}
                    """);
        });

        JiraDtos.Detail detail = jira.detail("connection", "cloud", "1001", true);
        assertThat(searches).singleElement().asString().contains("parent = 1001 ORDER BY created ASC", "fields=summary,issuetype,status,priority,assignee");
        assertThat(detail.children()).containsExactly(
                new JiraDtos.RelatedIssue("1002", "ENG-8", "Add the flag", "Subtask", new JiraDtos.Status("3", "In Progress", "indeterminate"),
                        Optional.of(new JiraDtos.Choice("2", "P2")), Optional.of(new JiraDtos.Person("alice", "Alice", Optional.empty()))));
        assertThat(detail.childrenTruncated()).isTrue();
        assertThat(detail.links()).extracting(link -> link.relation() + " " + link.issue().key()).containsExactly("blocks ENG-9", "is blocked by ENG-10");
        JiraDtos.Detail cached = jira.detail("connection", "cloud", "1001", false);
        assertThat(cached.children()).isEqualTo(detail.children());
        assertThat(cached.links()).isEqualTo(detail.links());
    }

    @Test
    void detailShowsNamedRichTextCustomFields()
            throws Exception
    {
        ObjectNode value = (ObjectNode) ticket();
        ((ObjectNode) value.path("fields")).setAll((ObjectNode) json("""
                {"customfield_1":{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"Tested on 8 workers"}]}]},
                 "customfield_2":"single line","customfield_3":{"type":"doc","content":[]},"customfield_4":null}
                """));
        value.set("names", json("{\"customfield_1\":\"Additional Context\",\"customfield_2\":\"Team note\",\"customfield_3\":\"Feature Description\"}"));
        List<String> reads = new ArrayList<>();
        doAnswer(call -> {
            reads.add(URLDecoder.decode(call.getArgument(2), StandardCharsets.UTF_8));
            return value;
        }).when(remote).request(eq("connection"), eq("cloud"), startsWith("/rest/api/3/issue/1001?"), eq("GET"), any());

        List<JiraDtos.RichTextField> expected = ImmutableList.of(new JiraDtos.RichTextField("customfield_1", "Additional Context", "Tested on 8 workers"));
        assertThat(jira.detail("connection", "cloud", "1001", true).richTextFields()).isEqualTo(expected);
        assertThat(reads).singleElement().asString().contains("fields=*all,-comment,-worklog", "expand=names,schema,changelog");
        assertThat(jira.detail("connection", "cloud", "1001", false).richTextFields()).isEqualTo(expected);
    }

    @Test
    void detailShowsReporterProjectPeopleAndTeamFields()
            throws Exception
    {
        ObjectNode value = (ObjectNode) ticket();
        ((ObjectNode) value.path("fields")).setAll((ObjectNode) json("""
                {"project":{"key":"ENG","name":"Engineering"},"reporter":{"accountId":"ana","displayName":"Ana"},
                 "parent":{"id":"1000","key":"ENG-1","fields":{"summary":"Storage catalogs","issuetype":{"name":"Epic"}}},
                 "customfield_1":[{"accountId":"vic","displayName":"Vic"}],"customfield_2":{"accountId":"sam","displayName":"Sam"},"customfield_3":[],
                 "customfield_4":{"id":"t1","name":"ENG-Platform","title":"ENG-Platform"},"customfield_5":{"id":"7","value":"Option"}}
                """));
        value.set("names", json("{\"customfield_1\":\"Co-Assignee(s)\",\"customfield_2\":\"Approver\",\"customfield_4\":\"Team\",\"customfield_5\":\"Areas\"}"));
        value.set("schema", json("{\"customfield_4\":{\"type\":\"team\",\"custom\":\"com.atlassian.jira.plugin.system.customfieldtypes:atlassian-team\"}}"));
        List<String> reads = new ArrayList<>();
        doAnswer(call -> {
            reads.add(URLDecoder.decode(call.getArgument(2), StandardCharsets.UTF_8));
            return value;
        }).when(remote).request(eq("connection"), eq("cloud"), startsWith("/rest/api/3/issue/1001?"), eq("GET"), any());

        JiraDtos.Detail detail = jira.detail("connection", "cloud", "1001", true);
        assertThat(reads).singleElement().asString().contains("expand=names,schema");
        assertThat(detail.project()).contains("Engineering");
        assertThat(detail.reporter()).contains(new JiraDtos.Person("ana", "Ana", Optional.empty()));
        assertThat(detail.issue().parent()).contains(new JiraDtos.Parent("1000", "ENG-1", "Storage catalogs", Optional.of("Epic")));
        assertThat(detail.peopleFields()).containsExactly(
                new JiraDtos.PeopleField("customfield_2", "Approver", ImmutableList.of(new JiraDtos.Person("sam", "Sam", Optional.empty()))),
                new JiraDtos.PeopleField("customfield_1", "Co-Assignee(s)", ImmutableList.of(new JiraDtos.Person("vic", "Vic", Optional.empty()))));
        assertThat(detail.teamFields()).containsExactly(new JiraDtos.TeamField("customfield_4", "Team", "ENG-Platform"));
        assertThat(jira.detail("connection", "cloud", "1001", false).peopleFields()).isEqualTo(detail.peopleFields());

        // A detail cached before these fields existed still opens, without them.
        String key = "jira.connection.cloud.issue.1001.detail";
        ObjectNode cached = (ObjectNode) json(saved.get(key));
        cached.remove(ImmutableList.of("project", "reporter", "peopleFields", "teamFields"));
        saved.put(key, cached.toString());
        JiraDtos.Detail legacy = jira.detail("connection", "cloud", "1001", false);
        assertThat(legacy.project()).isEmpty();
        assertThat(legacy.reporter()).isEmpty();
        assertThat(legacy.peopleFields()).isEmpty();
        assertThat(legacy.teamFields()).isEmpty();
    }

    @Test
    void linksPutThisTicketOnTheSideItsRelationReads()
            throws Exception
    {
        doReturn(json("{\"issueLinkTypes\":[{\"id\":\"10000\",\"name\":\"Blocks\",\"inward\":\"is blocked by\",\"outward\":\"blocks\"}]}")).when(remote)
                .request("connection", "cloud", "/rest/api/3/issueLinkType", "GET", Optional.empty());
        assertThat(jira.linkTypes("connection", "cloud")).containsExactly(new JiraDtos.LinkType("10000", "Blocks", "is blocked by", "blocks"));
        jira.refreshIssue("connection", "cloud", "1001");

        jira.link("connection", "cloud", "1001", "10000", true, "ENG-9");
        verify(remote).request("connection", "cloud", "/rest/api/3/issueLink", "POST", Optional.of(ImmutableMap.of("type", ImmutableMap.of("id", "10000"),
                "inwardIssue", ImmutableMap.of("id", "1001"), "outwardIssue", ImmutableMap.of("key", "ENG-9"))));
        jira.link("connection", "cloud", "1001", "10000", false, "ENG-10");
        verify(remote).request("connection", "cloud", "/rest/api/3/issueLink", "POST", Optional.of(ImmutableMap.of("type", ImmutableMap.of("id", "10000"),
                "inwardIssue", ImmutableMap.of("key", "ENG-10"), "outwardIssue", ImmutableMap.of("id", "1001"))));
        assertThatThrownBy(() -> jira.link("connection", "cloud", "1001", "10000", true, "ENG-7")).hasMessageContaining("itself");
        assertThatThrownBy(() -> jira.link("connection", "cloud", "1001", "10000", true, "eng-9")).isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    void staleEditNeverSendsMutation()
    {
        assertThatThrownBy(() -> jira.update("connection", "cloud", "1001", UPDATED.minusSeconds(1), ImmutableMap.of("assignee", "alice")))
                .isInstanceOf(ResponseStatusException.class).hasMessageContaining("409");
        verify(remote, never()).request(anyString(), anyString(), anyString(), eq("PUT"), any());
        verify(context, never()).jiraAction(any(), any(), anyInt());
        verify(context, never()).wroteOnJira(any(), anyString(), anyString());
    }

    @Test
    void successfulWriteKeepsItsReceiptWhenRefreshingFails()
    {
        jira.detail("connection", "cloud", "1001", true);
        doThrow(new ResponseStatusException(HttpStatus.BAD_GATEWAY, "Unavailable")).when(remote)
                .request(eq("connection"), eq("cloud"), argThat(path -> path != null && path.contains("expand=")), eq("GET"), any());

        JiraDtos.Detail saved = jira.update("connection", "cloud", "1001", UPDATED, ImmutableMap.of("assignee", "alice"));

        assertThat(saved.error()).hasValueSatisfying(error -> assertThat(error).contains("Saved to Jira, but refreshing failed"));
        assertThat(saved.editableFields()).isEmpty();
        verify(remote).request(eq("connection"), eq("cloud"), eq("/rest/api/3/issue/1001"), eq("PUT"), any());
        verify(context).jiraAction(saved.issue(), RecentReason.EDITED, 0);
    }

    @Test
    void assigneeUsesAccountIdEvenWhenEditMetadataContainsUserChoices()
    {
        jira.update("connection", "cloud", "1001", UPDATED, ImmutableMap.of("assignee", "alice"));
        verify(context).jiraAction(argThat(issue -> issue.id().equals("1001")), eq(RecentReason.EDITED), eq(0));
        verify(remote).request("connection", "cloud", "/rest/api/3/issue/1001", "PUT",
                Optional.of(ImmutableMap.of("fields", ImmutableMap.of("assignee", ImmutableMap.of("accountId", "alice")))));
    }

    @Test
    void everyKindOfFieldIsSentInTheShapeJiraTakes()
            throws Exception
    {
        doReturn(json("""
                {"fields":{
                  "summary":{"name":"Summary","schema":{"type":"string","system":"summary"},"required":true},
                  "fixVersions":{"name":"Fix versions","schema":{"type":"array","items":"version","system":"fixVersions"},"allowedValues":[{"id":"70","name":"1.8"}]},
                  "customfield_1":{"name":"Severity","schema":{"type":"option","custom":"x:select"},"allowedValues":[{"id":"5","value":"Major"}]},
                  "customfield_2":{"name":"Points","schema":{"type":"number","custom":"x:float"}},
                  "customfield_3":{"name":"Testers","schema":{"type":"array","items":"user","custom":"x:multiuserpicker"}},
                  "customfield_4":{"name":"Customer","schema":{"type":"string","custom":"x:textfield"}},
                  "customfield_5":{"name":"Asset","schema":{"type":"any","custom":"x:cmdb-object-cftype"}},
                  "customfield_6":{"name":"Rank","schema":{"type":"any","custom":"com.pyxis.greenhopper.jira:gh-lexo-rank"}},
                  "parent":{"name":"Parent","schema":{"type":"issuelink","system":"parent"}},
                  "labels":{"name":"Labels","schema":{"type":"array","items":"string","system":"labels"}}}}
                """)).when(remote).request("connection", "cloud", "/rest/api/3/issue/1001/editmeta", "GET", Optional.empty());
        Map<String, Object> changes = new LinkedHashMap<>();
        changes.put("fixVersions", ImmutableList.of("70"));
        changes.put("customfield_1", "5");
        changes.put("customfield_2", 3);
        changes.put("customfield_3", ImmutableList.of("alice"));
        changes.put("customfield_4", null);
        changes.put("parent", "ENG-1");
        changes.put("labels", ImmutableList.of());
        jira.update("connection", "cloud", "1001", UPDATED, changes);
        Map<String, Object> sent = new LinkedHashMap<>();
        sent.put("fixVersions", ImmutableList.of(ImmutableMap.of("id", "70")));
        sent.put("customfield_1", ImmutableMap.of("id", "5"));
        sent.put("customfield_2", new BigDecimal("3"));
        sent.put("customfield_3", ImmutableList.of(ImmutableMap.of("accountId", "alice")));
        sent.put("customfield_4", null);
        sent.put("parent", ImmutableMap.of("key", "ENG-1"));
        sent.put("labels", ImmutableList.of());
        verify(remote).request("connection", "cloud", "/rest/api/3/issue/1001", "PUT", Optional.of(ImmutableMap.of("fields", sent)));

        for (Map<String, Object> refused : ImmutableList.<Map<String, Object>>of(ImmutableMap.of("customfield_1", "6"), ImmutableMap.of("customfield_5", "x"),
                ImmutableMap.of("customfield_6", "x"), ImmutableMap.of("labels", ImmutableList.of("two words")), ImmutableMap.of("parent", "nonsense"),
                ImmutableMap.of("customfield_3", "alice"), ImmutableMap.of())) {
            assertThatThrownBy(() -> jira.update("connection", "cloud", "1001", UPDATED, refused)).isInstanceOf(IllegalArgumentException.class);
        }
        for (Map<String, Object> refused : ImmutableList.<Map<String, Object>>of(ImmutableMap.of("summary", ""), ImmutableMap.of("elsewhere", "x"))) {
            assertThatThrownBy(() -> jira.update("connection", "cloud", "1001", UPDATED, refused)).isInstanceOf(ResponseStatusException.class);
        }
        verify(remote, times(1)).request(eq("connection"), eq("cloud"), eq("/rest/api/3/issue/1001"), eq("PUT"), any());
    }

    @Test
    void detailNamesEveryFieldAndWhatChanged()
            throws Exception
    {
        ObjectNode value = (ObjectNode) ticket();
        ((ObjectNode) value.path("fields")).setAll((ObjectNode) json("""
                {"labels":["mirror"],"priority":{"id":"2","name":"High"},"customfield_2":5.0,"customfield_20":[{"id":8,"name":"Old","state":"closed"},{"id":9,"name":"Now","state":"active"}],
                 "customfield_5":[{"workspaceId":"w","objectId":"7"}],"customfield_7":{"id":"t","name":"Storage"},"customfield_8":"0|i000:","created":"2026-09-20T01:00:00.000+0000"}
                """));
        value.set("names", json("{\"customfield_7\":\"Team\",\"customfield_5\":\"Asset\",\"customfield_8\":\"Rank\"}"));
        value.set("schema", json("""
                {"customfield_5":{"type":"any","custom":"x:cmdb-object-cftype"},"customfield_7":{"type":"team","custom":"x:atlassian-team"},"priority":{"type":"priority"},
                 "customfield_8":{"type":"any","custom":"com.pyxis.greenhopper.jira:gh-lexo-rank"},"created":{"type":"datetime"},"labels":{"type":"array","items":"string"}}
                """));
        value.set("changelog", json("""
                {"histories":[
                  {"id":"1","created":"2026-09-21T01:00:00.000+0000","author":{"accountId":"ana","displayName":"Ana"},"items":[
                    {"field":"Sprint","fromString":"Old","toString":"Old, Now"},{"field":"Rank","toString":"Ranked higher"}]},
                  {"id":"2","created":"2026-09-22T01:00:00.000+0000","author":{"accountId":"ana","displayName":"Ana"},"items":[
                    {"field":"priority","from":"3","fromString":"Medium","to":"2","toString":"High"},{"field":"duedate","to":"2027-01-09","toString":"2027-01-09 00:00:00.0"},
                    {"field":"description","fromString":"a\\nb","toString":"c"}]}]}
                """));
        doReturn(value).when(remote).request(eq("connection"), eq("cloud"), startsWith("/rest/api/3/issue/1001?"), eq("GET"), any());
        doReturn(json("""
                {"fields":{"labels":{"name":"Labels","schema":{"type":"array","items":"string"}},
                  "priority":{"name":"Priority","schema":{"type":"priority"},"allowedValues":[{"id":"2","name":"High"}]},
                  "customfield_2":{"name":"Story Points","schema":{"type":"number","custom":"x:float"}},
                  "customfield_4":{"name":"Customer","schema":{"type":"string","custom":"x:textfield"}},
                  "customfield_20":{"name":"Sprint","schema":{"type":"array","items":"json","custom":"com.pyxis.greenhopper.jira:gh-sprint"}}}}
                """)).when(remote).request("connection", "cloud", "/rest/api/3/issue/1001/editmeta", "GET", Optional.empty());

        JiraDtos.Detail detail = jira.detail("connection", "cloud", "1001", true);
        assertThat(detail.fields()).containsExactly(
                new JiraDtos.TicketField("labels", "Labels", JiraDtos.Control.LABELS, ImmutableList.of(new JiraDtos.Choice("mirror", "mirror")), true, false),
                new JiraDtos.TicketField("priority", "Priority", JiraDtos.Control.CHOICE, ImmutableList.of(new JiraDtos.Choice("2", "High")), true, false),
                new JiraDtos.TicketField("customfield_2", "Story Points", JiraDtos.Control.NUMBER, ImmutableList.of(new JiraDtos.Choice("5", "5")), true, false),
                new JiraDtos.TicketField("customfield_4", "Customer", JiraDtos.Control.TEXT, ImmutableList.of(), true, false),
                new JiraDtos.TicketField("customfield_20", "Sprint", JiraDtos.Control.SPRINT, ImmutableList.of(new JiraDtos.Choice("9", "Now")), true, false),
                new JiraDtos.TicketField("customfield_7", "Team", JiraDtos.Control.JIRA, ImmutableList.of(new JiraDtos.Choice("Storage", "Storage")), false, false));
        assertThat(detail.changes()).extracting(change -> change.kind() + " " + change.field().orElseThrow() + ": " + change.from().orElse("-") + " > " + change.to().orElse("-"))
                .containsExactly("PRIORITY priority: Medium > High", "DUE duedate: - > 2027-01-09", "OTHER description: - > -", "SPRINT Sprint: - > Now");
        assertThat(jira.detail("connection", "cloud", "1001", false).changes()).isEqualTo(detail.changes());
        assertThat(jira.detail("connection", "cloud", "1001", false).fields()).isEqualTo(detail.fields());
    }

    @Test
    void transitionAuthorizesAfterRefreshingItsSourceAndWorkflowButBeforePosting()
            throws Exception
    {
        AtomicBoolean refreshed = new AtomicBoolean();
        doAnswer(call -> {
            refreshed.set(true);
            return json("{\"transitions\":[{\"id\":\"2\",\"name\":\"Start\",\"fields\":{}}]}");
        }).when(remote).request(eq("connection"), eq("cloud"), ArgumentMatchers.contains("/transitions?"), eq("GET"), any());
        assertThatThrownBy(() -> jira.transition("connection", "cloud", "1001", UPDATED, "2", ImmutableMap.of(), workflow -> {
            assertThat(refreshed).isTrue();
            assertThat(workflow).extracting(JiraDtos.Transition::name).containsExactly("Start");
            throw new IllegalArgumentException("Authorization expired during refresh");
        })).hasMessage("Authorization expired during refresh");
        verify(remote, never()).request(anyString(), anyString(), anyString(), eq("POST"), any());
    }

    @Test
    void numericWorkflowFieldPreservesJsonNumber()
            throws Exception
    {
        when(remote.request(eq("connection"), eq("cloud"), ArgumentMatchers.contains("/transitions?"), eq("GET"), any()))
                .thenReturn(json("""
                        {"transitions":[{"id":"2","name":"Start","to":{"id":"2","name":"Working"},
                        "fields":{"customfield_1":{"name":"Estimate","required":true,"schema":{"type":"number"}}}}]}
                        """));
        jira.transition("connection", "cloud", "1001", UPDATED, "2", ImmutableMap.of("customfield_1", 3));
        verify(remote).request("connection", "cloud", "/rest/api/3/issue/1001/transitions", "POST",
                Optional.of(ImmutableMap.of("transition", ImmutableMap.of("id", "2"), "fields", ImmutableMap.of("customfield_1", 3))));
    }

    @Test
    void aStoppedCommentNeitherPostsNorReservesTheOperation()
            throws Exception
    {
        jira.refreshIssue("connection", "cloud", "1001");
        String operation = "operation-123456789";
        assertThatThrownBy(() -> jira.comment("connection", "cloud", "1001", "Checked", ImmutableMap.of(), operation, Optional.empty(), () -> {
            throw new IllegalStateException("Task stopped");
        })).hasMessage("Task stopped");
        verify(remote, never()).request(anyString(), anyString(), anyString(), eq("POST"), any());

        when(remote.request(eq("connection"), eq("cloud"), eq("/rest/api/3/issue/1001/comment"), eq("POST"), any())).thenReturn(json("{\"id\":\"9\"}"));
        jira.comment("connection", "cloud", "1001", "Checked", ImmutableMap.of(), operation, Optional.empty());
        verify(context).wroteOnJira(any(), eq("9"), eq("Checked"));
    }

    @Test
    void commentsSendOnlyTheDocumentAndCompletedSendsAreNotRepeated()
            throws Exception
    {
        jira.refreshIssue("connection", "cloud", "1001");
        when(remote.request(eq("connection"), eq("cloud"), eq("/rest/api/3/issue/1001/comment"), eq("POST"), any()))
                .thenReturn(json("{\"id\":\"9\"}"));
        String body = "@Sam Lee https://example.com/owner/repo/pull/123 got merged";
        Map<String, String> mentions = ImmutableMap.of("@Sam Lee", "712020:sam", "@Alex Kim", "alex");

        jira.comment("connection", "cloud", "1001", body, mentions, "operation-123456789", Optional.empty());
        jira.comment("connection", "cloud", "1001", body, mentions, "operation-123456789", Optional.empty());

        JsonNode expected = json("""
                {"body":{"version":1,"type":"doc","content":[{"type":"paragraph","content":[
                  {"type":"mention","attrs":{"id":"712020:sam","text":"@Sam Lee"}},
                  {"type":"text","text":" "},
                  {"type":"inlineCard","attrs":{"url":"https://example.com/owner/repo/pull/123"}},
                  {"type":"text","text":" got merged"}]}]}}
                """);
        verify(remote).request(eq("connection"), eq("cloud"), eq("/rest/api/3/issue/1001/comment"), eq("POST"),
                argThat(request -> mapper.valueToTree(request.orElseThrow()).equals(expected)));
        verify(context).wroteOnJira(any(), eq("9"), eq(body));
    }

    @ParameterizedTest
    @EnumSource(value = HttpStatus.class, names = {"UNAUTHORIZED", "FORBIDDEN", "NOT_FOUND", "CONFLICT", "UNPROCESSABLE_ENTITY", "TOO_MANY_REQUESTS"})
    void rejectedCommentsCanBeSentAgain(HttpStatus status)
            throws Exception
    {
        jira.refreshIssue("connection", "cloud", "1001");
        when(remote.request(eq("connection"), eq("cloud"), eq("/rest/api/3/issue/1001/comment"), eq("POST"), any()))
                .thenThrow(new ResponseStatusException(status, "Jira rejected the request"))
                .thenReturn(json("{\"id\":\"9\"}"));

        assertThatThrownBy(() -> jira.comment("connection", "cloud", "1001", "Please check", ImmutableMap.of(), "operation-123456789", Optional.empty()))
                .isInstanceOf(ResponseStatusException.class).hasMessageContaining("Jira rejected the request");
        verify(context, never()).wroteOnJira(any(), anyString(), anyString());
        jira.comment("connection", "cloud", "1001", "Please check", ImmutableMap.of(), "operation-123456789", Optional.empty());

        verify(remote, times(2)).request(eq("connection"), eq("cloud"), eq("/rest/api/3/issue/1001/comment"), eq("POST"), any());
        verify(context).wroteOnJira(any(), eq("9"), eq("Please check"));
    }

    @Test
    void uncertainCommentIsNotRetriedAcrossConnections()
    {
        jira.refreshIssue("connection", "cloud", "1001");
        when(remote.request(eq("connection"), eq("cloud"), eq("/rest/api/3/issue/1001/comment"), eq("POST"), any()))
                .thenThrow(new ResponseStatusException(HttpStatus.BAD_GATEWAY, "Connection lost"));
        assertThatThrownBy(() -> jira.comment("connection", "cloud", "1001", "Please check", ImmutableMap.of(), "operation-123456789", Optional.empty()))
                .isInstanceOf(ResponseStatusException.class);
        assertThatThrownBy(() -> jira.comment("replacement", "cloud", "1001", "Please check", ImmutableMap.of(), "operation-123456789", Optional.empty()))
                .isInstanceOf(ResponseStatusException.class).hasMessageContaining("unknown result");
        verify(remote, never()).request(eq("replacement"), anyString(), anyString(), eq("POST"), any());
        verify(context, never()).jiraAction(any(), any(), anyInt());
        verify(context, never()).wroteOnJira(any(), anyString(), anyString());
    }

    @Test
    void repliesNameTheirParentAndSayWhenJiraPostsThemAtTopLevel()
            throws Exception
    {
        jira.refreshIssue("connection", "cloud", "1001");
        when(remote.request(eq("connection"), eq("cloud"), eq("/rest/api/3/issue/1001/comment"), eq("POST"), any()))
                .thenReturn(json("{\"id\":\"9\",\"parentId\":\"5\"}"), json("{\"id\":\"10\"}"));

        assertThat(jira.comment("connection", "cloud", "1001", "Agreed", ImmutableMap.of(), "operation-reply-000001", Optional.of("5")).error()).isEmpty();
        verify(context).wroteOnJira(argThat(issue -> issue.id().equals("1001")), eq("9"), eq("Agreed"));
        verify(remote).request(eq("connection"), eq("cloud"), eq("/rest/api/3/issue/1001/comment"), eq("POST"),
                argThat(body -> body.orElseThrow() instanceof Map<?, ?> request && "5".equals(request.get("parentId"))));
        assertThat(jira.comment("connection", "cloud", "1001", "Agreed", ImmutableMap.of(), "operation-reply-000002", Optional.of("5")).error())
                .contains("Jira saved your reply as a new comment instead of a reply.");
    }

    @Test
    void editsOnlyFreshPlainOwnCommentsAndKeepsTheirMentions()
            throws Exception
    {
        jira.refreshIssue("connection", "cloud", "1001");
        String own = """
                {"id":"5","author":{"accountId":"me"},"updated":"U1","body":{"type":"doc","version":1,"content":[
                  {"type":"paragraph","content":[{"type":"mention","attrs":{"id":"alex","text":"@Alex Kim"}},{"type":"text","text":" please check"}]}]}}
                """;
        doReturn(json(own)).when(remote).request("connection", "cloud", "/rest/api/3/issue/1001/comment/5", "GET", Optional.empty());

        jira.editComment("connection", "cloud", "1001", "5", "@Alex Kim fixed now, @Sam Lee", ImmutableMap.of("@Sam Lee", "sam"), "U1");
        verify(context).wroteOnJira(argThat(issue -> issue.id().equals("1001")), eq("5"), eq("@Alex Kim fixed now, @Sam Lee"));
        List<Map<String, Object>> edited = ImmutableList.of(ImmutableMap.of("type", "mention", "attrs", ImmutableMap.of("id", "alex", "text", "@Alex Kim")),
                ImmutableMap.of("type", "text", "text", " fixed now, "), ImmutableMap.of("type", "mention", "attrs", ImmutableMap.of("id", "sam", "text", "@Sam Lee")));
        verify(remote).request("connection", "cloud", "/rest/api/3/issue/1001/comment/5", "PUT", Optional.of(ImmutableMap.of("body",
                ImmutableMap.of("version", 1, "type", "doc", "content", ImmutableList.of(ImmutableMap.of("type", "paragraph", "content", edited))))));
        assertThatThrownBy(() -> jira.editComment("connection", "cloud", "1001", "5", "Again", ImmutableMap.of(), "U0")).hasMessageContaining("changed in Jira");
        doReturn(json(own.replace("\"me\"", "\"alex\""))).when(remote).request("connection", "cloud", "/rest/api/3/issue/1001/comment/5", "GET", Optional.empty());
        assertThatThrownBy(() -> jira.editComment("connection", "cloud", "1001", "5", "Again", ImmutableMap.of(), "U1")).hasMessageContaining("your own");
    }

    @Test
    void ownTicketsIncludeCoassignedOnesByTheSitesOwnFields()
            throws Exception
    {
        doReturn(json("""
                [{"id":"customfield_123","name":"Co-Assignee(s)","schema":{"type":"array","items":"user"}},
                 {"id":"customfield_456","name":"Co assignee","schema":{"type":"user"}},
                 {"id":"customfield_789","name":"Co-assignee","schema":{"type":"string"}},
                 {"id":"customfield_999","name":"Reviewer","schema":{"type":"user"}}]
                """)).when(remote).request("connection", "cloud", "/rest/api/3/field", "GET", Optional.empty());
        List<String> requests = searches("{\"issues\":[],\"isLast\":true}");
        issues(Optional.empty(), Optional.empty(), true, false, true, Optional.empty());
        assertThat(requests.getLast()).contains("jql=(assignee = currentUser() OR cf[123] = currentUser() OR cf[456] = currentUser()) ORDER BY");
        // This site has no sprint field, so there is nothing to keep out.
        jira.issues("connection", "cloud", new JiraQuery(Optional.empty(), ImmutableList.of(), JiraQuery.Sprints.ACTIVE, true, ImmutableList.of(), Optional.empty(), true),
                Optional.empty(), true, Optional.empty());
        assertThat(requests.getLast()).contains("jql=statusCategory = Done AND (assignee = currentUser() OR").doesNotContain("openSprints");
        verify(remote, times(1)).request("connection", "cloud", "/rest/api/3/field", "GET", Optional.empty());
    }

    @Test
    void listsAreNarrowedBySprintPeopleAndTeam()
            throws Exception
    {
        List<String> requests = searches("""
                {"issues":[{"id":"1001","key":"ENG-7","fields":{"summary":"A ticket","updated":"2026-09-26T01:00:00.000+0000",
                   "customfield_20":[{"id":8,"name":"Old","state":"closed","boardId":82},{"id":9,"name":"Now","state":"active","boardId":82,"endDate":"2026-10-01T00:00:00.000Z"}],
                   "customfield_30":{"id":"team-1","name":"Storage"}}}],"isLast":true}
                """);
        JiraDtos.IssuePage active = jira.issues("connection", "cloud", list(JiraQuery.Sprints.ACTIVE), Optional.empty(), true, Optional.empty());
        assertThat(requests).singleElement().asString().contains("jql=sprint in openSprints() ORDER BY updated DESC", "description,customfield_20,customfield_30");
        assertThat(active.sprints()).containsExactly(new JiraDtos.Sprint(9, "Now", "active", Optional.empty(), Optional.of("2026-10-01T00:00:00.000Z"), Optional.of(82L)));
        assertThat(active.teams()).containsExactly(new JiraDtos.Choice("team-1", "Storage"));
        assertThat(jira.issues("connection", "cloud", list(JiraQuery.Sprints.ACTIVE), Optional.empty(), false, Optional.empty())).isEqualTo(active);
        jira.issues("connection", "cloud", list(JiraQuery.Sprints.BACKLOG), Optional.empty(), true, Optional.empty());
        assertThat(requests.getLast()).contains("jql=(sprint is EMPTY OR sprint not in openSprints()) AND statusCategory != Done ORDER BY");
        jira.issues("connection", "cloud", new JiraQuery(Optional.empty(), ImmutableList.of(9L, 10L), JiraQuery.Sprints.ANY, false, ImmutableList.of("dana", "712020:ab-c"),
                Optional.of("team-1"), false), Optional.empty(), true, Optional.empty());
        assertThat(requests.getLast()).contains("jql=(assignee in (\"dana\", \"712020:ab-c\") OR assignee in membersOf(\"id:team-1\")) AND sprint in (9, 10) ORDER BY");
        assertThatThrownBy(() -> new JiraQuery(Optional.empty(), ImmutableList.of(), JiraQuery.Sprints.ANY, false, ImmutableList.of("a\") OR (1=1"), Optional.empty(), false))
                .isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    void aWorkspacesListAsksForItsOwnTicketsAlone()
            throws Exception
    {
        ticketsOf("workspace", "1001", "1002");
        ticketsOf("other", "2001");
        List<String> requests = searches("{\"issues\":[" + ticket() + "],\"nextPageToken\":\"next\"}");
        JiraDtos.IssuePage first = jira.issues("connection", "cloud", JiraQuery.EVERYTHING, Optional.of("workspace"), true, Optional.empty());
        assertThat(requests).singleElement().asString().containsPattern("jql=id in \\((1001,1002|1002,1001)\\) ORDER BY updated DESC");
        assertThat(first.issues()).extracting(JiraIssue::id).containsExactly("1001");
        assertThat(first.nextPageToken()).contains("next");
        jira.issues("connection", "cloud", list(JiraQuery.Sprints.ACTIVE), Optional.of("other"), true, Optional.empty());
        assertThat(requests.getLast()).contains("jql=id in (2001) AND sprint in openSprints() ORDER BY");
        assertThat(jira.issues("connection", "cloud", JiraQuery.EVERYTHING, Optional.of("workspace"), false, Optional.empty())).isEqualTo(first);
        assertThat(jira.issues("connection", "cloud", JiraQuery.EVERYTHING, Optional.empty(), false, Optional.empty()).issues()).isEmpty();

        ticketsOf("other", "1001");
        assertThat(jira.issues("connection", "cloud", JiraQuery.EVERYTHING, Optional.of("workspace"), false, Optional.empty()).issues()).isEmpty();
        // Nothing to name means nothing to ask for, not every ticket of the site.
        JiraDtos.IssuePage none = jira.issues("connection", "cloud", JiraQuery.EVERYTHING, Optional.of("empty"), true, Optional.empty());
        assertThat(none.issues()).isEmpty();
        assertThat(none.fetchedAt()).isPresent();
        assertThat(requests).hasSize(2);
    }

    @Test
    void aTicketThatIsGoneLeavesTheRestOfAWorkspacesListInPlace()
            throws Exception
    {
        ticketsOf("workspace", "1001", "1002");
        List<String> requests = new ArrayList<>();
        doAnswer(call -> {
            String path = URLDecoder.decode(call.getArgument(2), StandardCharsets.UTF_8);
            if (path.contains("jql=parent")) {
                return json("{\"issues\":[]}");
            }
            requests.add(path);
            if (path.contains("1002")) {
                throw new ResponseStatusException(HttpStatus.UNPROCESSABLE_ENTITY, "Jira does not have this ticket.");
            }
            return json("{\"issues\":[" + ticket() + "],\"isLast\":true}");
        }).when(remote).request(eq("connection"), eq("cloud"), startsWith("/rest/api/3/search/jql"), eq("GET"), any());
        doThrow(new ResponseStatusException(HttpStatus.NOT_FOUND, "Not found")).when(remote)
                .request(eq("connection"), eq("cloud"), startsWith("/rest/api/3/issue/1002?"), eq("GET"), any());
        JiraDtos.IssuePage page = jira.issues("connection", "cloud", JiraQuery.EVERYTHING, Optional.of("workspace"), true, Optional.empty());
        assertThat(page.issues()).extracting(JiraIssue::id).containsExactly("1001");
        assertThat(page.error()).isEmpty();
        assertThat(requests).hasSize(2);
        jira.issues("connection", "cloud", JiraQuery.EVERYTHING, Optional.of("workspace"), true, Optional.empty());
        assertThat(requests).hasSize(3);
        verify(remote).request(eq("connection"), eq("cloud"), startsWith("/rest/api/3/issue/1002?"), eq("GET"), any());
    }

    /** Saves tickets that belong to a workspace, as the host says of them. */
    private void ticketsOf(String workspaceId, String... issueIds)
            throws Exception
    {
        JiraDtos.Connection connection = remote.get("connection");
        when(remote.list()).thenReturn(ImmutableList.of(connection));
        for (String id : issueIds) {
            ObjectNode ticket = (ObjectNode) ticket();
            ticket.put("id", id);
            cache.write("connection.cloud.issue." + id, JiraMapping.issue("connection", "cloud", "https://example.atlassian.net", ticket));
            when(context.metadata(argThat(issue -> issue != null && issue.id().equals(id)))).thenAnswer(call -> {
                JiraIssue issue = call.getArgument(0);
                return issue.withMetadata(false, Optional.empty(), Optional.of(new JiraDtos.WorkspaceLink(workspaceId, workspaceId)));
            });
        }
    }

    @Test
    void siteSearchSupportsNoFiltersAndSprintOnlyWithSeparateCachedPages()
            throws Exception
    {
        List<String> requests = new ArrayList<>();
        doAnswer(call -> {
            String path = URLDecoder.decode(call.getArgument(2), StandardCharsets.UTF_8);
            requests.add(path);
            return path.contains("nextPageToken")
                    ? json("{\"issues\":[" + completedTicket("2001") + "],\"isLast\":true}")
                    : json("{\"issues\":[" + ticket() + "],\"nextPageToken\":\"next/token\"}");
        }).when(remote).request(eq("connection"), eq("cloud"), startsWith("/rest/api/3/search/jql"), eq("GET"), any());

        JiraDtos.IssuePage all = issues(Optional.empty(), Optional.empty(), true, false, true, Optional.empty());
        assertThat(all.issues()).extracting(JiraIssue::id).containsExactly("1001");
        assertThat(requests.getLast()).contains("jql=assignee = currentUser() ORDER BY updated DESC").doesNotContain("sprint in", "statusCategory");
        JiraDtos.IssuePage next = issues(Optional.empty(), Optional.empty(), true, false, true, all.nextPageToken());
        assertThat(next.issues()).extracting(JiraIssue::id).containsExactly("1001", "2001");
        assertThat(next.nextPageToken()).isEmpty();
        assertThat(requests.getLast()).contains("nextPageToken=next/token");

        issues(Optional.empty(), Optional.of(9L), true, true, true, Optional.empty());
        assertThat(requests.getLast()).contains("jql=statusCategory = Done AND assignee = currentUser() AND sprint in (9) ORDER BY statusCategoryChangedDate DESC");
        assertThat(issues(Optional.empty(), Optional.empty(), true, false, false, Optional.empty())).isEqualTo(next);
        assertThat(issues(Optional.of(82L), Optional.empty(), true, false, false, Optional.empty()).issues()).isEmpty();

        issues(Optional.empty(), Optional.of(9L), false, false, true, Optional.empty());
        assertThat(requests.getLast()).contains("jql=sprint in (9) ORDER BY updated DESC");
        issues(Optional.empty(), Optional.empty(), false, false, true, Optional.empty());
        assertThat(requests.getLast()).contains("jql=project IS NOT EMPTY ORDER BY updated DESC");
        verify(remote, never()).request(eq("connection"), eq("cloud"), startsWith("/rest/software/"), eq("GET"), any());
    }

    @Test
    void sprintChoicesComeFromTheBoardsOfTheAccountsActiveSprints()
            throws Exception
    {
        assertThat(jira.sprints("connection", "cloud", Optional.empty(), true)).isEmpty();
        searches("""
                {"issues":[{"id":"1001","key":"ENG-7","fields":{"updated":"2026-09-26T01:00:00.000+0000","customfield_20":[{"id":9,"name":"Current","state":"active","boardId":82}]}},
                  {"id":"1002","key":"ENG-8","fields":{"updated":"2026-09-26T01:00:00.000+0000","customfield_20":[{"id":12,"name":"Ops","state":"active","boardId":83}]}}],"isLast":true}
                """);
        jira.issues("connection", "cloud", new JiraQuery(Optional.empty(), ImmutableList.of(), JiraQuery.Sprints.ACTIVE, true, ImmutableList.of(), Optional.empty(), false),
                Optional.empty(), true, Optional.empty());
        doReturn(json("""
                {"values":[{"id":9,"name":"Current","state":"active"},{"id":7,"name":"Older","state":"closed"},{"id":8,"name":"Previous","state":"closed"}],"isLast":true}
                """)).when(remote).request(eq("connection"), eq("cloud"), startsWith("/rest/agile/1.0/board/82/sprint?"), eq("GET"), any());
        doReturn(json("""
                {"values":[{"id":9,"name":"Current","state":"active"},{"id":10,"name":"Next","state":"future"}],"isLast":true}
                """)).when(remote).request(eq("connection"), eq("cloud"), startsWith("/rest/agile/1.0/board/83/sprint?"), eq("GET"), any());

        assertThat(jira.sprints("connection", "cloud", Optional.empty(), true)).extracting(JiraDtos.Sprint::id).containsExactly(9L, 10L, 8L, 7L);
        assertThat(jira.sprints("connection", "cloud", Optional.empty(), false)).extracting(JiraDtos.Sprint::id).containsExactly(9L, 10L, 8L, 7L);
        assertThat(jira.sprints("connection", "cloud", Optional.of(82L), false)).extracting(JiraDtos.Sprint::id).containsExactly(9L, 8L, 7L);
        verify(remote, never()).request(eq("connection"), eq("cloud"), startsWith("/rest/agile/1.0/board?"), eq("GET"), any());
    }

    @Test
    void requestsOnePageAtATimeAndPreservesTheCursorAfterFailure()
            throws Exception
    {
        when(remote.request(eq("connection"), eq("cloud"), startsWith("/rest/software/"), eq("GET"), any()))
                .thenReturn(json("{\"issues\":[" + ticket() + "],\"nextPageToken\":\"next/token\"}"))
                .thenThrow(new ResponseStatusException(HttpStatus.TOO_MANY_REQUESTS));
        JiraDtos.IssuePage first = issues(Optional.of(82L), Optional.of(9L), true, false, true, Optional.empty());
        assertThat(first.issues()).hasSize(1);
        assertThat(first.nextPageToken()).contains("next/token");
        verify(remote, times(1)).request(eq("connection"), eq("cloud"), startsWith("/rest/software/"), eq("GET"), any());

        JiraDtos.IssuePage stale = issues(Optional.of(82L), Optional.of(9L), true, false, true, first.nextPageToken());
        assertThat(stale.issues()).isEqualTo(first.issues());
        assertThat(stale.fetchedAt()).isEqualTo(first.fetchedAt());
        assertThat(stale.nextPageToken()).isEqualTo(first.nextPageToken());
        assertThat(stale.error()).contains("Jira did not say why.");
        assertThat(issues(Optional.of(82L), Optional.of(9L), true, false, false, Optional.empty())).isEqualTo(stale);

        doReturn(json("{\"issues\":[],\"isLast\":true}"))
                .when(remote).request(eq("connection"), eq("cloud"), startsWith("/rest/software/"), eq("GET"), any());
        JiraDtos.IssuePage recovered = issues(Optional.of(82L), Optional.of(9L), true, false, true, stale.nextPageToken());
        assertThat(recovered.issues()).isEqualTo(first.issues());
        assertThat(recovered.nextPageToken()).isEmpty();
        assertThat(recovered.error()).isEmpty();
        verify(remote, times(2)).request(eq("connection"), eq("cloud"), ArgumentMatchers.contains("nextPageToken=next%2Ftoken"), eq("GET"), any());
    }

    @Test
    void boardWithoutSprintsShowsItsTicketsWithoutRequiringABacklog()
            throws Exception
    {
        ResponseStatusException rejected = new ResponseStatusException(HttpStatus.UNPROCESSABLE_ENTITY, "Jira request was rejected (HTTP 400).");
        doThrow(rejected).when(remote).request(eq("connection"), eq("cloud"), startsWith("/rest/agile/1.0/board/82/sprint"), eq("GET"), any());
        List<String> requests = new ArrayList<>();
        doAnswer(call -> {
            requests.add(URLDecoder.decode(call.getArgument(2), StandardCharsets.UTF_8));
            return json("{\"issues\":[" + ticket() + "],\"isLast\":true}");
        }).when(remote).request(eq("connection"), eq("cloud"), startsWith("/rest/software/1.0/board/82/issue?"), eq("GET"), any());
        assertThat(jira.sprints("connection", "cloud", Optional.of(82L), true)).isEmpty();
        JiraDtos.IssuePage page = issues(Optional.of(82L), Optional.empty(), true, false, true, Optional.empty());
        assertThat(page.error()).isEmpty();
        assertThat(page.issues()).extracting(JiraIssue::id).containsExactly("1001");
        assertThat(requests).singleElement().asString().contains("assignee = currentUser()").doesNotContain("statusCategory");
        verify(remote, never()).request(eq("connection"), eq("cloud"), ArgumentMatchers.contains("/backlog"), eq("GET"), any());
    }

    @Test
    void completedHistoryKeepsBothFiltersAndAppendsWithoutDuplicates()
            throws Exception
    {
        List<String> requests = new ArrayList<>();
        when(remote.request(eq("connection"), eq("cloud"), startsWith("/rest/software/"), eq("GET"), any())).thenAnswer(call -> {
            String path = URLDecoder.decode(call.getArgument(2), StandardCharsets.UTF_8);
            requests.add(path);
            return path.contains("nextPageToken")
                    ? json("{\"issues\":[" + completedTicket("2001") + "," + completedTicket("2002") + "],\"isLast\":true}")
                    : json("{\"issues\":[" + completedTicket("2001") + "],\"nextPageToken\":\"next/token + value\"}");
        });
        JiraDtos.IssuePage first = issues(Optional.of(82L), Optional.of(9L), true, true, true, Optional.empty());
        assertThat(first.issues()).extracting(JiraIssue::id).containsExactly("2001");
        assertThat(first.nextPageToken()).contains("next/token + value");
        assertThat(requests).hasSize(1);
        JiraDtos.IssuePage result = issues(Optional.of(82L), Optional.of(9L), true, true, true, first.nextPageToken());
        assertThat(result.issues()).extracting(JiraIssue::id).containsExactly("2001", "2002");
        assertThat(result.nextPageToken()).isEmpty();
        assertThat(requests).allSatisfy(path -> {
            assertThat(path).startsWith("/rest/software/1.0/board/82/issue?");
            assertThat(path).contains("statusCategory = Done AND assignee = currentUser() AND sprint in (9)",
                    "ORDER BY statusCategoryChangedDate DESC, resolved DESC", "resolutiondate");
        });
        assertThat(requests.get(1)).contains("nextPageToken=next/token + value");
        assertThat(issues(Optional.of(82L), Optional.of(45L), true, true, false, Optional.empty()).issues()).isEmpty();
        assertThat(issues(Optional.of(82L), Optional.empty(), true, true, false, Optional.empty()).issues()).isEmpty();
        assertThat(issues(Optional.of(82L), Optional.of(9L), true, false, false, Optional.empty()).issues()).isEmpty();
        // A delayed reader with an already consumed cursor uses the newer cached projection.
        assertThat(issues(Optional.of(82L), Optional.of(9L), true, true, true, first.nextPageToken())).isEqualTo(result);
        JiraDtos.IssuePage refreshed = issues(Optional.of(82L), Optional.empty(), true, true, true, Optional.empty());
        assertThat(refreshed.issues()).hasSize(1);
        assertThat(refreshed.nextPageToken()).isEqualTo(first.nextPageToken());
        issues(Optional.of(82L), Optional.empty(), false, true, true, Optional.empty());
        assertThat(requests.getLast()).contains("statusCategory = Done").doesNotContain("assignee =");
    }

    @Test
    void completedHistoryCanContinuePastTheBackgroundPageLimitAndDropsReopenedTickets()
            throws Exception
    {
        AtomicInteger pages = new AtomicInteger();
        when(remote.request(eq("connection"), eq("cloud"), startsWith("/rest/software/"), eq("GET"), any())).thenAnswer(call -> {
            int page = pages.incrementAndGet();
            return json("{\"issues\":[" + completedTicket("200" + page) + "],\"nextPageToken\":\"page-" + page + "\"}");
        });
        Optional<String> next = Optional.empty();
        for (int page = 0; page < 25; page++) {
            JiraDtos.IssuePage result = issues(Optional.of(82L), Optional.empty(), true, true, true, next);
            assertThat(result.issues()).hasSize(page + 1);
            next = result.nextPageToken();
        }
        assertThat(pages).hasValue(25);
        ObjectNode reopened = (ObjectNode) ticket();
        reopened.put("id", "2001");
        ((ObjectNode) reopened.path("fields")).put("updated", "2026-09-26T02:00:00Z");
        cache.write("connection.cloud.issue.2001", JiraMapping.issue("connection", "cloud", "https://example.atlassian.net", reopened));
        JiraDtos.IssuePage cached = issues(Optional.of(82L), Optional.empty(), true, true, false, Optional.empty());
        assertThat(cached.nextPageToken()).isEqualTo(next);
        assertThat(cached.issues()).hasSize(24).noneMatch(issue -> issue.id().equals("2001"));
        assertThat(jira.issue("connection", "cloud", "2001").completedAt()).isEmpty();
    }

    @Test
    void emptyPageCanContinueAndRepeatedCursorRetainsLoadedTickets()
            throws Exception
    {
        when(remote.request(eq("connection"), eq("cloud"), startsWith("/rest/software/"), eq("GET"), any()))
                .thenReturn(json("{\"issues\":[],\"nextPageToken\":\"next\"}"))
                .thenReturn(json("{\"issues\":[" + completedTicket("2001") + "],\"nextPageToken\":\"last\"}"))
                .thenReturn(json("{\"issues\":[],\"nextPageToken\":\"last\"}"));
        JiraDtos.IssuePage first = issues(Optional.of(82L), Optional.empty(), true, true, true, Optional.empty());
        assertThat(first.issues()).isEmpty();
        assertThat(first.nextPageToken()).contains("next");
        JiraDtos.IssuePage second = issues(Optional.of(82L), Optional.empty(), true, true, true, first.nextPageToken());
        JiraDtos.IssuePage failed = issues(Optional.of(82L), Optional.empty(), true, true, true, second.nextPageToken());
        assertThat(failed.issues()).isEqualTo(second.issues());
        assertThat(failed.nextPageToken()).isEqualTo(second.nextPageToken());
        assertThat(failed.error()).hasValueSatisfying(error -> assertThat(error).contains("repeated a page token"));
    }

    @Test
    void scheduledRefreshReadsOnlyTheAccountsOwnTicketsWithinItsPageLimit()
            throws Exception
    {
        JiraDtos.Connection connection = remote.get("connection");
        when(remote.list()).thenReturn(ImmutableList.of(connection));
        AtomicInteger pages = new AtomicInteger();
        List<String> requests = new ArrayList<>();
        when(remote.request(eq("connection"), eq("cloud"), startsWith("/rest/api/3/search/jql"), eq("GET"), any())).thenAnswer(call -> {
            requests.add(URLDecoder.decode(call.getArgument(2), StandardCharsets.UTF_8));
            int page = pages.incrementAndGet();
            return json("{\"issues\":[" + completedTicket("200" + page) + "],\"nextPageToken\":\"page-" + page + "\"}");
        });
        jira.refreshWatched();
        assertThat(pages).hasValue(20);
        assertThat(requests).allSatisfy(path -> assertThat(path).contains("jql=assignee = currentUser() ORDER BY updated DESC"));
        JiraDtos.IssuePage cached = jira.issues("connection", "cloud", JiraQuery.ALL_MINE, Optional.empty(), false, Optional.empty());
        assertThat(cached.issues()).hasSize(20);
        assertThat(cached.nextPageToken()).contains("page-20");
        assertThat(jira.issues("connection", "cloud", JiraQuery.ALL_MINE, Optional.empty(), true, cached.nextPageToken()).issues()).hasSize(21);
    }

    @Test
    void theFirstListOfASiteStartsWatchingTheAccountsOwnTickets()
            throws Exception
    {
        saved.remove("jira.scopes");
        CountDownLatch read = new CountDownLatch(1);
        when(remote.request(eq("connection"), eq("cloud"), startsWith("/rest/api/3/search/jql"), eq("GET"), any())).thenAnswer(call -> {
            if (URLDecoder.decode(call.getArgument(2), StandardCharsets.UTF_8).contains("jql=assignee = currentUser() ORDER BY")) {
                read.countDown();
            }
            return json("{\"issues\":[],\"isLast\":true}");
        });
        jira.issues("connection", "cloud", list(JiraQuery.Sprints.ACTIVE), Optional.empty(), true, Optional.empty());
        assertThat(read.await(5, SECONDS)).isTrue();
        assertThat(saved.get("jira.watched")).contains("\"mine\":true").doesNotContain("ACTIVE");
        // Saved before a list could belong to a workspace, it names the same site.
        String earlier = saved.get("jira.watched").replace(",\"workspaceId\":null", "");
        assertThat(earlier).doesNotContain("workspaceId");
        saved.put("jira.watched", earlier);
        jira.issues("connection", "cloud", list(JiraQuery.Sprints.ACTIVE), Optional.empty(), true, Optional.empty());
        assertThat(saved.get("jira.watched")).isEqualTo(earlier);
    }

    @Test
    void failedFirstPageDoesNotClaimAnEmptySuccessfulRefresh()
    {
        when(remote.request(eq("connection"), eq("cloud"), startsWith("/rest/software/"), eq("GET"), any()))
                .thenThrow(new ResponseStatusException(HttpStatus.BAD_GATEWAY, "Jira could not be reached."));
        JiraDtos.IssuePage result = issues(Optional.of(82L), Optional.empty(), true, true, true, Optional.empty());
        assertThat(result.issues()).isEmpty();
        assertThat(result.fetchedAt()).isEmpty();
        assertThat(result.nextPageToken()).isEmpty();
        assertThat(result.error()).isPresent();
    }

    @Test
    void historyRefreshSharesWorkWithoutBlockingAnotherScope()
            throws Exception
    {
        CountDownLatch started = new CountDownLatch(1);
        CountDownLatch release = new CountDownLatch(1);
        when(remote.request(eq("connection"), eq("cloud"), startsWith("/rest/software/1.0/board/82/issue?"), eq("GET"), any())).thenAnswer(call -> {
            if (call.<String>getArgument(2).contains("sprint")) {
                return json("{\"issues\":[],\"isLast\":true}");
            }
            started.countDown();
            assertThat(release.await(5, SECONDS)).isTrue();
            return json("{\"issues\":[" + completedTicket("2001") + "],\"isLast\":true}");
        });
        try (var executor = Executors.newVirtualThreadPerTaskExecutor()) {
            try {
                var first = executor.submit(() -> issues(Optional.of(82L), Optional.empty(), true, true, true, Optional.empty()));
                assertThat(started.await(2, SECONDS)).isTrue();
                var duplicate = executor.submit(() -> issues(Optional.of(82L), Optional.empty(), true, true, true, Optional.empty()));
                var sprint = executor.submit(() -> issues(Optional.of(82L), Optional.of(9L), true, false, true, Optional.empty()));
                assertThat(sprint.get(2, SECONDS).fetchedAt()).isPresent();
                assertThatThrownBy(() -> duplicate.get(100, MILLISECONDS)).isInstanceOf(TimeoutException.class);
                release.countDown();
                assertThat(duplicate.get(2, SECONDS)).isEqualTo(first.get(2, SECONDS));
                verify(remote, times(1)).request(eq("connection"), eq("cloud"), argThat(path -> path != null
                        && path.startsWith("/rest/software/1.0/board/82/issue?") && !path.contains("sprint")), eq("GET"), any());
            }
            finally {
                release.countDown();
            }
        }
    }

    @Test
    void boardRefreshCachesTheRichTextDescriptionTicketReadsShow()
            throws Exception
    {
        List<String> requests = new ArrayList<>();
        ObjectNode card = (ObjectNode) ticket();
        ((ObjectNode) card.path("fields")).put("description", "[runbook|https://example.com/runbook]");
        when(remote.request(eq("connection"), eq("cloud"), startsWith("/rest/software/"), eq("GET"), any())).thenAnswer(call -> {
            requests.add(URLDecoder.decode(call.getArgument(2), StandardCharsets.UTF_8));
            return json("{\"issues\":[" + card + "],\"isLast\":true}");
        });
        when(remote.request(eq("connection"), eq("cloud"), startsWith("/rest/api/3/search/jql"), eq("GET"), any())).thenAnswer(call -> {
            requests.add(URLDecoder.decode(call.getArgument(2), StandardCharsets.UTF_8));
            return json("""
                    {"issues":[{"id":"1001","fields":{"description":{"type":"doc","content":[{"type":"paragraph","content":[
                    {"type":"text","text":"runbook","marks":[{"type":"link","attrs":{"href":"https://example.com/runbook"}}]}]}]}}}]}
                    """);
        });
        issues(Optional.of(82L), Optional.of(9L), true, false, true, Optional.empty());
        assertThat(requests).hasSize(2);
        assertThat(requests.getFirst()).doesNotContain("description");
        assertThat(requests.getLast()).contains("id in (1001)", "fields=description");
        assertThat(jira.detail("connection", "cloud", "1001", false).issue().body()).isEqualTo("[runbook](https://example.com/runbook)");
    }

    @Test
    void olderPollCannotReplaceNewerCachedRevision()
            throws Exception
    {
        JsonNode fresh = ticket().deepCopy();
        ((ObjectNode) fresh.path("fields")).put("updated", "2026-09-26T02:00:00Z").put("summary", "Already edited");
        cache.write("connection.cloud.issue.1001", JiraMapping.issue("connection", "cloud", "https://example.atlassian.net", fresh));
        when(remote.request(eq("connection"), eq("cloud"), startsWith("/rest/software/"), eq("GET"), any()))
                .thenReturn(json("{\"issues\":[" + ticket() + "],\"isLast\":true}"));
        assertThat(issues(Optional.of(82L), Optional.of(9L), true, false, true, Optional.empty()).issues().getFirst().title())
                .isEqualTo("Already edited");
        assertThat(jira.issue("connection", "cloud", "1001").title()).isEqualTo("Already edited");
    }

    @Test
    void liveTicketReadsIncludeNamedFieldsLinksAndFileMetadataWithoutEditingOptions()
            throws Exception
    {
        JsonNode response = json("""
                {"id":"1001","key":"DEMO-7","names":{"customfield_1":"Context","customfield_2":"Estimate","customfield_3":"Component"},
                 "fields":{"summary":"Ticket","description":{"type":"doc","content":[{"type":"text","text":"Description"}]},"updated":"2026-09-26T01:00:00Z",
                 "customfield_1":{"type":"doc","content":[{"type":"codeBlock","content":[{"type":"text","text":"query"}]}]},
                 "customfield_2":0,"customfield_3":{"value":"Library","child":{"value":"Reader"}},"customfield_4":false,"blank":null,
                 "labels":["a","b"],"reporter":{"displayName":"Alice","emailAddress":"private@example.com"},
                 "subtasks":[{"id":"20","key":"DEMO-8","fields":{"summary":"Part"}}],
                 "issuelinks":[{"id":"3","type":{"outward":"blocks"},"outwardIssue":{"id":"30","key":"DEMO-9","fields":{"summary":"Other"}}}],
                 "attachment":[{"id":7,"filename":"log.txt","mimeType":"text/plain","size":8,"content":"https://example.invalid/secret"}]}}
                """);
        when(remote.request(eq("connection"), eq("cloud"), startsWith("/rest/api/3/issue/1001?"), eq("GET"), any())).thenAnswer(call -> {
            assertThat(URLDecoder.decode(call.getArgument(2), StandardCharsets.UTF_8)).contains("fields=*all,-comment,-worklog", "expand=names,schema");
            return response;
        });

        JiraDtos.TicketContent ticket = jira.ticketContent("connection", "cloud", "1001");
        assertThat(ticket.issue().body()).isEqualTo("Description");
        assertThat(ticket.fields()).contains(
                new JiraDtos.FieldValue("customfield_1", "Context", "```\nquery\n```"),
                new JiraDtos.FieldValue("customfield_2", "Estimate", "0"),
                new JiraDtos.FieldValue("customfield_3", "Component", "Library / Reader"),
                new JiraDtos.FieldValue("customfield_4", "customfield_4", "false"),
                new JiraDtos.FieldValue("labels", "labels", "a, b"),
                new JiraDtos.FieldValue("reporter", "reporter", "Alice"),
                new JiraDtos.FieldValue("subtasks", "subtasks", "DEMO-8 Part"));
        assertThat(ticket.fields()).extracting(JiraDtos.FieldValue::id).doesNotContain("blank", "attachment", "description", "issuelinks");
        assertThat(ticket.links().getFirst().issue().key()).isEqualTo("DEMO-9");
        assertThat(ticket.attachments()).containsExactly(new JiraDtos.Attachment("7", "log.txt", "text/plain", 8));
        assertThat(saved).containsOnlyKeys("jira.scopes");
        verify(remote).request(anyString(), anyString(), anyString(), anyString(), any());
    }

    @Test
    void liveCommentsKeepCompleteBodiesAndParentIdsAcrossShortPages()
            throws Exception
    {
        String body = "long".repeat(1000);
        when(remote.request(eq("connection"), eq("cloud"), startsWith("/rest/api/3/issue/1001/comment?"), eq("GET"), any())).thenAnswer(call -> {
            String path = call.getArgument(2);
            assertThat(path).contains("orderBy=-created");
            if (path.contains("startAt=0")) {
                return json("""
                        {"startAt":0,"total":2,"comments":[{"id":"2","parentId":"1","body":"%s"}]}
                        """.formatted(body));
            }
            assertThat(path).contains("startAt=1");
            return json("""
                    {"startAt":1,"total":2,"comments":[{"id":"1","body":"Original"}]}
                    """);
        });
        JiraDtos.CommentPage first = jira.comments("connection", "cloud", "1001", 0);
        assertThat(first.total()).isEqualTo(2);
        assertThat(first.comments().getFirst().parentId()).contains("1");
        assertThat(first.comments().getFirst().body()).isEqualTo(body);
        JiraDtos.CommentPage last = jira.comments("connection", "cloud", "1001", first.nextStartAt().orElseThrow());
        assertThat(last.comments().getFirst().id()).isEqualTo("1");
        assertThat(last.nextStartAt()).isEmpty();
        assertThatThrownBy(() -> jira.comments("connection", "cloud", "1001", -1)).isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    void downloadsOnlyFilesCurrentlyOnThisTicketAndWithinTheLimit()
            throws Exception
    {
        ObjectNode response = (ObjectNode) json("""
                {"id":"1001","fields":{"attachment":[
                  {"id":"7","filename":"test.bin","mimeType":"application/octet-stream","size":3,"content":"https://example.invalid/secret"},
                  {"id":"8","filename":"large.bin","mimeType":"application/octet-stream","size":16777217}]}}
                """);
        doReturn(response).when(remote).request("connection", "cloud", "/rest/api/3/issue/1001?fields=attachment", "GET", Optional.empty());
        when(remote.attachment("connection", "cloud", "7")).thenReturn(new byte[] {0, 1, -1}, new byte[] {0});
        JiraDtos.AttachmentContent file = jira.attachment("connection", "cloud", "1001", "7");
        assertThat(file.attachment().filename()).isEqualTo("test.bin");
        assertThat(file.bytes()).containsExactly(0, 1, -1);
        assertThatThrownBy(() -> jira.attachment("connection", "cloud", "1001", "7")).hasMessageContaining("size changed");
        assertThatThrownBy(() -> jira.attachment("connection", "cloud", "1001", "8")).hasMessageContaining("16 MiB");
        assertThatThrownBy(() -> jira.attachment("connection", "cloud", "1001", "9")).hasMessageContaining("unavailable");
        response.put("id", "1002");
        assertThatThrownBy(() -> jira.attachment("connection", "cloud", "1001", "7")).hasMessageContaining("another ticket");
        verify(remote, times(2)).attachment(anyString(), anyString(), anyString());
    }

    @Test
    void commentMentionsKeepTheConnectedSiteInCachedContext()
            throws Exception
    {
        when(remote.site("connection", "cloud")).thenReturn(new JiraDtos.Site("cloud", "Team", "https://team.atlassian.net"));
        when(remote.request(eq("connection"), eq("cloud"), startsWith("/rest/api/3/issue/1001/comment?"), eq("GET"), any()))
                .thenReturn(json("""
                        {"comments":[{"id":"comment","author":{"accountId":"alice"},"body":{"type":"doc","content":[
                          {"type":"paragraph","content":[{"type":"mention","attrs":{"id":"712020:sam","text":"@Sam Lee"}}]}
                        ]},"created":"2026-09-26T01:00:00Z","updated":"2026-09-26T01:00:00Z"}],"total":1}
                        """));
        String expected = "[@Sam Lee](https://team.atlassian.net/jira/people/712020%3Asam)";

        assertThat(jira.detail("connection", "cloud", "1001", true).comments().getFirst().body()).isEqualTo(expected);
        assertThat(jira.detail("connection", "cloud", "1001", false).comments().getFirst().body()).isEqualTo(expected);
        assertThat(jira.issue("connection", "cloud", "1001").comments().getFirst().body()).isEqualTo(expected);
    }

    @Test
    void commentRepliesKeepTheirParentInCachedContext()
            throws Exception
    {
        when(remote.request(eq("connection"), eq("cloud"), startsWith("/rest/api/3/issue/1001/comment?"), eq("GET"), any()))
                .thenReturn(json("""
                        {"comments":[
                          {"id":"2","parentId":"1","author":{"accountId":"bob"},"body":{"type":"doc","content":[]},
                           "created":"2026-09-26T02:00:00Z","updated":"2026-09-26T02:00:00Z"},
                          {"id":"1","author":{"accountId":"alice"},"body":{"type":"doc","content":[]},
                           "created":"2026-09-26T01:00:00Z","updated":"2026-09-26T01:00:00Z"}
                        ],"total":2}
                        """));

        assertThat(jira.detail("connection", "cloud", "1001", true).comments()).extracting(JiraDtos.Comment::parentId).containsExactly(Optional.empty(), Optional.of("1"));
        assertThat(jira.detail("connection", "cloud", "1001", false).comments()).extracting(JiraDtos.Comment::parentId).containsExactly(Optional.empty(), Optional.of("1"));
    }

    @Test
    void aCommentCountsFromWhenItWasFirstReadAndNotFromWhenItWasWritten()
            throws Exception
    {
        DefaultJiraNews news = new DefaultJiraNews(remote, cache, new JiraSiteFields(remote), Clock.systemUTC());
        String first = "{\"id\":\"1\",\"created\":\"2026-09-26T00:10:00.000+0000\",\"author\":{\"accountId\":\"alice\"}}";
        String late = "{\"id\":\"2\",\"created\":\"2026-09-26T00:20:00.000+0000\",\"author\":{\"accountId\":\"alice\"}}";
        String mine = "{\"id\":\"3\",\"created\":\"2026-09-26T00:30:00.000+0000\",\"author\":{\"accountId\":\"me\"}}";
        // It was only listed until now, so its first read tells nothing about when its comments came.
        cache.write("connection.cloud.issue.1001", JiraMapping.issue("connection", "cloud", "https://example.atlassian.net", ticket()));
        comments(first);
        jira.detail("connection", "cloud", "1001", true);
        assertThat(news.commentsReadBetween(jira.issue("connection", "cloud", "1001"), Instant.parse("2026-09-26T00:15:00Z"), Instant.MAX)).isZero();
        assertThat(news.commentsReadBetween(jira.issue("connection", "cloud", "1001"), Instant.parse("2026-09-26T00:05:00Z"), Instant.MAX)).isEqualTo(1);

        Instant before = Instant.now().minusMillis(1);
        comments(first, late, mine);
        jira.detail("connection", "cloud", "1001", true);
        Instant after = Instant.now();
        assertThat(news.commentsReadBetween(jira.issue("connection", "cloud", "1001"), before, after)).as("the late one, and nothing of the user's own").isEqualTo(1);
        assertThat(news.commentsReadBetween(jira.issue("connection", "cloud", "1001"), after, Instant.MAX)).isZero();
        assertThat(news.commentsReadBetween(jira.issue("connection", "cloud", "1001"), Instant.parse("2026-09-26T00:05:00Z"), before)).as("until the late one was read")
                .isEqualTo(1);

        comments(first.replace("\"author\"", "\"updated\":\"" + after + "\",\"author\""), late, mine);
        jira.detail("connection", "cloud", "1001", true);
        assertThat(news.commentsReadBetween(jira.issue("connection", "cloud", "1001"), after, Instant.MAX)).as("an edited comment is no new one").isZero();
        assertThat(news.commentsReadBetween(jira.issue("connection", "cloud", "1001"), before, after)).isEqualTo(1);
    }

    @Test
    void aTicketIsReadWholeAgainOnlyOnceItChanged()
            throws Exception
    {
        String comment = "{\"id\":\"1\",\"created\":\"2026-09-26T00:10:00.000+0000\",\"author\":{\"accountId\":\"alice\"}}";
        String next = comment.replace("\"1\"", "\"2\"");
        Instant hourAgo = Instant.now().minus(Duration.ofHours(1));
        changed(hourAgo);
        jira.refreshChanged("connection", "cloud", "1001");
        clearInvocations(remote);
        jira.refreshChanged("connection", "cloud", "1001");
        verify(remote).request("connection", "cloud", "/rest/api/3/issue/1001?fields=updated", "GET", Optional.empty());
        verify(remote).request(anyString(), anyString(), anyString(), anyString(), any());

        // A list brings the change first, and it has no comments.
        cache.write("connection.cloud.issue.1001", JiraMapping.issue("connection", "cloud", "https://example.atlassian.net", changed(hourAgo.plusSeconds(60))));
        comments(comment);
        jira.refreshChanged("connection", "cloud", "1001");
        assertThat(jira.issue("connection", "cloud", "1001").comments()).extracting(JiraDtos.Comment::id).containsExactly("1");

        // The next one is written just as the ticket is read, which has its time already but not its words.
        changed(Instant.now());
        jira.refreshChanged("connection", "cloud", "1001");
        comments(comment, next);
        jira.refreshChanged("connection", "cloud", "1001");
        assertThat(jira.issue("connection", "cloud", "1001").comments()).extracting(JiraDtos.Comment::id).containsExactly("1", "2");
    }

    /** Someone changed the ticket then. */
    private JsonNode changed(Instant at)
            throws Exception
    {
        ObjectNode ticket = (ObjectNode) ticket();
        ((ObjectNode) ticket.path("fields")).put("updated", at.toString());
        doReturn(ticket).when(remote).request(eq("connection"), eq("cloud"), startsWith("/rest/api/3/issue/1001?"), eq("GET"), any());
        return ticket;
    }

    private void comments(String... comments)
            throws Exception
    {
        doReturn(json("{\"comments\":[" + String.join(",", comments) + "],\"total\":" + comments.length + "}")).when(remote)
                .request(eq("connection"), eq("cloud"), startsWith("/rest/api/3/issue/1001/comment?"), eq("GET"), any());
    }

    @Test
    void commentPageLimitReturnsVisiblePartialResult()
            throws Exception
    {
        when(remote.request(eq("connection"), eq("cloud"), startsWith("/rest/api/3/issue/1001/comment?"), eq("GET"), any()))
                .thenReturn(json("""
                        {"comments":[{"id":"comment","author":{"accountId":"alice"},"body":{"type":"doc","content":[]},
                        "created":"2026-09-26T01:00:00Z","updated":"2026-09-26T01:00:00Z"}],"total":3000}
                        """));
        JiraDtos.Detail detail = jira.detail("connection", "cloud", "1001", true);
        assertThat(detail.commentsTruncated()).isTrue();
        assertThat(detail.comments()).hasSize(20);
        assertThat(jira.issue("connection", "cloud", "1001").commentsTruncated()).isTrue();
    }

    @Test
    void detailReadsRunTogetherAndEditMetadataFailureOnlyDisablesEditing()
    {
        CountDownLatch started = new CountDownLatch(4);
        doAnswer(call -> {
            started.countDown();
            // Reads made one at a time would each wait here alone.
            assertThat(started.await(5, SECONDS)).isTrue();
            if (call.<String>getArgument(2).endsWith("/editmeta")) {
                throw new ResponseStatusException(HttpStatus.FORBIDDEN);
            }
            if (call.<String>getArgument(2).contains("/comment?")) {
                return json("{\"comments\":[],\"total\":0}");
            }
            if (call.<String>getArgument(2).contains("/transitions")) {
                return json("{\"transitions\":[]}");
            }
            return json("[{\"accountId\":\"alice\",\"displayName\":\"Alice\"}]");
        }).when(remote).request(eq("connection"), eq("cloud"), argThat(path -> path.startsWith("/rest/api/3/issue/1001/") || path.startsWith("/rest/api/3/user/")),
                eq("GET"), any());
        JiraDtos.Detail detail = jira.detail("connection", "cloud", "1001", true);
        assertThat(detail.error()).get().asString().contains("Some editing options are unavailable");
        assertThat(detail.editableFields()).isEmpty();
        assertThat(detail.assignees()).isEmpty();
    }

    @Test
    void aFailedDetailReadCancelsItsSiblings()
            throws Exception
    {
        CountDownLatch started = new CountDownLatch(4);
        CountDownLatch interrupted = new CountDownLatch(3);
        doAnswer(call -> {
            started.countDown();
            try {
                assertThat(started.await(5, SECONDS)).isTrue();
                if (call.<String>getArgument(2).contains("/comment?")) {
                    throw new ResponseStatusException(HttpStatus.BAD_GATEWAY);
                }
                new CountDownLatch(1).await();
                return json("{}");
            }
            catch (InterruptedException failure) {
                interrupted.countDown();
                throw failure;
            }
        }).when(remote).request(eq("connection"), eq("cloud"), argThat(path -> path.startsWith("/rest/api/3/issue/1001/") || path.startsWith("/rest/api/3/user/")),
                eq("GET"), any());

        assertThatThrownBy(() -> jira.detail("connection", "cloud", "1001", true)).isInstanceOf(ResponseStatusException.class);
        assertThat(interrupted.await(5, SECONDS)).isTrue();
    }

    @ParameterizedTest
    @ValueSource(booleans = {false, true})
    void detailReadsStopWhenTheCallerOrServiceStops(boolean shutdown)
            throws Exception
    {
        CountDownLatch started = new CountDownLatch(1);
        CountDownLatch interrupted = new CountDownLatch(1);
        doAnswer(call -> {
            started.countDown();
            try {
                new CountDownLatch(1).await();
                return json("{}");
            }
            catch (InterruptedException failure) {
                interrupted.countDown();
                throw failure;
            }
        }).when(remote).request(eq("connection"), eq("cloud"), eq("/rest/api/3/issue/1001/editmeta"), eq("GET"), any());
        AtomicReference<RuntimeException> failure = new AtomicReference<>();
        AtomicBoolean interruptRestored = new AtomicBoolean();
        Thread caller = Thread.startVirtualThread(() -> {
            try {
                jira.detail("connection", "cloud", "1001", true);
            }
            catch (RuntimeException caught) {
                failure.set(caught);
                interruptRestored.set(Thread.currentThread().isInterrupted());
            }
        });
        try {
            assertThat(started.await(5, SECONDS)).isTrue();
            if (shutdown) {
                jira.close();
            }
            else {
                caller.interrupt();
            }
            assertThat(caller.join(Duration.ofSeconds(5))).isTrue();
            assertThat(failure).doesNotHaveNullValue();
            if (!shutdown) {
                assertThat(failure.get()).isInstanceOf(ResponseStatusException.class);
                assertThat(interruptRestored).isTrue();
            }
            assertThat(interrupted.await(5, SECONDS)).isTrue();
            assertThat(cache.read("connection.cloud.issue.1001.detail", JiraDtos.Detail.class)).isEmpty();
        }
        finally {
            caller.interrupt();
            jira.close();
        }
    }

    @Test
    void richTextPreservesUsefulLinksWithoutRenderingHtml()
            throws Exception
    {
        JsonNode text = json("""
                {"type":"doc","content":[{"type":"paragraph","content":[
                  {"type":"text","text":"<design>","marks":[{"type":"link","attrs":{"href":"https://example.com/design"}}]},
                  {"type":"text","text":" bad","marks":[{"type":"link","attrs":{"href":"javascript:alert(1)"}}]}
                ]}]}
                """);
        assertThat(JiraMapping.markdown("https://example.atlassian.net", text)).contains("[&lt;design&gt;](https://example.com/design)").doesNotContain("javascript:", "<design>");
        assertThat(mapper.valueToTree(JiraMapping.document("first\n\nthird")).path("content")).hasSize(3);
    }

    private JiraDtos.IssuePage issues(Optional<Long> boardId, Optional<Long> sprintId, boolean mine, boolean completed, boolean refresh, Optional<String> nextPageToken)
    {
        List<Long> sprints = sprintId.stream().collect(ImmutableList.toImmutableList());
        JiraQuery query = new JiraQuery(boardId, sprints, JiraQuery.Sprints.ANY, mine, ImmutableList.of(), Optional.empty(), completed);
        return jira.issues("connection", "cloud", query, Optional.empty(), refresh, nextPageToken);
    }

    private static JiraQuery list(JiraQuery.Sprints sprints)
    {
        return new JiraQuery(Optional.empty(), ImmutableList.of(), sprints, false, ImmutableList.of(), Optional.empty(), false);
    }

    /** Answers every search the same way and keeps what was asked. */
    private List<String> searches(String answer)
            throws Exception
    {
        List<String> requests = new ArrayList<>();
        JsonNode page = json(answer);
        doAnswer(call -> {
            requests.add(URLDecoder.decode(call.getArgument(2), StandardCharsets.UTF_8));
            return page;
        }).when(remote).request(eq("connection"), eq("cloud"), startsWith("/rest/api/3/search/jql"), eq("GET"), any());
        return requests;
    }

    private JsonNode completedTicket(String id)
            throws Exception
    {
        ObjectNode ticket = (ObjectNode) ticket();
        ticket.put("id", id);
        ObjectNode fields = (ObjectNode) ticket.path("fields");
        ((ObjectNode) fields.path("status").path("statusCategory")).put("key", "done");
        fields.put("resolutiondate", "2026-09-25T01:00:00Z");
        fields.put("statuscategorychangedate", "2026-09-26T00:00:00Z");
        return ticket;
    }

    private JsonNode assigned(JsonNode ticket, String accountId)
            throws Exception
    {
        ((ObjectNode) ticket.path("fields")).set("assignee", json("{\"accountId\":\"" + accountId + "\",\"displayName\":\"" + accountId + "\"}"));
        return ticket;
    }

    private JsonNode ticket()
            throws Exception
    {
        return json("""
                {"id":"1001","key":"ENG-7","fields":{"summary":"A ticket","description":{"type":"doc","content":[]},
                "updated":"2026-09-26T01:00:00.000+0000","issuetype":{"name":"Story","hierarchyLevel":0},"subtasks":[],"labels":[],
                "status":{"id":"1","name":"To do","statusCategory":{"key":"new"}}}}
                """);
    }

    private JsonNode json(String value)
            throws Exception
    {
        return mapper.readTree(value);
    }

    private static ObjectMapper responses()
    {
        return JsonMapper.builder()
                .addModule(new Jdk8Module())
                .enable(StreamReadFeature.STRICT_DUPLICATE_DETECTION)
                .enable(DeserializationFeature.FAIL_ON_UNKNOWN_PROPERTIES)
                .enable(DeserializationFeature.FAIL_ON_TRAILING_TOKENS)
                .enable(DeserializationFeature.FAIL_ON_NUMBERS_FOR_ENUMS)
                .enable(DeserializationFeature.FAIL_ON_NULL_FOR_PRIMITIVES)
                .disable(DeserializationFeature.ACCEPT_FLOAT_AS_INT)
                .disable(MapperFeature.ALLOW_COERCION_OF_SCALARS)
                .withCoercionConfig(LogicalType.Textual, config -> config
                        .setCoercion(CoercionInputShape.Integer, CoercionAction.Fail)
                        .setCoercion(CoercionInputShape.Float, CoercionAction.Fail)
                        .setCoercion(CoercionInputShape.Boolean, CoercionAction.Fail))
                .build();
    }
}
