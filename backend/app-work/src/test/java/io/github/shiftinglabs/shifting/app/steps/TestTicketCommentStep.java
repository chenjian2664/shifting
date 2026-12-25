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
package io.github.shiftinglabs.shifting.app.steps;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.google.common.collect.ImmutableList;
import io.github.shiftinglabs.shifting.app.jira.JiraIssueContextImpl;
import io.github.shiftinglabs.shifting.app.jira.JiraService;
import io.github.shiftinglabs.shifting.app.service.InMemoryAppSettingsStore;
import io.github.shiftinglabs.shifting.app.service.settings.SourceAccess;
import io.github.shiftinglabs.shifting.app.steps.StepWork.Outcome;
import io.github.shiftinglabs.shifting.core.domain.PullRequestStep;
import io.github.shiftinglabs.shifting.core.domain.PullRequestStep.Author;
import io.github.shiftinglabs.shifting.core.domain.PullRequestStep.Moment;
import io.github.shiftinglabs.shifting.core.domain.PullRequestStep.State;
import io.github.shiftinglabs.shifting.core.domain.StepAction.TicketComment;
import io.github.shiftinglabs.shifting.integration.jira.JiraClient;
import io.github.shiftinglabs.shifting.integration.jira.JiraDtos;
import io.github.shiftinglabs.shifting.integration.jira.impl.DefaultJiraClient;
import io.github.shiftinglabs.shifting.integration.jira.impl.DefaultJiraConnections;
import io.github.shiftinglabs.shifting.integration.jira.impl.JiraActivityLog;
import io.github.shiftinglabs.shifting.integration.jira.impl.JiraCache;
import io.github.shiftinglabs.shifting.integration.jira.impl.JiraSiteFields;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

import java.io.IOException;
import java.io.UncheckedIOException;
import java.time.Instant;
import java.util.Optional;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.AdditionalAnswers.returnsFirstArg;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.ArgumentMatchers.startsWith;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/** With the real connector over connections that answer as Jira does. */
class TestTicketCommentStep
{
    private static final TicketComment COMMENT = new TicketComment("connection", "cloud", "1001", "DEMO-7", "Merged: https://github.com/owner/repo/pull/40");
    private static final String TICKET = "https://demo.atlassian.net/browse/DEMO-7";
    private static final String POSTED = "/rest/api/3/issue/1001/comment";
    private static final JiraDtos.Site SITE = new JiraDtos.Site("cloud", "Demo", "https://demo.atlassian.net");

    private final ObjectMapper mapper = new ObjectMapper().findAndRegisterModules();
    private final DefaultJiraConnections remote = mock(DefaultJiraConnections.class);
    private final SourceAccess access = mock(SourceAccess.class);
    private final JiraIssueContextImpl context = mock(JiraIssueContextImpl.class);
    private final JiraCache cache = new JiraCache(new InMemoryAppSettingsStore(), mapper);
    private final JiraClient client = new DefaultJiraClient(remote, cache, new JiraActivityLog(cache), context, new JiraSiteFields(remote), mapper);
    private final TicketCommentStep comments = new TicketCommentStep(new JiraService(client, context, mock(), mock(), mock(), mock(), mock(), cache, remote, access), client);

    @BeforeEach
    void setUp()
    {
        when(context.metadata(any())).then(returnsFirstArg());
        signedIn("connected");
        when(remote.site("connection", "cloud")).thenReturn(SITE);
        when(remote.request(eq("connection"), eq("cloud"), anyString(), eq("GET"), any())).thenAnswer(call -> answer(call.getArgument(2)));
        when(remote.request(eq("connection"), eq("cloud"), eq(POSTED), eq("POST"), any())).thenReturn(json("{\"id\":\"55\"}"));
        reachable();
    }

    @AfterEach
    void stopReads()
    {
        client.close();
    }

    @Test
    void theSameAttemptIsPostedOnceAndSaysWhereItIs()
    {
        assertThat(comments.check("workspace", COMMENT)).isEqualTo(COMMENT);
        assertThat(run(1)).isEqualTo(Outcome.done(Optional.of(TICKET)));
        assertThat(run(1)).isEqualTo(Outcome.done(Optional.of(TICKET)));
        posted(1);
        // The user sent it again after an outcome that nobody knew.
        assertThat(run(2)).isEqualTo(Outcome.done(Optional.of(TICKET)));
        posted(2);
    }

    @Test
    void aTicketThatShiftingHasNotSeenIsReadOnceAndNamedAsItIs()
    {
        assertThat(comments.check("workspace", new TicketComment("connection", "cloud", "1001", "DEMO-8", COMMENT.text()))).isEqualTo(COMMENT);
        comments.check("workspace", COMMENT);
        verify(remote, times(1)).request(eq("connection"), eq("cloud"), startsWith("/rest/api/3/issue/1001?"), eq("GET"), any());
    }

