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

import org.junit.jupiter.api.Test;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

import java.util.List;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.CountDownLatch;

import static java.util.concurrent.TimeUnit.SECONDS;
import static org.assertj.core.api.Assertions.assertThat;

class TestBackgroundWorker
{
    private static final Logger log = LoggerFactory.getLogger(TestBackgroundWorker.class);

    private final BackgroundWorker worker = new BackgroundWorker("test-worker", log);
    private final List<String> done = new CopyOnWriteArrayList<>();

    @Test
    void runsJobsInOrderAndGoesOnAfterOneFails()
            throws InterruptedException
    {
        CountDownLatch last = new CountDownLatch(1);
        worker.run("The first failed", () -> done.add("first"));
        worker.run("The second failed", () -> {
            worker.attempt("Its step failed", () -> {
                throw new IllegalStateException("not now");
            });
            done.add("second");
            throw new IllegalStateException("not now");
        });
        worker.run("The third failed", () -> {
            done.add("third");
            last.countDown();
        });
        assertThat(last.await(10, SECONDS)).isTrue();
        assertThat(done).containsExactly("first", "second", "third");
        worker.close();
    }

    @Test
    void skipsAPassWhileTheLastOneRunsAndTakesTheNextAfterItFails()
            throws InterruptedException
    {
        CountDownLatch started = new CountDownLatch(1);
        CountDownLatch released = new CountDownLatch(1);
        worker.runUnlessBusy("The pass failed", () -> {
            done.add("pass");
            started.countDown();
            await(released);
            throw new IllegalStateException("not now");
        });
        assertThat(started.await(10, SECONDS)).isTrue();
        worker.runUnlessBusy("The pass failed", () -> done.add("skipped"));

        CountDownLatch settled = new CountDownLatch(1);
        worker.run("The job failed", settled::countDown);
        released.countDown();
        assertThat(settled.await(10, SECONDS)).isTrue();
        assertThat(done).containsExactly("pass");

        CountDownLatch again = new CountDownLatch(1);
        worker.runUnlessBusy("The pass failed", again::countDown);
        assertThat(again.await(10, SECONDS)).isTrue();
        worker.close();
    }

    @Test
    void closingStopsTheRunningJobAndDropsLaterOnes()
            throws InterruptedException
    {
        CountDownLatch started = new CountDownLatch(1);
        CountDownLatch stopped = new CountDownLatch(1);
        worker.run("The job failed", () -> {
            started.countDown();
            try {
                new CountDownLatch(1).await();
            }
            catch (InterruptedException closing) {
                stopped.countDown();
            }
        });
        assertThat(started.await(10, SECONDS)).isTrue();
        worker.close();
        assertThat(stopped.await(10, SECONDS)).isTrue();
        worker.run("The job failed", () -> done.add("late"));
        assertThat(done).isEmpty();
    }

    private static void await(CountDownLatch latch)
    {
        try {
            assertThat(latch.await(10, SECONDS)).isTrue();
        }
        catch (InterruptedException interrupted) {
            throw new IllegalStateException(interrupted);
        }
    }
}
