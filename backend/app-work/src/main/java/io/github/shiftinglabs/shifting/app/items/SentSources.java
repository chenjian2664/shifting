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

import com.google.common.collect.ImmutableSet;
import com.google.common.collect.Streams;
import io.github.shiftinglabs.shifting.agent.core.AgentTask;
import io.github.shiftinglabs.shifting.agent.core.SentWords;
import io.github.shiftinglabs.shifting.app.agenda.AgendaRefs;
import io.github.shiftinglabs.shifting.app.composer.ComposerItems;
import io.github.shiftinglabs.shifting.app.items.HeldSources.Source;
import io.github.shiftinglabs.shifting.core.store.AssistantStore;
import org.springframework.stereotype.Component;

import java.util.Set;
import java.util.regex.Pattern;
import java.util.stream.Stream;

import static com.google.common.collect.ImmutableSet.toImmutableSet;
import static io.github.shiftinglabs.shifting.app.service.settings.SourceLimit.Kind.WEB;
import static java.util.Objects.requireNonNull;

/**
 * Keeps an attached page or a picked item out of a repository that the user closed to its source. Text that they type or paste is theirs to
 * send anywhere.
 */
@Component
public class SentSources
{
    private static final Pattern SLACK = Pattern.compile("(?s)<slack-messages>.*?</slack-messages>\\n?");

    private final HeldSources held;
    private final AssistantStore assistant;

    public SentSources(HeldSources held, AssistantStore assistant)
    {
        this.held = requireNonNull(held, "held is null");
        this.assistant = requireNonNull(assistant, "assistant is null");
    }

    /**
     * Stops here when the message brings along something that may not go to the repository.
     *
     * @throws IllegalArgumentException with the reason
     */
    public void check(String workspaceId, SentWords message)
    {
        held.refusal(workspaceId, () -> sources(message)).ifPresent(SentSources::refuse);
    }

    /**
     * The same for a message to a task, which from now on has something of all that the message brings along.
     *
     * @throws IllegalArgumentException with the reason
     */
    public void accept(AgentTask task, SentWords message)
    {
        task.workspaceId().ifPresent(workspaceId -> {
            check(workspaceId, message);
            held.tell(task, sources(message));
        });
    }

    private Set<Source> sources(SentWords message)
    {
        // One without a typed part may hold a page in the same text, too.
        String beside = message.typed().isPresent() ? message.beside() : message.text();
        return Streams.concat(
                Stream.concat(AttachedPage.addresses(beside).stream(), AttachedPage.about(beside).stream()).map(address -> new Source(WEB, address)),
                Stream.concat(AttachedPage.answered(beside).stream(), message.notesFrom().stream()).distinct().flatMap(conversation -> told(conversation).stream()),
                ComposerItems.picked(message.words()).stream().flatMap(ref -> held.sources(ref).stream())).collect(toImmutableSet());
    }

    /** What the Assistant may retell in a conversation. */
    public Set<Source> told(String conversationId)
    {
        return held.sources(assistant.find(conversationId).map(conversation -> conversation.served().keySet()).orElse(ImmutableSet.of()), assistant.items(conversationId));
    }

    /**
     * Stops here when a work item stands for something that may not go to its repository.
     *
     * @throws IllegalArgumentException with the reason
     */
    public void checkWork(String workspaceId, String itemId)
    {
        held.refusal(workspaceId, AgendaRefs.work(itemId)).ifPresent(SentSources::refuse);
    }

    /** What the user wrote. A message from before messages said what was typed holds a page or Slack messages in the same text. */
    public static String words(SentWords message)
    {
        return message.typed().isPresent() ? message.words() : AttachedPage.without(SLACK.matcher(message.words()).replaceAll(""));
    }

    private static void refuse(String reason)
    {
        throw new IllegalArgumentException(reason);
    }
}
