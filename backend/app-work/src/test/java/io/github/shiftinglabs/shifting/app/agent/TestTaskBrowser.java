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
package io.github.shiftinglabs.shifting.app.agent;

import com.google.common.collect.ImmutableList;
import com.google.common.collect.ImmutableMap;
import io.github.shiftinglabs.codej.Tool;
import io.github.shiftinglabs.shifting.agent.core.AgentTaskDefaults;
import io.github.shiftinglabs.shifting.agent.core.AgentTurn;
import io.github.shiftinglabs.shifting.agent.core.AgentTurnSettings;
import io.github.shiftinglabs.shifting.agent.core.RepositoryIdentity;
import io.github.shiftinglabs.shifting.agent.core.TaskId;
import io.github.shiftinglabs.shifting.agent.core.TaskWorktree;
import io.github.shiftinglabs.shifting.agent.core.TitleSource;
import io.github.shiftinglabs.shifting.agent.core.TurnId;
import io.github.shiftinglabs.shifting.agent.core.store.AgentTaskStore;
import io.github.shiftinglabs.shifting.agent.core.store.AgentTurnStore;
import io.github.shiftinglabs.shifting.agent.spi.AgentLaneId;
import io.github.shiftinglabs.shifting.agent.spi.AgentPermissionPolicy;
import io.github.shiftinglabs.shifting.app.agent.TaskBrowser.Request;
import io.github.shiftinglabs.shifting.app.agent.TaskBrowser.Snapshot;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

import java.nio.file.Path;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.Optional;
import java.util.concurrent.FutureTask;
import java.util.concurrent.TimeUnit;

import static io.github.shiftinglabs.shifting.agent.core.AgentTaskFixtures.attended;
import static io.github.shiftinglabs.shifting.agent.core.AgentTaskFixtures.created;
import static io.github.shiftinglabs.shifting.agent.core.AgentTaskFixtures.tools;
import static io.github.shiftinglabs.shifting.agent.spi.ToolSchemas.json;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

class TestTaskBrowser
{
    private static final String SNAPSHOT = "{\"action\":\"snapshot\"}";
    private static final String CLICK = "{\"action\":\"click\",\"target\":\"a01b22c8-3\"}";
    private static final String OPEN = "{\"action\":\"open\",\"url\":\"http://localhost:5173/demo\"}";

    private final TaskId id = TaskId.random();
    private final AgentTaskStore tasks = mock(AgentTaskStore.class);
    private final AgentTurnStore turns = mock(AgentTurnStore.class);
    private final Clock clock = mock(Clock.class);
    private final TaskBrowser browser = new TaskBrowser(tasks, turns, new TaskTurnWords(turns, mock(), mock(), mock(), mock(), mock(), mock()), clock);
    private final AgentTurn turn = turn(id, "first");
    private volatile Instant now = Instant.EPOCH;

    @BeforeEach
    void start()
            throws InterruptedException
    {
        when(clock.instant()).thenAnswer(_ -> now);
        when(clock.millis()).thenAnswer(_ -> now.toEpochMilli());
        register(turn, true);
        browser.poll(-1);
    }

    @AfterEach
    void close()
    {
        browser.close();
    }

    @Test
    void onlyTheRootOfAnInteractiveTaskGetsTheTool()
    {
        assertThat(tool(id).subagents()).isFalse();
        register(turn, false);
        assertThat(browser.offer(attended(id.toString()))).isEmpty();
    }

    @Test
    void aRetainedSessionChecksWhoStartedEachTurn()
            throws Exception
    {
        when(turns.findActive(id)).thenReturn(Optional.empty());
        Tool tool = tool(id);
        assertThatThrownBy(() -> tool.call(SNAPSHOT)).hasMessageContaining("active turn");
        register(turn(id, "rule:autofix"), true);
        assertThatThrownBy(() -> tool.call(SNAPSHOT)).hasMessageContaining("started by the user");
        register(turn.requestCancellation(now), true);
        assertThatThrownBy(() -> tool.call(SNAPSHOT)).hasMessageContaining("active turn");
        assertThat(browser.poll(-1).pending()).isEmpty();
    }

