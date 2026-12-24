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

import org.junit.jupiter.api.Test;

import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;

import static io.github.shiftinglabs.shifting.agent.spi.ProviderApprovalRequest.Decision.ALLOW_ONCE;
import static io.github.shiftinglabs.shifting.agent.spi.ProviderApprovalRequest.Decision.DENY;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class TestUserWrite
{
    private static final UserWrite COMMENT = new UserWrite("post_comment", "Post a comment", "Nothing was posted.", "comment", 100);

    private final List<ProviderApprovalRequest> cards = new ArrayList<>();
    private final List<String> writes = new ArrayList<>();

    @Test
    void writesAtOnceOnlyWhenTheUserAskedForIt()
    {
        assertThat(COMMENT.run(write("Hello", Optional.of("the user asked: \u201cpost it\u201d")), answering(ProviderApprovalDecision.deny()))).isEqualTo("Posted Hello");
        assertThat(cards).isEmpty();

        assertThat(COMMENT.run(write("Hi", Optional.empty()), answering(ProviderApprovalDecision.allow()))).isEqualTo("Posted Hi");
        assertThat(cards).singleElement().satisfies(card -> {
            assertThat(card.title()).isEqualTo("Post a comment");
            assertThat(card.detail()).isEqualTo("Hi");
            assertThat(card.requestedPermissions()).containsExactly("post_comment");
            assertThat(card.availableDecisions()).containsExactly(ALLOW_ONCE, DENY);
            assertThat(card.source()).isEqualTo(ProviderAgentEventSource.root());
            assertThat(card.taskScope()).isEmpty();
            assertThat(card.sandboxed()).isFalse();
        });
        assertThat(writes).containsExactly("Hello", "Hi");
    }

    @Test
    void waitsForTheAnswerBeforeItWrites()
            throws Exception
    {
        CompletableFuture<ProviderApprovalDecision> decision = new CompletableFuture<>();
        CompletableFuture<ProviderApprovalRequest> asked = new CompletableFuture<>();
        try (var executor = Executors.newVirtualThreadPerTaskExecutor()) {
            Future<String> written = executor.submit(() -> COMMENT.run(write("Hi", Optional.empty()), (request, _) -> {
                asked.complete(request);
                return decision;
            }));
            asked.get(10, TimeUnit.SECONDS);
            assertThat(writes).isEmpty();
            assertThat(written.isDone()).isFalse();
            decision.complete(ProviderApprovalDecision.allow());
            assertThat(written.get(10, TimeUnit.SECONDS)).isEqualTo("Posted Hi");
        }
    }

    @Test
    void anythingButAYesWritesNothing()
    {
        assertThat(COMMENT.run(write("Hi", Optional.empty()), answering(ProviderApprovalDecision.deny())))
                .isEqualTo("Not approved. Nothing was posted. Do not retry without a new user request.");
        assertThat(COMMENT.run(write("Hi", Optional.empty()), answering(ProviderApprovalDecision.expired())))
                .isEqualTo("Approval expired. Nothing was posted. Do not retry without a new user request.");
        assertThat(COMMENT.run(write("Hi", Optional.empty()), (_, _) -> CompletableFuture.failedFuture(new IllegalStateException("The task ended")))).startsWith("Not approved.");

        Thread.currentThread().interrupt();
        assertThat(COMMENT.run(write("Hi", Optional.empty()), (_, _) -> new CompletableFuture<>())).startsWith("Not approved.");
        assertThat(Thread.interrupted()).isTrue();
        assertThat(writes).isEmpty();
    }

    @Test
    void asksNothingTheCardCannotShowInFull()
    {
        assertThat(COMMENT.run(write("x".repeat(100), Optional.empty()), answering(ProviderApprovalDecision.allow()))).startsWith("Posted");
        cards.clear();
        writes.clear();

        assertThatThrownBy(() -> COMMENT.run(write("x".repeat(101), Optional.empty()), answering(ProviderApprovalDecision.allow())))
                .isInstanceOf(IllegalArgumentException.class).hasMessage("The comment is too long to approve");
        assertThat(cards).isEmpty();
        assertThat(writes).isEmpty();
        // What the user asked for in words needs no card, so its length does not matter.
        assertThat(COMMENT.run(write("x".repeat(101), Optional.of("the user asked")), answering(ProviderApprovalDecision.deny()))).startsWith("Posted");
    }

    private PreparedWrite write(String text, Optional<String> authorization)
    {
        return new PreparedWrite(text, () -> {
            writes.add(text);
            return "Posted " + text;
        }, authorization);
    }

    private AgentApprovalHandler answering(ProviderApprovalDecision decision)
    {
        return (request, _) -> {
            cards.add(request);
            return CompletableFuture.completedFuture(decision);
        };
    }
}
