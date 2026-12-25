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

import com.google.common.collect.ImmutableList;
import io.github.shiftinglabs.shifting.agent.core.AgentTaskDefaults;
import io.github.shiftinglabs.shifting.agent.core.AgentTurnService;
import io.github.shiftinglabs.shifting.agent.core.SentWords;
import io.github.shiftinglabs.shifting.agent.core.StartAgentTurnCommand;
import io.github.shiftinglabs.shifting.agent.core.TaskId;
import io.github.shiftinglabs.shifting.agent.core.store.AgentTurnStore;
import io.github.shiftinglabs.shifting.agent.spi.AgentLaneId;
import io.github.shiftinglabs.shifting.agent.spi.AgentPermissionPolicy;
import io.github.shiftinglabs.shifting.app.agenda.AgendaRefs;
import io.github.shiftinglabs.shifting.app.agent.InteractiveAgentTaskCreator;
import io.github.shiftinglabs.shifting.app.agent.InteractiveTaskNaming;
import io.github.shiftinglabs.shifting.app.items.HeldSources;
import io.github.shiftinglabs.shifting.app.service.settings.AgentModelSetting;
import io.github.shiftinglabs.shifting.app.service.settings.AgentModelType;
import io.github.shiftinglabs.shifting.app.service.settings.AppSettingsService;
import io.github.shiftinglabs.shifting.app.service.settings.ModelSettingsService;
import io.github.shiftinglabs.shifting.app.workspace.TaskPullRequestOwnership;
import io.github.shiftinglabs.shifting.core.domain.PullRequest;
import io.github.shiftinglabs.shifting.core.domain.PullRequestStep;
import io.github.shiftinglabs.shifting.core.domain.PullRequestStep.Moment;
import io.github.shiftinglabs.shifting.core.domain.StepAction;
import io.github.shiftinglabs.shifting.core.domain.StepAction.NextTask;
import org.springframework.stereotype.Component;

import java.util.Optional;

import static com.google.common.base.Preconditions.checkArgument;
import static io.github.shiftinglabs.shifting.app.agent.TaskTurnWords.STEP_PREFIX;
import static java.util.Objects.requireNonNull;

/** Starts the task that goes on from a pull request, as the button "Start the next task" does. Its id comes from the step, so it starts once. */
@Component
class NextTaskStep
        implements StepWork
{
    private final InteractiveAgentTaskCreator creator;
    private final AgentTurnService turnService;
    private final AgentTurnStore turns;
    private final ModelSettingsService models;
    private final AppSettingsService settings;
    private final InteractiveTaskNaming naming;
    private final TaskPullRequestOwnership ownership;
    private final HeldSources held;

    NextTaskStep(InteractiveAgentTaskCreator creator, AgentTurnService turnService, AgentTurnStore turns, ModelSettingsService models, AppSettingsService settings,
            InteractiveTaskNaming naming, TaskPullRequestOwnership ownership, HeldSources held)
    {
        this.creator = requireNonNull(creator, "creator is null");
        this.turnService = requireNonNull(turnService, "turnService is null");
        this.turns = requireNonNull(turns, "turns is null");
        this.models = requireNonNull(models, "models is null");
        this.settings = requireNonNull(settings, "settings is null");
        this.naming = requireNonNull(naming, "naming is null");
        this.ownership = requireNonNull(ownership, "ownership is null");
        this.held = requireNonNull(held, "held is null");
    }

    @Override
    public Class<NextTask> kind()
    {
        return NextTask.class;
    }

    /** The agent and model of today are saved with it, so that the user knows who will do it and a second try is the same task. */
    @Override
    public StepAction check(String workspaceId, StepAction action)
    {
        NextTask task = (NextTask) action;
        if (task.agent().isEmpty() || task.model().isEmpty()) {
            AgentModelSetting model = models.agentModel(AgentModelType.DEVELOPMENT, Optional.of(workspaceId));
            return new NextTask(task.title(), task.text(), Optional.of(model.configId()), Optional.of(model.model()), model.effort());
        }
        models.validateSelection(task.agent().orElseThrow(), task.model().orElseThrow(), task.effort(), Optional.empty());
        return task;
    }

    @Override
    public boolean repeatable()
    {
        return true;
    }

    @Override
    public Outcome run(PullRequestStep step, Optional<PullRequest> pullRequest)
    {
        NextTask next = (NextTask) step.action();
        checkArgument(pullRequest.isPresent(), "The next task needs the pull request it goes on from");
        PullRequest pull = pullRequest.orElseThrow();
        String workspaceId = step.workspaceId();
        String key = STEP_PREFIX + step.id();
        TaskId id = ownership.startedId(key, _ -> true);
        if (turns.findByIdempotencyKey(id, key).isEmpty()) {
            AgentLaneId agent = new AgentLaneId(next.agent().orElseThrow());
            AgentTaskDefaults defaults = new AgentTaskDefaults(next.model(), next.effort(), AgentPermissionPolicy.AUTO)
                    .withDevelopmentAutomation(settings.developmentAutomation());
            SentWords message = message(step, next, pull);
            creator.createRelated(id, workspaceId, message.text(), agent, defaults, key, Optional.empty());
            ownership.cameFrom(id, workspaceId, pull.repo(), pull.number());
            // What an agent wrote may retell what its task had read, and most of it stays when the user changes a word.
            step.taskId().ifPresent(planner -> held.tell(id, workspaceId, held.sources(AgendaRefs.task(planner))));
            turnService.start(StartAgentTurnCommand.trustedInitialInteractiveTurn(id, message, ImmutableList.of(), key)
                    .withDevelopmentAutomation(defaults.developmentAutomation()));
            naming.schedule(id, agent, defaults, message.text(), message.words());
        }
        return Outcome.done(Optional.of(AgendaRefs.task(id.toString())));
    }

    /** Only what the user planned by hand is theirs. What an agent planned says so, also after they changed its words, and how the pull request stands. */
    private static SentWords message(PullRequestStep step, NextTask next, PullRequest pull)
    {
        if (step.taskId().isEmpty()) {
            return SentWords.typed(next.text());
        }
        String stands = PullRequestSteps.merged(pull) ? " merged" : TaskPullRequestOwnership.isOpen(pull) ? " is open" : " closed without a merge";
        return SentWords.untyped("Shifting: " + pull.repo() + "#" + pull.number() + stands + ". An agent planned this" + (step.moment() == Moment.MERGED ? " for then" : "")
                + (step.said().isPresent() ? ", as the user asked it to" : ", and the user agreed") + ":\n\n" + next.text());
    }
}
