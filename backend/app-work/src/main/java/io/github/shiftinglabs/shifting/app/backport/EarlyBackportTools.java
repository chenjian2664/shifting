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
package io.github.shiftinglabs.shifting.app.backport;

import com.fasterxml.jackson.annotation.JsonProperty;
import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.google.common.collect.ImmutableList;
import com.google.common.collect.ImmutableMap;
import io.github.shiftinglabs.codej.Tool;
import io.github.shiftinglabs.shifting.agent.core.AgentTask;
import io.github.shiftinglabs.shifting.agent.core.AgentTurn;
import io.github.shiftinglabs.shifting.agent.core.TaskId;
import io.github.shiftinglabs.shifting.agent.core.store.AgentTaskStore;
import io.github.shiftinglabs.shifting.agent.core.store.AgentTurnStore;
import io.github.shiftinglabs.shifting.agent.spi.SessionTools;
import io.github.shiftinglabs.shifting.agent.spi.TaskTools;
import io.github.shiftinglabs.shifting.agent.spi.ToolGroup;
import io.github.shiftinglabs.shifting.core.backport.EarlyBackport.Ask;
import io.github.shiftinglabs.shifting.core.backport.EarlyBackport.Cause;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.stereotype.Component;

import java.util.List;
import java.util.Optional;
import java.util.stream.Stream;

import static com.google.common.collect.ImmutableList.toImmutableList;
import static io.github.shiftinglabs.shifting.agent.spi.ToolArguments.read;
import static io.github.shiftinglabs.shifting.agent.spi.ToolArguments.require;
import static io.github.shiftinglabs.shifting.agent.spi.ToolSchemas.json;
import static io.github.shiftinglabs.shifting.agent.spi.ToolSchemas.object;
import static java.util.Objects.requireNonNull;

/**
 * Lets the task that copies an open pull request into a fork report what that breaks there, and lets the pull request's own task put the form for it
 * in front of the user.
 */
