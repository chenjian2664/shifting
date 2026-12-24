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
package io.github.shiftinglabs.shifting.app.config;

import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.scheduling.annotation.EnableScheduling;
import org.springframework.scheduling.concurrent.ThreadPoolTaskScheduler;
import org.springframework.scheduling.support.TaskUtils;

@Configuration
@EnableScheduling
@ConditionalOnProperty(name = "shifting.scheduling.enabled", havingValue = "true", matchIfMissing = true)
class SchedulingConfig
{
    @Bean
    ThreadPoolTaskScheduler taskScheduler()
    {
        return scheduler("background-sync-", 1);
    }

    @Bean
    ThreadPoolTaskScheduler repositorySyncScheduler()
    {
        return syncScheduler("repository-sync-");
    }

    /** Commit history only runs Git, so a long pull-request warm pass must not hold back a new workspace's Commits tab. */
    @Bean
    ThreadPoolTaskScheduler commitHistoryScheduler()
    {
        return syncScheduler("commit-history-");
    }

    /** Git and network operations must not delay local execution reconciliation and timeouts. */
    @Bean
    ThreadPoolTaskScheduler workflowScheduler()
    {
        return scheduler("workflow-monitor-", 1);
    }

    /**
     * Daily ledger passes and model calls can take minutes. A thread for each keeps them off the workflow monitors and from waiting on one
     * another, and a fixed-delay job never runs twice at once.
     */
    @Bean
    ThreadPoolTaskScheduler backgroundJobScheduler()
    {
        return scheduler("background-job-", 4);
    }

    /** CI checks download logs and push independently of other workflow monitoring. */
    @Bean
    ThreadPoolTaskScheduler ciAutofixScheduler()
    {
        return scheduler("ci-autofix-", 1);
    }

    /** Slow repository and detail scans must not occupy the notification polling thread. */
    @Bean
    ThreadPoolTaskScheduler attentionScheduler()
    {
        return syncScheduler("attention-sync-");
    }

    /**
     * For jobs that only bring Shifting's own copies up to date. Each keeps its place, so when the app closes the running one is cut off
     * and the next start reads on from there; every other scheduler lets its running job finish first.
     */
    private static ThreadPoolTaskScheduler syncScheduler(String threadNamePrefix)
    {
        ThreadPoolTaskScheduler scheduler = new ThreadPoolTaskScheduler()
        {
            @Override
            protected void initiateEarlyShutdown()
            {
                shutdown();
            }
        };
        scheduler.setErrorHandler(failure -> {
            // A job that was cut off fails at whatever it did next, which is no news.
            if (!Thread.currentThread().isInterrupted()) {
                TaskUtils.LOG_AND_SUPPRESS_ERROR_HANDLER.handleError(failure);
            }
        });
        return scheduler(scheduler, threadNamePrefix, 1);
    }

    private static ThreadPoolTaskScheduler scheduler(String threadNamePrefix, int poolSize)
    {
        return scheduler(new ThreadPoolTaskScheduler(), threadNamePrefix, poolSize);
    }

    private static ThreadPoolTaskScheduler scheduler(ThreadPoolTaskScheduler scheduler, String threadNamePrefix, int poolSize)
    {
        scheduler.setPoolSize(poolSize);
        scheduler.setThreadNamePrefix(threadNamePrefix);
        return scheduler;
    }
}
