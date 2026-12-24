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
package io.github.shiftinglabs.shifting.app.utils;

import org.slf4j.Logger;

import java.util.concurrent.Executor;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.atomic.AtomicBoolean;

import static java.util.Objects.requireNonNull;

/**
 * One background thread that runs its jobs in the order they come. A job that fails is logged, and the next one still runs. Its owner closes
 * it as the app stops, so no job outlives the stores it uses.
 */
public final class BackgroundWorker
{
    private final Executor executor;
    private final Logger log;
    private final AtomicBoolean passing = new AtomicBoolean();

    /**
     * @param name what its thread is called, such as "event-reader"
     */
    public BackgroundWorker(String name, Logger log)
    {
        this(Executors.newSingleThreadExecutor(Thread.ofVirtual().name(name + "-", 0).factory()), log);
    }

    /** Runs its jobs on {@code executor}, such as {@code Runnable::run} in a test that needs each done at once. */
    public BackgroundWorker(Executor executor, Logger log)
    {
        this.executor = requireNonNull(executor, "executor is null");
        this.log = requireNonNull(log, "log is null");
    }

    /**
     * Queues a job; one that comes while the app stops is dropped.
     *
     * @param failure what the log says when it fails, such as "Rules could not be checked"
     */
    public void run(String failure, Runnable job)
    {
        try {
            executor.execute(() -> attempt(failure, job));
        }
        catch (RejectedExecutionException closing) {
            log.debug("{}: the app is stopping", failure);
        }
    }

    /** Queues a pass unless the last one still waits or runs, so a slow pass never piles up behind itself. */
    public void runUnlessBusy(String failure, Runnable pass)
    {
        if (!passing.compareAndSet(false, true)) {
            return;
        }
        run(failure, () -> {
            try {
                pass.run();
            }
            finally {
                passing.set(false);
            }
        });
    }

    /** Runs one step of a job in place; when it fails, the job goes on with its next one. */
    public void attempt(String failure, Runnable step)
    {
        try {
            step.run();
        }
        catch (RuntimeException reason) {
            log.warn("{}: {}", failure, reason.toString());
            log.debug("{}", failure, reason);
        }
    }

    /** Stops the running job and drops the waiting ones. */
    public void close()
    {
        if (executor instanceof ExecutorService service) {
            service.shutdownNow();
        }
    }
}
