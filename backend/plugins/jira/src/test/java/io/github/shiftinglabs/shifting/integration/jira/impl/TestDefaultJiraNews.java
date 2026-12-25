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

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.google.common.collect.ImmutableList;
import com.google.common.collect.ImmutableMap;
import io.github.shiftinglabs.shifting.core.store.AppSettingsStore;
import io.github.shiftinglabs.shifting.integration.jira.JiraDtos;
import io.github.shiftinglabs.shifting.integration.jira.JiraIssue;
import io.github.shiftinglabs.shifting.integration.jira.JiraNews.TicketNews;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.ConcurrentHashMap;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.ArgumentMatchers.startsWith;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.doReturn;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class TestDefaultJiraNews
{
    private static final Instant NOW = Instant.parse("2026-12-24T10:00:00Z");
    private static final String HISTORY = "/rest/api/3/changelog/bulkfetch";

    private final ObjectMapper mapper = new ObjectMapper().findAndRegisterModules();
    private final DefaultJiraConnections remote = mock(DefaultJiraConnections.class);
    private final Map<String, String> saved = new ConcurrentHashMap<>();
    private final AppSettingsStore settings = mock(AppSettingsStore.class);
    private final JiraCache cache = new JiraCache(settings, mapper);

    @BeforeEach
    void setup()
            throws Exception
    {
        when(settings.get(anyString())).thenAnswer(call -> Optional.ofNullable(saved.get(call.<String>getArgument(0))));
        doAnswer(call -> saved.put(call.getArgument(0), call.getArgument(1))).when(settings).put(anyString(), anyString());
        when(remote.site("connection", "cloud")).thenReturn(new JiraDtos.Site("cloud", "Example", "https://example.atlassian.net"));
        doReturn(json("""
                [{"id":"customfield_20","name":"Sprint","schema":{"custom":"com.pyxis.greenhopper.jira:gh-sprint"}},{"id":"customfield_21","name":"Story Points","schema":{"type":"number"}}]
                """)).when(remote).request("connection", "cloud", "/rest/api/3/field", "GET", Optional.empty());
        doReturn(json("{\"comments\":[]}")).when(remote).request(eq("connection"), eq("cloud"), startsWith("/rest/api/3/issue/"), eq("GET"), any());
        ticket("1", "2026-12-24T09:00:00.000+0000");
        ticket("2", "2026-12-23T09:00:00.000+0000");
        ticket("3", "2026-11-01T09:00:00.000+0000");
    }

    @Test
    void ticketsThatMovedAreAskedForTogetherAndOnlyOnce()
            throws Exception
    {
        doReturn(json("""
                {"issueChangeLogs":[{"issueId":"1","changeHistories":[
                   {"id":"7","created":1798102800,"author":{"accountId":"ana","displayName":"Ana"},"items":[{"field":"priority","fromString":"Medium","toString":"High"}]},
                   {"id":"6","created":1790000000000,"items":[{"field":"status","fromString":"To do","toString":"Done"}]}]}],"nextPageToken":"more"}
                """), json("""
                {"issueChangeLogs":[{"issueId":"2","changeHistories":[{"id":"8","created":1798016400000,"items":[{"field":"Sprint","toString":"Lake 31"}]}]}]}
                """)).when(remote).request(eq("connection"), eq("cloud"), eq(HISTORY), eq("POST"), any());
        doReturn(json("""
                {"comments":[{"id":"9","created":"2026-12-24T08:59:00.000+0000","author":{"accountId":"dana","displayName":"Dana"},
                  "body":{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"Is a date known?"}]}]}}]}
                """)).when(remote).request(eq("connection"), eq("cloud"), startsWith("/rest/api/3/issue/1/comment?orderBy=-created"), eq("GET"), any());
        DefaultJiraNews news = news(NOW);

        List<TicketNews> read = news.news("connection", "cloud", ImmutableList.of("1", "2", "3", "gone"), true);
        assertThat(read).extracting(TicketNews::issueId).containsExactly("1", "2", "3");
        // A change older than two weeks is no news.
        assertThat(read.get(0).changes()).extracting(change -> change.kind() + " " + change.actor().orElseThrow().displayName() + " " + change.to().or(change::text).orElseThrow())
                .containsExactly("PRIORITY Ana High", "COMMENT Dana Is a date known?");
        assertThat(read.get(1).changes()).singleElement().satisfies(change -> assertThat(change.to()).contains("Lake 31"));
        assertThat(read.get(2).changes()).isEmpty();
        verify(remote).request("connection", "cloud", HISTORY, "POST", Optional.of(ImmutableMap.of("issueIdsOrKeys", ImmutableList.of("1", "2"),
                "fieldIds", ImmutableList.of("status", "priority", "assignee", "duedate", "customfield_20", "customfield_21"), "maxResults", 5000)));

        assertThat(news.news("connection", "cloud", ImmutableList.of("1", "2", "3"), true)).isEqualTo(read);
        assertThat(news.news("connection", "cloud", ImmutableList.of("1", "2", "3"), false)).isEqualTo(read);
        verify(remote, times(2)).request(eq("connection"), eq("cloud"), eq(HISTORY), eq("POST"), any());
        ticket("2", "2026-12-24T09:30:00.000+0000");
        doReturn(json("{\"issueChangeLogs\":[]}")).when(remote).request(eq("connection"), eq("cloud"), eq(HISTORY), eq("POST"), any());
        news.news("connection", "cloud", ImmutableList.of("1", "2", "3"), true);
        verify(remote, times(3)).request(eq("connection"), eq("cloud"), eq(HISTORY), eq("POST"), any());
        verify(remote, times(1)).request(eq("connection"), eq("cloud"), startsWith("/rest/api/3/issue/1/comment"), eq("GET"), any());
        verify(remote, times(2)).request(eq("connection"), eq("cloud"), startsWith("/rest/api/3/issue/2/comment"), eq("GET"), any());
    }

    @Test
    void aTicketWhoseCommentsFailIsAskedForAgainAndTheOthersStay()
            throws Exception
    {
        doReturn(json("{\"issueChangeLogs\":[]}")).when(remote).request(eq("connection"), eq("cloud"), eq(HISTORY), eq("POST"), any());
        doThrow(new ResponseStatusException(HttpStatus.TOO_MANY_REQUESTS)).when(remote)
                .request(eq("connection"), eq("cloud"), startsWith("/rest/api/3/issue/1/comment"), eq("GET"), any());
        DefaultJiraNews news = news(NOW);
        assertThat(news.news("connection", "cloud", ImmutableList.of("1", "2"), true)).hasSize(2);
        news.news("connection", "cloud", ImmutableList.of("1", "2"), true);
        verify(remote, times(2)).request(eq("connection"), eq("cloud"), startsWith("/rest/api/3/issue/1/comment"), eq("GET"), any());
        verify(remote, times(1)).request(eq("connection"), eq("cloud"), startsWith("/rest/api/3/issue/2/comment"), eq("GET"), any());
    }

    @Test
    void aLookIsKeptPerTicketAndAnswersWithTheOneBefore()
    {
        Instant dayBefore = NOW.minus(Duration.ofDays(1));
        assertThat(looks(news(NOW).news("connection", "cloud", ImmutableList.of("1", "2"), false))).containsExactly(dayBefore, dayBefore);
        // The first read of a site fixes where its news start, so waiting does not hide what came in between.
        Instant later = NOW.plusSeconds(3600);
        assertThat(looks(news(later).looked("connection", "cloud", ImmutableList.of("1")))).containsExactly(dayBefore);
        assertThat(looks(news(later).news("connection", "cloud", ImmutableList.of("1", "2"), false))).containsExactly(later, dayBefore);
        Instant month = NOW.plus(Duration.ofDays(40));
        news(month).looked("connection", "cloud", ImmutableList.of("2"));
        assertThat(looks(news(month).news("connection", "cloud", ImmutableList.of("1", "2"), false))).containsExactly(month.minus(Duration.ofDays(30)), month);
        assertThat(saved.get("jira.looks.cloud")).doesNotContain("\"1\"");
    }

    @Test
    void countsWhatOthersWroteSinceTheUserLastOpenedTheTicket()
    {
        Instant began = NOW.minus(Duration.ofDays(2));
        JiraIssue ticket = commented(comment("0", "ana", "2026-12-20T09:00:00.000+0000", false), comment("1", "ana", "2026-12-23T09:00:00.000+0000", false),
                comment("2", "me", "2026-12-24T09:20:00.000+0000", true), comment("3", "ben", "2026-12-24T09:30:00.000+0000", false));
        assertThat(news(NOW).unseenComments(ticket, began)).as("the work began after the first").isEqualTo(2);
        assertThat(saved).as("asking is no first read of the site's news").doesNotContainKey("jira.looks.cloud");

        news(NOW.minus(Duration.ofMinutes(45))).looked("connection", "cloud", ImmutableList.of("1"));
        assertThat(news(NOW).unseenComments(ticket, began)).as("only Ben's: an edit makes no old comment a new one").isEqualTo(1);
        news(NOW).looked("connection", "cloud", ImmutableList.of("2"));
        assertThat(news(NOW).unseenComments(ticket, began)).as("another ticket was opened").isEqualTo(1);
        news(NOW).looked("connection", "cloud", ImmutableList.of("1"));
        assertThat(news(NOW).unseenComments(ticket, began)).isZero();
    }

    @Test
    void withoutALookNothingIsNewThatALookNoLongerKeptMayHaveSeen()
    {
        JiraIssue ticket = commented(comment("1", "ana", "2026-11-10T09:00:00.000+0000", false), comment("2", "ana", "2026-12-20T09:00:00.000+0000", false));

        assertThat(news(NOW).unseenComments(ticket, NOW.minus(Duration.ofDays(60)))).isEqualTo(1);
    }

    /** Each was edited just now. */
    private static JiraDtos.Comment comment(String id, String author, String created, boolean mine)
    {
        return new JiraDtos.Comment(id, Optional.empty(), new JiraDtos.Person(author, author, Optional.empty()), "Words", created, "2026-12-24T09:59:00.000+0000", mine,
                Optional.empty());
    }

    private JiraIssue commented(JiraDtos.Comment... comments)
    {
        return cache.read("connection.cloud.issue.1", JiraIssue.class).orElseThrow().withComments(ImmutableList.copyOf(comments), false);
    }

    private static List<Instant> looks(List<TicketNews> news)
    {
        return news.stream().map(TicketNews::lookedAt).collect(ImmutableList.toImmutableList());
    }

    private DefaultJiraNews news(Instant now)
    {
        return new DefaultJiraNews(remote, cache, new JiraSiteFields(remote), Clock.fixed(now, ZoneOffset.UTC));
    }

    private void ticket(String id, String updated)
            throws Exception
    {
        cache.write("connection.cloud.issue." + id, JiraMapping.issue("connection", "cloud", "https://example.atlassian.net",
                json("{\"id\":\"" + id + "\",\"key\":\"ENG-" + id + "\",\"fields\":{\"updated\":\"" + updated + "\"}}")));
    }

    private JsonNode json(String value)
            throws Exception
    {
        return mapper.readTree(value);
    }
}
