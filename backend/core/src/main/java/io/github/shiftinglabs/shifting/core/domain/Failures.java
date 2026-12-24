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

import java.util.Arrays;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CompletionException;
import java.util.concurrent.ExecutionException;
import java.util.function.Consumer;
import java.util.function.Supplier;

public final class Failures
{
    private Failures() {}

    /**
     * Runs cleanup that must not replace the failure already being propagated.
     *
     * <p>A cleanup failure is attached to {@code failure} instead of thrown, so
     * the original cause still reaches the caller.
     */
    public static void suppressFailure(RuntimeException failure, Runnable cleanup)
    {
        try {
            cleanup.run();
        }
        catch (RuntimeException cleanupFailure) {
            if (failure != cleanupFailure) {
                failure.addSuppressed(cleanupFailure);
            }
        }
    }

    /** Runs every step even after one fails, then throws the first failure with the later ones suppressed. */
    public static void runAll(Runnable... steps)
    {
        runEach(Arrays.asList(steps), Runnable::run);
    }

    /** Applies {@code action} to every item even after one fails, then throws the first failure with the later ones suppressed. */
    public static <T> void runEach(Iterable<T> items, Consumer<? super T> action)
    {
        RuntimeException first = null;
        for (T item : items) {
            try {
                action.accept(item);
            }
            catch (RuntimeException failure) {
                if (first == null) {
                    first = failure;
                }
                else if (first != failure) {
                    first.addSuppressed(failure);
                }
            }
        }
        if (first != null) {
            throw first;
        }
    }

    /** Waits for work on another thread, until this one is interrupted, and throws its failure as if it had run on this one. */
    public static <T> T joined(CompletableFuture<T> work)
    {
        try {
            return work.get();
        }
        catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
            throw new IllegalStateException("Interrupted while waiting for another thread", interrupted);
        }
        catch (ExecutionException failure) {
            if (failure.getCause() instanceof RuntimeException cause) {
                throw cause;
            }
            throw new CompletionException(failure.getCause());
        }
    }

    /** Runs work whose failure says what stopped, such as "Push stopped: the task's branch changed". */
    public static <T> T naming(String stopped, Supplier<T> work)
    {
        try {
            return work.get();
        }
        catch (RuntimeException failure) {
            throw new IllegalStateException(stopped + ": " + message(failure), failure);
        }
    }

    /** Throws {@code failure} on if the closing app cut this thread's work off: such a failure answers nothing, and no more work may start. */
    public static void rethrowIfInterrupted(RuntimeException failure)
    {
        if (Thread.currentThread().isInterrupted()) {
            throw failure;
        }
    }

    /** Returns the root cause message, or its class name when the message is absent. */
    public static String failureMessage(Throwable failure)
    {
        Throwable cause = failure;
        while (cause.getCause() != null && cause.getCause() != cause) {
            cause = cause.getCause();
        }
        return message(cause);
    }

    /** Returns the message of {@code failure} itself, or its class name when absent. */
    public static String message(Throwable failure)
    {
        String message = failure.getMessage();
        return message == null || message.isBlank() ? failure.getClass().getSimpleName() : message;
    }
}
