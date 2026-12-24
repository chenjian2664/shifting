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
package io.github.shiftinglabs.shifting.core.domain;

import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CompletionException;
import java.util.concurrent.TimeUnit;

import static io.github.shiftinglabs.shifting.core.domain.Failures.joined;
import static io.github.shiftinglabs.shifting.core.domain.Failures.naming;
import static io.github.shiftinglabs.shifting.core.domain.Failures.rethrowIfInterrupted;
import static java.util.concurrent.CompletableFuture.completedFuture;
import static java.util.concurrent.CompletableFuture.failedFuture;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class TestFailures
{
    @Test
    void joinedReturnsOrThrowsWhatTheOtherThreadDid()
    {
        RuntimeException broken = new IllegalArgumentException("broken");
        IOException unreadable = new IOException("unreadable");

        assertThat(joined(completedFuture("done"))).isEqualTo("done");
        assertThatThrownBy(() -> joined(failedFuture(broken))).isSameAs(broken);
        assertThatThrownBy(() -> joined(failedFuture(unreadable))).isInstanceOf(CompletionException.class).hasCause(unreadable);
    }

    @Test
    void joinedStopsWaitingWhenInterrupted()
    {
        CompletableFuture<String> late = new CompletableFuture<String>().completeOnTimeout("late", 1, TimeUnit.SECONDS);
        Thread.currentThread().interrupt();

        assertThatThrownBy(() -> joined(late)).isInstanceOf(IllegalStateException.class);
        assertThat(Thread.interrupted()).isTrue();
    }

    @Test
    void namesWhatStopped()
    {
        IllegalArgumentException moved = new IllegalArgumentException("The branch moved");

        assertThat(naming("Push stopped", () -> "Pushed")).isEqualTo("Pushed");
        assertThatThrownBy(() -> naming("Push stopped", () -> {
            throw moved;
        })).isInstanceOf(IllegalStateException.class).hasMessage("Push stopped: The branch moved").hasCause(moved);
        assertThatThrownBy(() -> naming("Push stopped", () -> {
            throw new IllegalStateException();
        })).hasMessage("Push stopped: IllegalStateException");
    }

    @Test
    void rethrowsOnlyOnAnInterruptedThread()
    {
        IllegalStateException failure = new IllegalStateException("cut off");
        rethrowIfInterrupted(failure);
        Thread.currentThread().interrupt();

        assertThatThrownBy(() -> rethrowIfInterrupted(failure)).isSameAs(failure);
        assertThat(Thread.interrupted()).isTrue();
    }
}
