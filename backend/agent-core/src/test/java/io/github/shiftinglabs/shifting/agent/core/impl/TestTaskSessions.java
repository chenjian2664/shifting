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
package io.github.shiftinglabs.shifting.agent.core.impl;

import com.google.common.collect.ImmutableList;
import com.google.common.collect.ImmutableMap;
import io.github.shiftinglabs.codej.Agent;
import io.github.shiftinglabs.codej.Session;
import io.github.shiftinglabs.codej.Tool;
import io.github.shiftinglabs.shifting.agent.spi.AgentLaneId;
import io.github.shiftinglabs.shifting.agent.spi.AgentPermissionPolicy;
import io.github.shiftinglabs.shifting.agent.spi.AgentPermissionScope;
import io.github.shiftinglabs.shifting.agent.spi.SessionAccess;
import org.junit.jupiter.api.Test;

import java.nio.file.Path;
import java.util.List;
import java.util.Optional;
import java.util.concurrent.CompletableFuture;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

final class TestTaskSessions
{
    @Test
    void retainedSessionUsesTheNewTurnsHandlersOnlyForMatchingToolContracts()
            throws Exception
    {
        TaskSessions.SessionPlan first = plan("first", false);
        Session provider = mock(Session.class);
        when(provider.keepsProcess()).thenReturn(true);
        TaskSessions.TaskSession session = new TaskSessions.TaskSession(provider, mock(Agent.class), new AgentLaneId("codex"), first, true);
        List<Tool> registered = first.options().tools();
        assertThat(registered).extracting(Tool::subagents).containsExactly(false, true);
        assertThat(registered.getLast().call("{}")).isEqualTo("report first");

        assertThat(session.prepareFor(plan("second", false))).isTrue();
        assertThat(registered.getFirst().call("{}")).isEqualTo("browser second");
        assertThat(registered.getLast().call("{}")).isEqualTo("report second");

        assertThat(session.prepareFor(plan("different access", true))).isFalse();
        session.preventReuse();
        assertThat(session.prepareFor(plan("closed", false))).isFalse();
        assertThat(registered.getFirst().call("{}")).isEqualTo("browser second");
    }

    private static TaskSessions.SessionPlan plan(String turn, boolean delegated)
    {
        Tool browser = Tool.withSchema("browser", "Test the page", "{}", _ -> "browser " + turn);
        Tool report = Tool.withSchema("report_development_result", "Report the result", "{}", _ -> "report " + turn).forSubagents();
        AgentSessionContext context = new AgentSessionContext(Path.of("/work/task-1"), new AgentPermissionScope(AgentPermissionPolicy.AUTO, SessionAccess.FULL, false),
                (request, timeout) -> new CompletableFuture<>(), Optional.empty(), Optional.empty(), Optional.empty(), "",
                ImmutableList.of(delegated ? browser.forSubagents() : browser, report), false, ImmutableList.of());
        return TaskSessions.plan(context, ImmutableMap.of(), ImmutableList.of());
    }

    @Test
    void noSessionMayReadTheSavedCredentialsOrTheDatabase()
    {
        List<Path> closed = ImmutableList.of(Path.of("/data/credentials.key"), Path.of("/data/shifting.db"));
        for (SessionAccess access : SessionAccess.values()) {
            AgentSessionContext context = new AgentSessionContext(Path.of("/work/task-1"), new AgentPermissionScope(AgentPermissionPolicy.AUTO, access, false),
                    (request, timeout) -> new CompletableFuture<>(), Optional.empty(), Optional.empty(), Optional.empty(), "", ImmutableList.of(), false, ImmutableList.of());

            TaskSessions.SessionPlan plan = TaskSessions.plan(context, ImmutableMap.of(), closed);

            assertThat(plan.options().deniedReads()).as(access.name()).containsAll(closed);
        }
    }
}
