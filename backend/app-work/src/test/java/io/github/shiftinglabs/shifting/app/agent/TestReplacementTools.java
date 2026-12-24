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
import io.github.shiftinglabs.codej.Tool;
import io.github.shiftinglabs.shifting.agent.core.AgentTask;
import io.github.shiftinglabs.shifting.agent.core.AgentTaskDefaults;
import io.github.shiftinglabs.shifting.agent.core.AgentTurn;
import io.github.shiftinglabs.shifting.agent.core.AgentTurnSettings;
import io.github.shiftinglabs.shifting.agent.core.DevelopmentTurnOrigin;
import io.github.shiftinglabs.shifting.agent.core.RepositoryIdentity;
import io.github.shiftinglabs.shifting.agent.core.TaskId;
import io.github.shiftinglabs.shifting.agent.core.TaskWorktree;
import io.github.shiftinglabs.shifting.agent.core.TitleSource;
import io.github.shiftinglabs.shifting.agent.core.TurnId;
import io.github.shiftinglabs.shifting.agent.core.store.AgentTurnStore;
import io.github.shiftinglabs.shifting.agent.spi.AgentApprovalHandler;
import io.github.shiftinglabs.shifting.agent.spi.AgentLaneId;
import io.github.shiftinglabs.shifting.agent.spi.AgentPermissionPolicy;
import io.github.shiftinglabs.shifting.agent.spi.AgentSessionRef;
import io.github.shiftinglabs.shifting.agent.spi.PreparedWrite;
import io.github.shiftinglabs.shifting.agent.spi.ProviderApprovalDecision;
import io.github.shiftinglabs.shifting.agent.spi.ProviderApprovalRequest;
import io.github.shiftinglabs.shifting.agent.spi.SessionTools;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

import java.nio.file.Path;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.concurrent.CompletableFuture;