    @Test
    void bindsEachCallToItsTurnAndNeverRepeatsAnAction()
            throws Exception
    {
        Tool tool = tool(id);
        FutureTask<String> reply = ask(tool, CLICK);
        Snapshot first = browser.poll(0);
        Request request = first.requests().getFirst();
        assertThat(request).isEqualTo(new Request(request.id(), id.toString(), turn.id().toString(), 20_000, ImmutableMap.of("action", "click", "target", "a01b22c8-3")));
        assertThat(browser.poll(-1)).isEqualTo(new Snapshot(first.version(), ImmutableList.of(request.id()), ImmutableList.of()));
        assertThatThrownBy(() -> tool.call(CLICK)).hasMessageContaining("previous browser action");

        TaskId other = TaskId.random();
        register(turn(other, "second"), true);
        FutureTask<String> second = ask(tool(other), OPEN);
        Snapshot next = browser.poll(first.version());
        Request open = next.requests().getFirst();
        assertThat(open.taskId()).isEqualTo(other.toString());
        assertThat(open.expiresAt()).isEqualTo(90_000);
        assertThat(next.pending()).containsExactlyInAnyOrder(open.id(), request.id());
        browser.complete(open.id(), "Allowed");
        assertThat(second.get(3, TimeUnit.SECONDS)).isEqualTo("Allowed");
        browser.complete(open.id(), "Late");
        browser.complete(request.id(), "Saved");
        assertThat(reply.get(3, TimeUnit.SECONDS)).isEqualTo("Saved");
        assertThat(browser.poll(next.version()).pending()).isEmpty();

        long browserVersion = browser.poll(-1).version();
        AgentTurn later = turn(id, "next");
        register(later, true);
        FutureTask<String> reused = ask(tool, SNAPSHOT);
        Request observed = browser.poll(browserVersion).requests().getFirst();
        assertThat(observed.turnId()).isEqualTo(later.id().toString());
        browser.complete(observed.id(), "New page");
        assertThat(reused.get(3, TimeUnit.SECONDS)).isEqualTo("New page");
    }

    @Test
    void stopWithdrawsAPendingPromptEvenWhenTheDesktopIsSilent()
            throws Exception
    {
        FutureTask<String> reply = ask(tool(id), OPEN);
        Snapshot first = browser.poll(0);
        when(turns.findActive(id)).thenReturn(Optional.of(turn.requestCancellation(now)));
        assertThatThrownBy(() -> reply.get(3, TimeUnit.SECONDS)).cause().hasMessageContaining("stopped");
        assertThat(browser.poll(first.version()).pending()).isEmpty();
        browser.complete(first.requests().getFirst().id(), "Allowed");
    }

    @Test
    void anUnconfirmedClickExpiresAndAStaleDesktopReceivesNothing()
            throws Exception
    {
        Tool tool = tool(id);
        FutureTask<String> reply = ask(tool, CLICK);
        Request request = browser.poll(0).requests().getFirst();
        now = Instant.ofEpochMilli(request.expiresAt());
        browser.complete(request.id(), "Too late");
        assertThatThrownBy(() -> reply.get(3, TimeUnit.SECONDS)).cause().hasMessageContaining("unconfirmed");
        now = now.plusSeconds(40);
        assertThatThrownBy(() -> tool.call(OPEN)).hasMessageContaining("unavailable");
        assertThat(browser.poll(-1).pending()).isEmpty();
    }

