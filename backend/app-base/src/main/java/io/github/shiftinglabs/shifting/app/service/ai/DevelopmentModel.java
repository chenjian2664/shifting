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
package io.github.shiftinglabs.shifting.app.service.ai;

import io.github.shiftinglabs.shifting.agent.spi.AgentLaneId;
import io.github.shiftinglabs.shifting.app.agent.runtime.LaneAgents;
import io.github.shiftinglabs.shifting.app.service.settings.AgentModelSetting;
import io.github.shiftinglabs.shifting.app.service.settings.AgentModelType;
import io.github.shiftinglabs.shifting.app.service.settings.ModelSettingsService;
import org.springframework.stereotype.Component;

import java.time.Duration;
import java.util.Optional;

import static io.github.shiftinglabs.shifting.app.agent.runtime.WorkflowAgentTasks.requireReady;
import static io.github.shiftinglabs.shifting.app.service.ai.TextOnlyHelper.BACKGROUND_RUNTIME;
import static io.github.shiftinglabs.shifting.app.service.ai.TextOnlyHelper.readEffort;
import static java.util.Objects.requireNonNull;

/** The model the user picked for development, asked for words: each answer comes from the facts it is given, with no tools and no folder to read. */
@Component
public class DevelopmentModel
{
    private final ModelSettingsService models;
    private final LaneAgents agents;
    private final TextOnlyHelper textOnly;

    public DevelopmentModel(ModelSettingsService models, LaneAgents agents, TextOnlyHelper textOnly)
    {
        this.models = requireNonNull(models, "models is null");
        this.agents = requireNonNull(agents, "agents is null");
        this.textOnly = requireNonNull(textOnly, "textOnly is null");
    }

    /**
     * The model picked for one workspace, or the one for all of them, once it can answer. Ask for it before any work its answer needs, so a
     * model that is not ready costs nothing.
     *
     * @throws io.github.shiftinglabs.shifting.agent.spi.AgentUnavailableException when its account may not be used there, or is not ready
     */
    public AgentModelSetting ready(Optional<String> workspaceId)
    {
        AgentModelSetting model = models.agentModel(AgentModelType.DEVELOPMENT, workspaceId);
        AgentLaneId lane = new AgentLaneId(model.configId());
        agents.checkWorkspaceAccess(lane, workspaceId);
        requireReady(agents, lane, Optional.of(model.model()));
        return model;
    }

    /**
     * Returns the answer of a model that is {@link #ready}.
     *
     * @param failure what the user is told when it cannot answer
     * @param key names this answer; another under the same key is refused while it runs
     */
    public String answer(AgentModelSetting model, String facts, String instructions, String failure, Duration limit, String key)
    {
        return textOnly.answer(model, facts, instructions, failure, limit, key);
    }

    /** Returns the answer of the model picked for all workspaces, once it is {@link #ready}. */
    public String answer(String facts, String instructions, String failure, Duration limit, String key)
    {
        return answer(ready(Optional.empty()), facts, instructions, failure, limit, key);
    }

    /** Reads something in the background, with the model and the account that {@code workspaceId} uses. */
    public String read(Optional<String> workspaceId, String facts, String instructions, String failure)
    {
        AgentModelSetting model = ready(workspaceId);
        return textOnly.answer(new AgentLaneId(model.configId()), Optional.of(model.model()), readEffort(model.effort()), facts, instructions, failure, BACKGROUND_RUNTIME);
    }
}
