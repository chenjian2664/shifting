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

import io.github.shiftinglabs.shifting.agent.core.SentWords;
import io.github.shiftinglabs.shifting.app.agenda.AgendaRefs;
import io.github.shiftinglabs.shifting.app.composer.ComposerItems;
import io.github.shiftinglabs.shifting.app.service.settings.SourceAccess;
import org.springframework.stereotype.Component;

import java.util.stream.Stream;

import static java.util.Objects.requireNonNull;

/**
 * Keeps an attached page or a picked item out of a repository that the user closed to its source. Text that they type or paste is theirs to
 * send anywhere.
 */
@Component
public class SentSources
{
    private final SourceAccess access;
    private final HeldSources held;

    public SentSources(SourceAccess access, HeldSources held)
    {
        this.access = requireNonNull(access, "access is null");
        this.held = requireNonNull(held, "held is null");
    }

    /**
     * Stops here when the message brings along something that may not go to the repository.
     *
     * @throws IllegalArgumentException with the reason
     */
    public void check(String workspaceId, SentWords message)
    {
        // An app from before messages said what was typed sends a page in the same text.
        String beside = message.typed().isPresent() ? message.beside() : message.text();
        Stream.concat(AttachedPage.addresses(beside).stream().flatMap(address -> access.pageRefusal(workspaceId, address).stream()),
                        ComposerItems.picked(message.words()).stream().flatMap(ref -> held.refusal(workspaceId, ref).stream()))
                .findFirst().ifPresent(SentSources::refuse);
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

    private static void refuse(String reason)
    {
        throw new IllegalArgumentException(reason);
    }
}
