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
package io.github.shiftinglabs.shifting.agent.core;

import com.google.common.collect.ImmutableList;
import io.github.shiftinglabs.codej.Tool;
import io.github.shiftinglabs.shifting.agent.spi.AgentApprovalHandler;
import io.github.shiftinglabs.shifting.agent.spi.AgentPermissionPolicy;
import io.github.shiftinglabs.shifting.agent.spi.AgentPermissionScope;
import io.github.shiftinglabs.shifting.agent.spi.LookUpBridge;
import io.github.shiftinglabs.shifting.agent.spi.SessionAccess;
import io.github.shiftinglabs.shifting.agent.spi.SessionTools;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.atomic.AtomicReference;

import static com.google.common.collect.ImmutableMap.toImmutableMap;
import static io.github.shiftinglabs.shifting.agent.spi.LookUpBridge.Action.COMMIT;
import static io.github.shiftinglabs.shifting.agent.spi.LookUpBridge.Action.OPEN;
import static io.github.shiftinglabs.shifting.agent.spi.LookUpBridge.Action.READ;
import static io.github.shiftinglabs.shifting.agent.spi.LookUpBridge.Action.SEARCH;
import static io.github.shiftinglabs.shifting.agent.spi.LookUpBridge.Part.COMMENTS;
import static io.github.shiftinglabs.shifting.agent.spi.LookUpBridge.Part.FILE;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class TestTaskToolCatalogPullRequests
{
    private static final AgentPermissionScope ATTENDED = new AgentPermissionScope(AgentPermissionPolicy.AUTO, SessionAccess.FULL, false, true);
    private static final String SHA = "a".repeat(40);

    private final List<LookUpBridge.Query> queries = new CopyOnWriteArrayList<>();
    private final AtomicReference<Optional<LookUpBridge>> lookup = new AtomicReference<>(Optional.of(new LookUpBridge(query -> {
        queries.add(query);
        return "Read current PR";
    })));
    private final TaskToolCatalog catalog = AgentTaskFixtures.toolCatalog()
            .lookUps(taskId -> lookup.get())
            .build();

    @Test
    void everyDevelopmentPolicyLooksUpAndSoDoItsHelpers()
    {
        for (AgentPermissionPolicy policy : AgentPermissionPolicy.values()) {
            SessionTools offered = catalog.forSession("task", new AgentPermissionScope(policy, SessionAccess.FULL, false, true), failing());
            assertThat(offered.tools()).filteredOn(tool -> tool.name().equals(LookUpBridge.TOOL_NAME)).singleElement().matches(Tool::subagents);
            assertThat(offered.instructions()).contains(LookUpBridge.INSTRUCTION);
        }
    }

    @Test
    void reviewsAndRestrictedSessionsCannotLookUp()
    {
        TaskToolCatalog unavailable = AgentTaskFixtures.toolCatalog()
                .lookUps(taskId -> {
                    throw new AssertionError("This session cannot look up PRs");
                }).build();
        for (SessionAccess access : SessionAccess.values()) {
            if (access.restricted()) {
                assertThat(unavailable.forSession("task", new AgentPermissionScope(AgentPermissionPolicy.AUTO, access, false), failing()))
                        .isEqualTo(new SessionTools(ImmutableList.of(), ""));
            }
        }
        assertThat(unavailable.forSession("task", new AgentPermissionScope(AgentPermissionPolicy.AUTO, SessionAccess.FULL, true), failing()))
                .isEqualTo(new SessionTools(ImmutableList.of(), ""));
    }

    @Test
    void parsesEachKindOfLookUp()
            throws Exception
    {
        Tool tool = tools(failing()).get(LookUpBridge.TOOL_NAME);
        assertThat(tool.call("{\"action\":\"OPEN\"}")).isEqualTo("Read current PR");
        tool.call("{\"action\":\"OPEN\",\"item\":\"https://demo.atlassian.net/browse/DEMO-7\",\"part\":\"comments\",\"offset\":9000}");
        tool.call("{\"action\":\"OPEN\",\"item\":\"DEMO-7\",\"part\":\"file\",\"file\":\"10042\"}");
        tool.call("{\"action\":\"READ\",\"item\":\"owner/repo#7\",\"offset\":12000}");
        tool.call("{\"action\":\"SEARCH\",\"repository\":\"group/project/repo\",\"text\":\"Fix ordering\",\"merged\":true,\"page\":2}");
        tool.call("{\"action\":\"COMMIT\",\"sha\":\"" + SHA + "\"}");
        assertThat(queries).containsExactly(
                query(OPEN, Optional.empty(), Optional.empty(), Optional.empty(), 0),
                query(OPEN, Optional.of("https://demo.atlassian.net/browse/DEMO-7"), Optional.of(COMMENTS), Optional.empty(), 9000),
                query(OPEN, Optional.of("DEMO-7"), Optional.of(FILE), Optional.of("10042"), 0),
                query(READ, Optional.of("owner/repo#7"), Optional.empty(), Optional.empty(), 12000),
                new LookUpBridge.Query(SEARCH, Optional.empty(), Optional.empty(), Optional.empty(), Optional.of("group/project/repo"), Optional.of("Fix ordering"),
                        Optional.empty(), true, 2, 0),
                new LookUpBridge.Query(COMMIT, Optional.empty(), Optional.empty(), Optional.empty(), Optional.empty(), Optional.empty(), Optional.of(SHA), false, 1, 0));
    }

    private static LookUpBridge.Query query(LookUpBridge.Action action, Optional<String> item, Optional<LookUpBridge.Part> part, Optional<String> file, int offset)
    {
        return new LookUpBridge.Query(action, item, part, file, Optional.empty(), Optional.empty(), Optional.empty(), false, 1, offset);
    }

    @ParameterizedTest
    @ValueSource(strings = {"{}", "[]", "{\"action\":\"OTHER\"}", "{\"action\":\"OPEN\",\"item\":\" \"}", "{\"action\":\"OPEN\",\"part\":\"all\"}",
            "{\"action\":\"OPEN\",\"file\":\"10042\"}", "{\"action\":\"OPEN\",\"repository\":\"owner/repo\"}", "{\"action\":\"READ\"}",
            "{\"action\":\"READ\",\"item\":\"#7\",\"merged\":false}", "{\"action\":\"READ\",\"item\":\"#7\",\"offset\":-1}",
            "{\"action\":\"READ\",\"item\":7}", "{\"action\":\"READ\",\"item\":\"#7\",\"offset\":2147483648}",
            "{\"action\":\"COMMIT\",\"sha\":\"abc\"}", "{\"action\":\"SEARCH\",\"merged\":\"true\"}",
            "{\"action\":\"SEARCH\",\"text\":false}", "{\"action\":\"SEARCH\",\"page\":0}",
            "{\"action\":\"SEARCH\",\"repository\":\"https://example.com/owner/repo\"}",
            "{\"action\":\"SEARCH\",\"repository\":\"../repo\"}", "{\"action\":\"SEARCH\",\"repository\":\"owner/../repo\"}",
            "{\"action\":\"SEARCH\",\"accountId\":\"another\"}"})
    void invalidLookupsReadNothing(String arguments)
    {
        assertThatThrownBy(() -> tools(failing()).get(LookUpBridge.TOOL_NAME).call(arguments)).isInstanceOf(IllegalArgumentException.class);
        assertThat(queries).isEmpty();
    }

    @Test
    void eachCallResolvesItsCurrentBridgeAndOversizedResultsAreNotCut()
            throws Exception
    {
        Map<String, Tool> tools = tools(failing());
        lookup.set(Optional.of(new LookUpBridge(query -> "x".repeat(LookUpBridge.MAXIMUM_OUTPUT_LENGTH + 1))));
        assertThatThrownBy(() -> tools.get(LookUpBridge.TOOL_NAME).call("{\"action\":\"SEARCH\"}"))
                .hasMessageContaining("the answer is too long; ask for less");
        lookup.set(Optional.empty());
        assertThatThrownBy(() -> tools.get(LookUpBridge.TOOL_NAME).call("{\"action\":\"SEARCH\"}"))
                .hasMessageContaining("it is no longer available to this task");
    }

    private Map<String, Tool> tools(AgentApprovalHandler approvals)
    {
        return catalog.forSession("task", ATTENDED, approvals).tools().stream().collect(toImmutableMap(Tool::name, tool -> tool));
    }

    private static AgentApprovalHandler failing()
    {
        return (request, timeout) -> {
            throw new AssertionError("No approval should be requested");
        };
    }
}