import static io.github.shiftinglabs.shifting.agent.core.AgentTaskFixtures.attended;
import static io.github.shiftinglabs.shifting.agent.core.AgentTaskFixtures.created;
import static io.github.shiftinglabs.shifting.agent.core.AgentTaskFixtures.tools;
import static io.github.shiftinglabs.shifting.app.items.PrivateItemsFixtures.provider;
import static java.time.Instant.EPOCH;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class TestReplacementTools
{
    private static final AgentTurnSettings SETTINGS = new AgentTurnSettings(Optional.of("model"), Optional.empty(), AgentPermissionPolicy.AUTO,
            Duration.ofMinutes(10), ImmutableList.of(), Optional.empty(), Optional.empty());
    private final TaskId id = TaskId.random();
    private final AgentTask task = created(id, true, "Fix ordering", TitleSource.USER, AgentLaneId.CODEX_CLI,
            new TaskWorktree(id, "workspace", new RepositoryIdentity("owner", "repo"), Path.of("/tmp", id.toString()), "shifting/task/" + id, "a".repeat(40)),
            AgentTaskDefaults.forPermission(AgentPermissionPolicy.AUTO), EPOCH);
    private final AgentTurn turn = AgentTurn.accepted(TurnId.random(), id, "first", SETTINGS, EPOCH);
    private final TaskPullRequestReplacementService replacements = mock(TaskPullRequestReplacementService.class);
    private final AgentTurnStore turns = mock(AgentTurnStore.class);
    private final ReplacementTools feature = new ReplacementTools(provider(replacements), turns);
    private final List<ProviderApprovalRequest> cards = new ArrayList<>();

    @BeforeEach
    void setUp()
    {
        when(replacements.eligible(id)).thenReturn(Optional.of(task));
        when(turns.findActive(id)).thenReturn(Optional.of(turn));
        when(replacements.prepare(eq(id), eq(turn.id()), anyString(), any())).thenAnswer(call -> new PreparedWrite("Replace PR #7 with branch " + call.getArgument(2),
                () -> "Replaced PR #7 with PR #8", call.<Optional<String>>getArgument(3).filter("replace it as fix-value"::equals)));
    }

    @Test
    void replacesAtOnceOnTheUsersOwnWordsAndOtherwiseOnItsCard()
            throws Exception
    {
        SessionTools offered = feature.offer(attended(id, answering(ProviderApprovalDecision.deny()))).orElseThrow();
        assertThat(offered.instructions()).contains("replace_task_pull_request", "Only the root agent may call this tool");
        Tool replace = offered.tools().getFirst();
        assertThat(offered.tools()).hasSize(1);
        assertThat(replace.subagents()).isFalse();
        assertThat(replace.call("{\"branch\":\"fix-value\",\"words\":\"replace it as fix-value\"}")).isEqualTo("Replaced PR #7 with PR #8");
        assertThat(cards).isEmpty();

        assertThat(replace.call("{\"branch\":\"fix-value\",\"words\":\"looks good\"}"))
                .isEqualTo("Replacement was not approved. No replacement was performed. Do not retry without a new user request.");
        assertThat(replace(ProviderApprovalDecision.expired()).call("{\"branch\":\"fix-value\"}"))
                .isEqualTo("Replacement approval expired. No replacement was performed. Do not retry without a new user request.");
        assertThat(replace(ProviderApprovalDecision.allow()).call("{\"branch\":\"fix-value\"}")).isEqualTo("Replaced PR #7 with PR #8");
        assertThat(cards).hasSize(3).allSatisfy(card -> {
            assertThat(card.title()).isEqualTo("Replace task pull request");
            assertThat(card.detail()).isEqualTo("Replace PR #7 with branch fix-value");
            assertThat(card.requestedPermissions()).containsExactly("replace_task_pull_request");
        });
    }

    @Test
    void offersNothingOutsideTheUsersRunningTurn()
    {
        when(turns.findActive(id)).thenReturn(Optional.empty());
        assertThat(offered()).isFalse();
        when(turns.findActive(id)).thenReturn(Optional.of(turn.requestCancellation(EPOCH)));
        assertThat(offered()).isFalse();
        when(turns.findActive(id)).thenReturn(Optional.of(turn.withDevelopmentOrigin(new DevelopmentTurnOrigin(DevelopmentTurnOrigin.Kind.CREATE_DRAFT_PR, TurnId.random()))));
        assertThat(offered()).isFalse();
        when(turns.findActive(id)).thenReturn(Optional.of(turn));
        assertThat(offered()).isTrue();
        // App Server cannot add a root-only tool to a conversation that started without one.
        when(replacements.eligible(id)).thenReturn(Optional.of(task.withSessionReference(new AgentSessionRef(AgentLaneId.CODEX_CLI, 1, "old-thread"), EPOCH)));
        assertThat(offered()).isFalse();
        when(replacements.eligible(id)).thenReturn(Optional.of(task.withSessionReference(new AgentSessionRef(AgentLaneId.CODEX_CLI, 2, "new-thread"), EPOCH)));
        assertThat(offered()).isTrue();
        when(replacements.eligible(id)).thenReturn(Optional.empty());
        assertThat(offered()).isFalse();
    }

    @Test
    void aFailedReplacementNamesWhereItStopped()
    {
        when(replacements.prepare(any(), any(), any(), any())).thenThrow(new IllegalStateException("The task pull request changed"));
        assertThatThrownBy(() -> replace(ProviderApprovalDecision.allow()).call("{\"branch\":\"fix-value\"}")).isInstanceOf(IllegalStateException.class)
                .hasMessage("Pull request replacement stopped: The task pull request changed");
    }

    @ParameterizedTest
    @ValueSource(strings = {"{}", "[]", "{\"branch\":false}", "{\"branch\":\" \"}", "{\"branch\":\"fix-value\",\"authorized\":true}",
            "{\"branch\":\"fix-value\",\"words\":\" \"}", "{\"branch\":\"fix-value\",\"words\":7}", "{\"words\":\"replace it\"}"})
    void refusesAnInvalidBranch(String arguments)
    {
        assertThatThrownBy(() -> replace(ProviderApprovalDecision.allow()).call(arguments)).as(arguments).isInstanceOf(IllegalArgumentException.class)
                .hasMessageStartingWith("replace_task_pull_request requires a non-empty branch");
        verify(replacements, never()).prepare(any(), any(), any(), any());
    }

    private boolean offered()
    {
        return feature.offer(attended(id, answering(ProviderApprovalDecision.deny()))).isPresent();
    }

    private Tool replace(ProviderApprovalDecision decision)
    {
        return tools(feature, attended(id, answering(decision))).get(ReplacementTools.TOOL_NAME);
    }

    private AgentApprovalHandler answering(ProviderApprovalDecision decision)
    {
        return (request, _) -> {
            cards.add(request);
            return CompletableFuture.completedFuture(decision);
        };
    }
}
