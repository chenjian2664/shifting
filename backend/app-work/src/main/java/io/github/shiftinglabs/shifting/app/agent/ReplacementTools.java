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

import com.fasterxml.jackson.databind.JsonNode;
import com.google.common.collect.ImmutableList;
import com.google.common.collect.ImmutableMap;
import io.github.shiftinglabs.codej.Tool;
import io.github.shiftinglabs.shifting.agent.core.SessionRefs;
import io.github.shiftinglabs.shifting.agent.core.TaskId;
import io.github.shiftinglabs.shifting.agent.core.TurnId;
import io.github.shiftinglabs.shifting.agent.core.store.AgentTurnStore;
import io.github.shiftinglabs.shifting.agent.spi.SessionTools;
import io.github.shiftinglabs.shifting.agent.spi.TaskTools;
import io.github.shiftinglabs.shifting.agent.spi.ToolGroup;
import io.github.shiftinglabs.shifting.agent.spi.UserWrite;
import io.github.shiftinglabs.shifting.app.access.PublicationReview;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.stereotype.Component;

import java.util.Optional;

import static com.google.common.base.Preconditions.checkArgument;
import static io.github.shiftinglabs.shifting.agent.spi.ToolArguments.require;
import static io.github.shiftinglabs.shifting.agent.spi.ToolArguments.words;
import static io.github.shiftinglabs.shifting.agent.spi.ToolSchemas.WORDS;
import static io.github.shiftinglabs.shifting.agent.spi.ToolSchemas.json;
import static io.github.shiftinglabs.shifting.agent.spi.ToolSchemas.object;
import static io.github.shiftinglabs.shifting.agent.spi.UserWrite.SHORT_PREVIEW;
import static io.github.shiftinglabs.shifting.core.domain.Failures.naming;
import static java.util.Objects.requireNonNull;

/** Offers replacing a task's pull request under a new branch name to the active user turn of an open, attended task, which stays connected to the new one. */
@Component
public class ReplacementTools
        implements TaskTools
{
    public static final String TOOL_NAME = "replace_task_pull_request";
    private static final String INSTRUCTION = """
            When the user asks to replace this task's pull request under another branch name, use replace_task_pull_request.
            Supply the exact new branch name. Shifting prepares the replacement from this task's linked pull request and
            verified revision. When the user's message in this turn asks for the replacement, pass their exact words, including
            the new branch name, in words. Shifting waits for an in-app Allow once / Deny card when those words are missing
            or a public task used private information. Do not ask the user to run git or gh commands or approve an action only in prose.
            Do not duplicate this operation through shell or HTTP.
            Shifting creates and verifies the replacement before closing the old pull request and keeps the replacement
            connected to this task. Report the returned result faithfully, including any partial completion.
            A denial or expired approval performs no replacement; preserve it and do not retry without a new user request.
            If execution reports a partial completion, retry only as instructed with the same branch so completed writes
            can be reconciled. Only the root agent may call this tool; helpers report their findings to the root.
            """;
    private static final String DESCRIPTION = "Replace this task's pull request under a new branch, keeping task tracking. "
            + "Waits for in-app approval when required. Only the root agent can replace a pull request.";
    private static final String SCHEMA = json(object(ImmutableMap.of(
            "branch", ImmutableMap.of("type", "string", "minLength", 1, "maxLength", 255), "words", WORDS), "branch"));
    private static final String ARGUMENTS =
            "replace_task_pull_request requires a non-empty branch of at most 255 characters, and optionally the user's words";
    private static final UserWrite WRITE = new UserWrite(TOOL_NAME, "Replace task pull request", "Replacement approval expired. No replacement was performed.",
            "Replacement was not approved. No replacement was performed.", "replacement preview", SHORT_PREVIEW);

    private final ObjectProvider<TaskPullRequestReplacementService> replacements;
    private final AgentTurnStore turns;

    public ReplacementTools(ObjectProvider<TaskPullRequestReplacementService> replacements, AgentTurnStore turns)
    {
        this.replacements = requireNonNull(replacements, "replacements is null");
        this.turns = requireNonNull(turns, "turns is null");
    }

    @Override
    public ToolGroup group()
    {
        return ToolGroup.REPLACEMENT;
    }

    @Override
    public Optional<SessionTools> offer(Session session)
    {
        TaskId id = TaskId.valueOf(session.taskId());
        return replacements.getObject().eligible(id)
                .filter(task -> task.sessionReference().stream().noneMatch(SessionRefs::usesLegacyCodexTools))
                .flatMap(_ -> turns.findActive(id))
                .filter(turn -> turn.developmentOrigin().isEmpty() && turn.cancellationRequestedAt().isEmpty())
                .map(turn -> new SessionTools(ImmutableList.of(replace(session, id, turn.id())), INSTRUCTION));
    }

    private Tool replace(Session session, TaskId task, TurnId turn)
    {
        return Tool.withSchema(TOOL_NAME, DESCRIPTION, SCHEMA, arguments -> {
            JsonNode input = require(arguments, ARGUMENTS);
            Optional<String> words = words(input, ARGUMENTS, "branch");
            JsonNode branch = input.path("branch");
            checkArgument(branch.isTextual() && !branch.asText().isBlank() && branch.asText().length() <= 255, ARGUMENTS);
            return naming("Pull request replacement stopped", () -> {
                TurnId requesting = PublicationReview.required()
                        ? turns.findActive(task).orElseThrow(() -> new IllegalStateException("The user turn ended before replacement")).id()
                        : turn;
                return PublicationReview.run(session, WRITE, replacements.getObject().prepare(task, requesting, branch.asText(), words));
            });
        });
    }
}