    @ParameterizedTest
    @ValueSource(strings = {
            SNAPSHOT,
            "{\"action\":\"open\",\"url\":\"http://127.0.0.1:1024/index?qa=1#test\"}",
            "{\"action\":\"open\",\"url\":\"http://localhost:65535\"}",
            "{\"action\":\"type\",\"target\":\"a01b22c8-3\",\"text\":\"\"}",
            "{\"action\":\"type\",\"target\":\"a01b22c8-3\",\"text\":\"example\"}",
            "{\"action\":\"press\",\"key\":\"ArrowUp\"}",
            "{\"action\":\"scroll\",\"direction\":\"down\"}"})
    void onlyTheArgumentsForThatActionReachTheDesktop(String command)
            throws Exception
    {
        FutureTask<String> reply = ask(tool(id), command);
        Request request = browser.poll(0).requests().getFirst();
        assertThat(json(ImmutableMap.copyOf(request.command()))).isEqualTo(command);
        browser.complete(request.id(), "Done");
        assertThat(reply.get(3, TimeUnit.SECONDS)).isEqualTo("Done");
    }

    @ParameterizedTest
    @ValueSource(strings = {
            "https://localhost:5173", "http://localhost", "http://localhost:1023", "http://localhost:65536", "http://localhost:05173",
            "http://localhost.example.com:5173", "http://someone@localhost:5173", "http://localhost:5173@other.example:5173", "http://@localhost:5173",
            "http://127.1:5173", "http://[::1]:5173", "http://127.0.0.2:5173", "http://localhost:5173\\@other.example/", "http://localhost:5173/a\\b"})
    void refusesEverythingExceptAnExplicitLocalDevServer(String url)
            throws Exception
    {
        Tool tool = tool(id);
        assertThatThrownBy(() -> tool.call(json(ImmutableMap.of("action", "open", "url", url)))).isInstanceOf(IllegalArgumentException.class);
        assertThat(browser.poll(-1).pending()).isEmpty();
    }

    @ParameterizedTest
    @ValueSource(strings = {
            "{}", "{\"action\":\"executeJavaScript\"}", "{\"action\":\"snapshot\",\"taskId\":\"other\"}", "{\"action\":\"click\"}",
            "{\"action\":\"click\",\"target\":1}", "{\"action\":\"type\",\"target\":\"button\",\"text\":true}",
            "{\"action\":\"scroll\",\"direction\":\"left\"}", "{\"action\":\"press\",\"key\":\"Meta\"}", "{\"action\":\"press\",\"key\":\"Enter\",\"text\":\"x\"}"})
    void refusesIncompleteOrUnexpectedArguments(String command)
            throws Exception
    {
        Tool tool = tool(id);
        assertThatThrownBy(() -> tool.call(command)).isInstanceOf(IllegalArgumentException.class);
        assertThat(browser.poll(-1).pending()).isEmpty();
    }

    private void register(AgentTurn active, boolean interactive)
    {
        TaskId task = active.taskId();
        TaskWorktree worktree = new TaskWorktree(task, "workspace", RepositoryIdentity.valueOf("owner/repo"),
                Path.of("/tmp", task.toString()), "shifting/task/" + task, "a".repeat(40));
        when(tasks.find(task)).thenReturn(Optional.of(created(task, interactive, "Test saving", TitleSource.USER, AgentLaneId.CODEX_CLI, worktree,
                AgentTaskDefaults.forPermission(AgentPermissionPolicy.AUTO), now)));
        when(turns.findActive(task)).thenReturn(Optional.of(active));
    }

    private static AgentTurn turn(TaskId task, String key)
    {
        return AgentTurn.accepted(TurnId.random(), task, key, new AgentTurnSettings(Optional.of("model"), Optional.empty(), AgentPermissionPolicy.AUTO, Duration.ZERO,
                ImmutableList.of(), Optional.empty(), Optional.empty()), Instant.EPOCH);
    }

    private Tool tool(TaskId task)
    {
        return tools(browser, attended(task.toString())).get("browser");
    }

    private static FutureTask<String> ask(Tool tool, String command)
    {
        FutureTask<String> reply = new FutureTask<>(() -> tool.call(command));
        Thread.startVirtualThread(reply);
        return reply;
    }
}
