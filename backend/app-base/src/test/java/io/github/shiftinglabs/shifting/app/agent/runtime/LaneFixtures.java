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
package io.github.shiftinglabs.shifting.app.agent.runtime;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.google.common.collect.ImmutableList;
import io.github.shiftinglabs.codej.Agent;
import io.github.shiftinglabs.shifting.agent.core.AgentResourceService;
import io.github.shiftinglabs.shifting.agent.spi.AgentLaneId;
import io.github.shiftinglabs.shifting.app.access.RepositoryAccess;
import io.github.shiftinglabs.shifting.app.service.settings.AntigravityAccounts;
import io.github.shiftinglabs.shifting.app.service.settings.ClaudeAccounts;
import io.github.shiftinglabs.shifting.app.service.settings.CodexAccounts;
import io.github.shiftinglabs.shifting.core.store.ModelApiKeyStore;

import static io.github.shiftinglabs.shifting.app.access.WorkspaceAccessControl.Action.READ;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

/** Lanes over a test's own agents, as the app's are over its CLIs. */
public final class LaneFixtures
{
    private LaneFixtures() {}

    /** The lanes, with no saved accounts or keys. */
    public static LaneAgents lanes(AgentProperties properties, AgentResourceService resources, CliLane... lanes)
    {
        RepositoryAccess access = mock();
        when(access.allows(any(), anyString(), eq(READ))).thenReturn(true);
        return new LaneAgents(ImmutableList.copyOf(lanes), mock(ClaudeAccounts.class), mock(CodexAccounts.class), mock(AntigravityAccounts.class),
                mock(ModelApiKeyStore.class), properties, resources, closedFiles(), access, new ObjectMapper(), false, false, false, "");
    }

    public static ClosedFiles closedFiles()
    {
        return new ClosedFiles("/data/credentials.key", "jdbc:sqlite:/data/shifting.db?foreign_keys=ON");
    }

    /** A lane whose every setup runs on {@code agent}. */
    public static CliLane lane(AgentLaneId lane, Agent agent)
    {
        return new CliLane(lane, lane.value(), _ -> agent);
    }
}
