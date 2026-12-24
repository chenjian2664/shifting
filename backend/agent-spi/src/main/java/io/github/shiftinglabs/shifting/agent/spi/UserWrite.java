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
package io.github.shiftinglabs.shifting.agent.spi;

import com.google.common.collect.ImmutableList;

import java.time.Instant;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;

import static com.google.common.base.Preconditions.checkArgument;
import static io.github.shiftinglabs.shifting.agent.spi.ProviderApprovalRequest.Decision.ALLOW_ONCE;
import static io.github.shiftinglabs.shifting.agent.spi.ProviderApprovalRequest.Decision.DENY;
import static io.github.shiftinglabs.shifting.core.domain.Checks.checkText;

/**
 * A tool that writes as the user: the card that asks for each write, and what the agent hears when nothing was written.
 *
 * @param card the card's title
 * @param expired the answer when the user did not decide in time
 * @param denied the answer when the user said no
 * @param preview what the card shows, named when it is too long to approve
 */
public record UserWrite(String tool, String card, String expired, String denied, String preview, int maximumPreviewCharacters)
{
    public static final int SHORT_PREVIEW = 16 * 1024;
    /** For a card that shows a text the agent wrote, such as a comment or an email. */
    public static final int LONG_PREVIEW = 64 * 1024;

    /**
     * @param unchanged the sentence that says what did not happen
     */
    public UserWrite(String tool, String card, String unchanged, String preview, int maximumPreviewCharacters)
    {
        this(tool, card, "Approval expired. " + unchanged, "Not approved. " + unchanged, preview, maximumPreviewCharacters);
    }

    public UserWrite
    {
        checkText(tool, "tool");
        checkText(card, "card");
        checkText(expired, "expired");
        checkText(denied, "denied");
        checkText(preview, "preview");
        checkArgument(maximumPreviewCharacters > 0, "maximumPreviewCharacters must be positive");
    }

    /** Runs a prepared write at once when the user's own words asked for it, and otherwise only once they allow it on a card. */
    public String run(PreparedWrite write, AgentApprovalHandler approvals)
    {
        if (write.authorization().isEmpty()) {
            ProviderApprovalDecision decision = ask(write.description(), approvals);
            if (decision.decision() != ProviderApprovalDecision.Decision.ALLOW) {
                return (decision.timedOut() ? expired : denied) + " Do not retry without a new user request.";
            }
        }
        return write.execute().get();
    }

    /** Shows one Allow once / Deny card and waits for the answer. */
    private ProviderApprovalDecision ask(String description, AgentApprovalHandler approvals)
    {
        checkArgument(description.length() <= maximumPreviewCharacters, "The %s is too long to approve", preview);
        ProviderApprovalRequest request = new ProviderApprovalRequest(ProviderApprovalRequest.Kind.TOOL, card, description, ImmutableList.of(tool),
                ImmutableList.of(ALLOW_ONCE, DENY), false, ProviderAgentEventSource.root(), Instant.now());
        try {
            return approvals.request(request, AgentApprovalHandler.WAIT).toCompletableFuture()
                    .get(AgentApprovalHandler.WAIT.plusSeconds(1).toMillis(), TimeUnit.MILLISECONDS);
        }
        catch (InterruptedException failure) {
            Thread.currentThread().interrupt();
            return ProviderApprovalDecision.deny();
        }
        catch (ExecutionException failure) {
            return ProviderApprovalDecision.deny();
        }
        catch (TimeoutException failure) {
            return ProviderApprovalDecision.expired();
        }
    }
}
