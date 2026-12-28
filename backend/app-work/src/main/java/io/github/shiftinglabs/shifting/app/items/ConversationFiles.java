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
package io.github.shiftinglabs.shifting.app.items;

import com.google.common.collect.ImmutableList;
import io.github.shiftinglabs.shifting.agent.core.AgentTask;
import io.github.shiftinglabs.shifting.agent.core.TaskWorktree;
import io.github.shiftinglabs.shifting.app.agent.runtime.AgentProperties;
import io.github.shiftinglabs.shifting.app.service.settings.ClaudeAccounts;
import io.github.shiftinglabs.shifting.app.service.settings.CodexAccounts;
import org.springframework.stereotype.Component;

import java.nio.file.Path;
import java.util.List;
import java.util.stream.Stream;

import static java.util.Objects.requireNonNull;

/** Where the conversation of a task's agent lies on this Mac: Shifting's own log of it, and what the agents' command lines keep. */
@Component
class ConversationFiles
{
    private final AgentProperties properties;
    private final ClaudeAccounts claude;
    private final CodexAccounts codex;

    ConversationFiles(AgentProperties properties, ClaudeAccounts claude, CodexAccounts codex)
    {
        this.properties = requireNonNull(properties, "properties is null");
        this.claude = requireNonNull(claude, "claude is null");
        this.codex = requireNonNull(codex, "codex is null");
    }

    /** Also those that do not exist yet. Codex files its conversations by day, so its whole folders are named. */
    List<Path> of(AgentTask task)
    {
        ImmutableList.Builder<Path> files = ImmutableList.<Path>builder().add(properties.runtimeRoot().resolve(task.id().toString()));
        task.taskWorktree().map(TaskWorktree::canonicalWorktree).ifPresent(checkout -> {
            String project = checkout.toString().replaceAll("[^A-Za-z0-9]", "-");
            profiles(properties.claudeHome(), claude.list().stream().map(account -> account.id())).forEach(home -> files.add(home.resolve("projects").resolve(project)));
        });
        profiles(properties.codexHome(), codex.list().stream().map(account -> account.id())).forEach(home -> files.add(home.resolve("sessions")));
        return files.build();
    }

    private static Stream<Path> profiles(Path home, Stream<String> accounts)
    {
        return Stream.concat(Stream.of(home), accounts.map(id -> home.resolve("accounts").resolve(id)));
    }
}