@Component
public class EarlyBackportTools
        implements TaskTools
{
    public static final String CHECK_TOOL_NAME = "report_backport_check";
    public static final String OFFER_TOOL_NAME = "offer_early_backport";
    private static final String CHECK_INSTRUCTION = """
            This task copies a pull request of another repository before it merges. Use report_backport_check for what that pull request breaks here:
            the whole list at once, one cause for each public name it changed or removed, with every file here that uses it. name is that name as the
            pull request's own code has it, such as ManifestReader(Path) or Manifest.entries(), and nothing else; no name of this repository goes
            there. what says shortly how it changed. files are this repository's. ask is what would help here: KEEP_BESIDE keeps the old one
            beside the new one, KEEP_BEHAVIOR keeps the old behavior by default, MAKE_PUBLIC makes it public again, OPEN_TO_SUBCLASSES lets a
            subclass change it. ownFixes counts the other fixes, which touch only what the public code does not have. Each call replaces the list.
            It only tells the user. They decide what is asked in the pull request, and nothing of this repository goes there.
            """;
    private static final String OFFER_INSTRUCTION = """
            When the user wants this task's open pull request backported before it merges, such as in parallel, right now, with the commits as they
            are, or to see the other repository's CI early, call offer_early_backport. It shows them a form with the repository and the moment, filled in
            from what they said; nothing starts until they press Start. Do not save a backport chain or start related work for that, since a chain waits
            for the merge. Then say in one line that the form is there. What that copy finds stays in its own repository and never comes here.
            """;
    private static final ImmutableMap<String, Object> TEXT = ImmutableMap.of("type", "string", "minLength", 1, "maxLength", 300);
    private static final String CHECK_SCHEMA = json(object(ImmutableMap.of(
            "causes", ImmutableMap.of("type", "array", "maxItems", 200, "items", object(ImmutableMap.of(
                    "name", ImmutableMap.of("type", "string", "minLength", 1, "maxLength", 200),
                    "what", TEXT,
                    "files", ImmutableMap.of("type", "array", "minItems", 1, "maxItems", 1_000, "items", TEXT),
                    "ask", ImmutableMap.of("type", "string", "enum", Stream.of(Ask.values()).map(Enum::name).collect(toImmutableList()))), "name", "what", "files", "ask")),
            "ownFixes", ImmutableMap.of("type", "integer", "minimum", 0, "maximum", 100_000)), "causes", "ownFixes"));
    private static final String OFFER_SCHEMA = json(object(ImmutableMap.of("repository", TEXT)));

    private final ObjectProvider<EarlyBackportService> services;
    private final ObjectProvider<EarlyBackportOffers> offers;
    private final AgentTaskStore tasks;
    private final AgentTurnStore turns;
    private final ObjectMapper mapper;

    public EarlyBackportTools(ObjectProvider<EarlyBackportService> services, ObjectProvider<EarlyBackportOffers> offers, AgentTaskStore tasks, AgentTurnStore turns,
            ObjectMapper mapper)
    {
        this.services = requireNonNull(services, "services is null");
        this.offers = requireNonNull(offers, "offers is null");
        this.tasks = requireNonNull(tasks, "tasks is null");
        this.turns = requireNonNull(turns, "turns is null");
        this.mapper = requireNonNull(mapper, "mapper is null");
    }

    @Override
    public ToolGroup group()
    {
        return ToolGroup.EARLY_BACKPORT;
    }

    @Override
    public Optional<SessionTools> offer(Session session)
    {
        String taskId = session.taskId();
        if (services.getObject().ofTarget(taskId).isPresent()) {
            return Optional.of(new SessionTools(ImmutableList.of(Tool.withSchema(CHECK_TOOL_NAME,
                    "Report everything the copied pull request breaks in this repository, grouped by the public name that causes it", CHECK_SCHEMA,
                    arguments -> check(taskId, arguments))), CHECK_INSTRUCTION));
        }
        Optional<AgentTask> task = tasks.find(TaskId.valueOf(taskId)).filter(AgentTask::interactive);
        if (session.scope().unattended() || task.flatMap(AgentTask::workspaceId).filter(workspaceId -> !services.getObject().destinations(workspaceId).isEmpty()).isEmpty()) {
            return Optional.empty();
        }
        return Optional.of(new SessionTools(ImmutableList.of(Tool.withSchema(OFFER_TOOL_NAME,
                "Show the user the form that backports this task's open pull request before it merges; it starts nothing", OFFER_SCHEMA,
                arguments -> read(OFFER_TOOL_NAME, () -> offers.getObject().offer(task.orElseThrow(), active(taskId), parsed(arguments, Offer.class).repository())))),
                OFFER_INSTRUCTION));
    }

    private String check(String taskId, String arguments)
    {
        return read(CHECK_TOOL_NAME, () -> {
            Found found = parsed(arguments, Found.class);
            return services.getObject().report(taskId, active(taskId).id(), EarlyBackportService.numbered(found.causes().stream()
                    .map(each -> new Cause("c", each.name().strip(), each.what().strip(), each.files(), each.ask())).collect(toImmutableList())), found.own());
        });
    }

    private AgentTurn active(String taskId)
    {
        return turns.findActive(TaskId.valueOf(taskId)).orElseThrow(() -> new IllegalStateException("This turn has ended"));
    }

    private <T> T parsed(String arguments, Class<T> type)
    {
        require(arguments);
        try {
            return mapper.readValue(arguments, type);
        }
        catch (JsonProcessingException refused) {
            throw new IllegalArgumentException("arguments do not match the tool schema", refused);
        }
    }

    private record Found(List<FoundCause> causes, @JsonProperty("ownFixes") int own)
    {
        private Found
        {
            causes = ImmutableList.copyOf(causes);
        }
    }

    private record FoundCause(String name, String what, List<String> files, Ask ask) {}

    private record Offer(Optional<String> repository) {}
}
