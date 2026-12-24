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
package io.github.shiftinglabs.shifting.app.companion;

import com.google.common.collect.ImmutableList;
import io.github.shiftinglabs.shifting.agent.core.SentWords;
import io.github.shiftinglabs.shifting.agent.core.TaskId;
import io.github.shiftinglabs.shifting.agent.core.store.AgentTaskStore;
import io.github.shiftinglabs.shifting.app.agenda.ItemTaskStarter;
import io.github.shiftinglabs.shifting.app.companion.CompanionRequestContract.StartTask;
import io.github.shiftinglabs.shifting.app.companion.CompanionRequestContract.StartWorkItem;
import org.springframework.stereotype.Component;

import java.util.Optional;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import static io.github.shiftinglabs.shifting.agent.core.SentWords.typed;
import static io.github.shiftinglabs.shifting.app.companion.CompanionOutcome.done;
import static io.github.shiftinglabs.shifting.app.companion.CompanionRefused.checked;
import static io.github.shiftinglabs.shifting.core.domain.StableIds.stableId;
import static java.util.Objects.requireNonNull;

/** Starts the task a phone asks for, from its user's words or from a work item. */
@Component
class CompanionStartCommands
{
    /** What the phone fills a new task's box with for an issue the Mac does not track: its title, then its address on a line of its own. */
    private static final Pattern ISSUE_PREFILL = Pattern.compile("(?s).+?\\n\\n(?:https?://\\S+/issues/\\d+|[\\w.-]+(?:/[\\w.-]+)+#\\d+)(?=\\s|$)");

    private final ItemTaskStarter starts;
    private final CompanionWorkItemReader workItems;
    private final AgentTaskStore tasks;

    CompanionStartCommands(ItemTaskStarter starts, CompanionWorkItemReader workItems, AgentTaskStore tasks)
    {
        this.starts = requireNonNull(starts, "starts is null");
        this.workItems = requireNonNull(workItems, "workItems is null");
        this.tasks = requireNonNull(tasks, "tasks is null");
    }

    CompanionOutcome task(CompanionCall call, StartTask input)
    {
        Matcher issue = ISSUE_PREFILL.matcher(input.prompt());
        SentWords words = issue.lookingAt() ? SentWords.past(input.prompt(), ImmutableList.of(issue.group())) : typed(input.prompt());
        ItemTaskStarter.Start start = checked(() -> starts.freeText(input.workspaceId(), words), "This workspace is no longer available");
        TaskId id = new TaskId(stableId(call.key()));
        AtomicBoolean effectStarted = new AtomicBoolean(tasks.find(id).isPresent());
        try {
            call.authorizePairing();
            ItemTaskStarter.Started started = starts.start(start, Optional.empty(), id, call.key(),
                    persist -> call.admit(call::authorizePairing, persist), call::authorizePairing, () -> effectStarted.set(true))
                    .orElseThrow(() -> new CompanionRefused("The development model on the Mac isn't ready"));
            return done("Task accepted by the Mac", "task", started.task().id().toString(), Optional.of(input.workspaceId()));
        }
        catch (RuntimeException failure) {
            if (!effectStarted.get()) {
                throw CompanionRefused.of(failure, "The task could not start; check pairing and model readiness on the Mac");
            }
            throw new IllegalStateException("Task start needs checking on the Mac; it will not be repeated", failure);
        }
    }

    CompanionOutcome workItem(CompanionCall call, StartWorkItem input)
    {
        ItemTaskStarter.Start start = checked(() -> workItems.start(input.workspaceId(), input.workItemId(), input.expectedRevision(), input.source()),
                "The work item or its source changed; refresh before starting");
        TaskId id = new TaskId(stableId(call.key()));
        AtomicBoolean effectStarted = new AtomicBoolean();
        try {
            call.authorize();
            Optional<SentWords> prompt = input.prompt().map(text -> workItems.asked(input.workItemId(), text));
            ItemTaskStarter.Started started = starts.startWorkItem(start, prompt, input.workItemId(), input.expectedRevision(), id, call.key(),
                    persist -> call.admit(call::authorize, persist), () -> {
                        call.authorize();
                        effectStarted.set(true);
                    }).orElseThrow(() -> new CompanionRefused("The development model on the Mac isn't ready"));
            return done("Work item task accepted by the Mac", "task", started.task().id().toString(), Optional.of(input.workspaceId()));
        }
        catch (RuntimeException failure) {
            if (!effectStarted.get()) {
                throw CompanionRefused.of(failure, "The work item could not start; refresh its source and model readiness on the Mac");
            }
            // Jira may already have transitioned, or task/source admission may have committed. Never classify that as a safe refusal.
            throw new IllegalStateException("Work item start needs checking on the Mac; it will not be repeated", failure);
        }
    }
}