    @Test
    void whatCannotWorkIsRefusedBeforeItIsPlanned()
    {
        doThrow(new ResponseStatusException(HttpStatus.NOT_FOUND, "Jira request was rejected (HTTP 404).")).when(remote)
                .request(eq("connection"), eq("cloud"), startsWith("/rest/api/3/issue/1002?"), eq("GET"), any());
        assertThatThrownBy(() -> comments.check("workspace", new TicketComment("connection", "cloud", "1002", "DEMO-9", "Merged."))).hasMessageContaining("HTTP 404");
        signedIn("error");
        assertThatThrownBy(() -> comments.check("workspace", COMMENT)).hasMessage("The sign-in to this Jira site ended. Reconnect it in Settings → Integrations → Jira.");
        when(access.refusal("workspace", "cloud")).thenReturn(Optional.of("demo.atlassian.net is not allowed in this repository"));
        assertThatThrownBy(() -> comments.check("workspace", COMMENT)).hasMessage("demo.atlassian.net is not allowed in this repository");
    }

    @Test
    void aSiteThatTheUserClosedMeanwhileGetsNothing()
    {
        when(access.refusal("workspace", "cloud")).thenReturn(Optional.of("demo.atlassian.net is not allowed in this repository"));
        assertThat(run(1)).isEqualTo(Outcome.failed("demo.atlassian.net is not allowed in this repository"));
        posted(0);
    }

    @Test
    void whatNeverReachedJiraOrWasRefusedThereFailedForSure()
    {
        // No network when the sign-in is renewed, right before the comment would go out.
        doThrow(new ResponseStatusException(HttpStatus.BAD_GATEWAY, "Jira could not be reached. Check your connection and try again.")).when(remote)
                .request(anyString(), anyString(), anyString(), anyString(), any(), any());
        assertThat(run(1)).isEqualTo(Outcome.failed("Jira could not be reached. Check your connection and try again."));
        posted(0);

        // The service that renews it refuses.
        doThrow(new ResponseStatusException(HttpStatus.CONFLICT, "Jira request was rejected (HTTP 409).")).when(remote)
                .request(anyString(), anyString(), anyString(), anyString(), any(), any());
        assertThat(run(2)).isEqualTo(Outcome.failed("Jira request was rejected (HTTP 409)."));
        posted(0);

        reachable();
        int attempt = 3;
        for (HttpStatus status : ImmutableList.of(HttpStatus.FORBIDDEN, HttpStatus.CONFLICT)) {
            doThrow(new ResponseStatusException(status, "Jira request was rejected.")).when(remote).request(eq("connection"), eq("cloud"), eq(POSTED), eq("POST"), any());
            assertThat(run(attempt++)).as("%s", status).isEqualTo(Outcome.failed("Jira request was rejected."));
        }
        posted(2);
    }

    @Test
    void aLostAnswerIsUnsureAndSaysWhereToLook()
    {
        doThrow(new ResponseStatusException(HttpStatus.BAD_GATEWAY, "Jira could not be reached.")).when(remote)
                .request(eq("connection"), eq("cloud"), eq(POSTED), eq("POST"), any());
        assertThat(run(1)).isEqualTo(new Outcome(State.UNSURE, Optional.of("Jira did not answer, so the comment may be there already. Look at DEMO-7 first."),
                Optional.of(TICKET)));
        posted(1);
    }

    private void reachable()
    {
        doAnswer(call -> {
            call.<Runnable>getArgument(5).run();
            return remote.request(call.getArgument(0), call.getArgument(1), call.getArgument(2), call.getArgument(3), call.getArgument(4));
        }).when(remote).request(anyString(), anyString(), anyString(), anyString(), any(), any());
    }

    private Outcome run(int attempt)
    {
        Instant now = Instant.EPOCH;
        return comments.run(new PullRequestStep("step", "workspace", Optional.of("PULL:8:40"), Optional.empty(), Optional.empty(), Moment.MERGED, COMMENT, Author.USER,
                Optional.empty(), State.STARTED, Optional.empty(), attempt, Optional.empty(), Optional.empty(), 1, now, now), Optional.empty());
    }

    private void posted(int times)
    {
        verify(remote, times(times)).request(eq("connection"), eq("cloud"), eq(POSTED), eq("POST"), any());
    }

    private void signedIn(String state)
    {
        JiraDtos.Connection connection = new JiraDtos.Connection("connection", state, ImmutableList.of(SITE), Optional.empty(), Optional.empty(), Optional.empty(),
                Optional.of(new JiraDtos.Account("ana", "Ana", Optional.empty())), Optional.empty(), "api_token", Optional.of("ana@demo.example"));
        when(remote.list()).thenReturn(ImmutableList.of(connection));
        when(remote.get("connection")).thenReturn(connection);
    }

    private JsonNode answer(String path)
    {
        if (path.startsWith("/rest/api/3/issue/1001?")) {
            return json("""
                    {"id":"1001","key":"DEMO-7","fields":{"summary":"Uploads fail over 10 MB","description":{"type":"doc","content":[]},
                    "updated":"2026-09-26T01:00:00.000+0000","issuetype":{"name":"Story","hierarchyLevel":0},"subtasks":[],"labels":[],
                    "status":{"id":"1","name":"To do","statusCategory":{"key":"new"}}}}
                    """);
        }
        return json(path.contains("/user/assignable") ? "[]" : "{\"issues\":[],\"comments\":[],\"total\":0,\"transitions\":[],\"fields\":{}}");
    }

    private JsonNode json(String value)
    {
        try {
            return mapper.readTree(value);
        }
        catch (IOException failure) {
            throw new UncheckedIOException(failure);
        }
    }
}
