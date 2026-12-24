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

import io.github.shiftinglabs.shifting.agent.core.AgentConflictException;
import io.github.shiftinglabs.shifting.agent.spi.AgentProviderUnavailableException;
import io.github.shiftinglabs.shifting.app.workspace.WorkspaceException;
import org.springframework.web.server.ResponseStatusException;

import java.util.Optional;
import java.util.function.Supplier;

/** A phone request that changed nothing, in the words its phone shows. */
class CompanionRefused
        extends RuntimeException
{
    // A refusal gets two lines on the phone; longer words, or words on several lines, were not written to be read there.
    private static final int SENTENCE = 100;

    CompanionRefused(String message)
    {
        super(message);
    }

    CompanionRefused(String message, Throwable cause)
    {
        super(message, cause);
    }

    /**
     * What {@code failure} refuses. A service whose own rules said no says why in its own words, as the Mac's window shows them; any
     * other failure, and words that do not fit the phone, read as {@code otherwise}.
     */
    static CompanionRefused of(RuntimeException failure, String otherwise)
    {
        if (failure instanceof CompanionRefused refused) {
            return refused;
        }
        Optional<String> said = switch (failure) {
            case ResponseStatusException status -> Optional.ofNullable(status.getReason());
            // Its own words are the provider's diagnostic, written for the Mac's settings.
            case AgentProviderUnavailableException _ -> Optional.of("The model on the Mac isn't ready; check Settings → Models there");
            case IllegalArgumentException _, AgentConflictException _, WorkspaceException _ -> Optional.ofNullable(failure.getMessage());
            default -> Optional.empty();
        };
        return new CompanionRefused(said.filter(text -> !text.isBlank() && text.length() <= SENTENCE && text.lines().count() == 1).orElse(otherwise), failure);
    }

    static void require(boolean condition, String message)
    {
        if (!condition) {
            throw new CompanionRefused(message);
        }
    }

    /** Reads what a request names; whatever goes wrong refuses it with {@code reason}. */
    static <T> T checked(Supplier<T> operation, String reason)
    {
        try {
            return operation.get();
        }
        catch (RuntimeException unavailable) {
            throw new CompanionRefused(reason, unavailable);
        }
    }

    /** Runs a change; a refusal says why in the service's own words, as the Mac's window does. */
    static <T> T answered(Supplier<T> operation, String otherwise)
    {
        try {
            return operation.get();
        }
        catch (RuntimeException failure) {
            throw of(failure, otherwise);
        }
    }
}
