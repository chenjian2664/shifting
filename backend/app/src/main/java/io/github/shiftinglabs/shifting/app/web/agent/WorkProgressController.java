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
package io.github.shiftinglabs.shifting.app.web.agent;

import io.github.shiftinglabs.shifting.agent.core.TaskId;
import io.github.shiftinglabs.shifting.app.progress.WorkProgress;
import io.github.shiftinglabs.shifting.app.progress.WorkProgressReader;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.time.Instant;
import java.util.Optional;

import static java.util.Objects.requireNonNull;

/** How far work is that its person shows others, since a moment in milliseconds, or since they last asked for it. */
@RestController
public class WorkProgressController
{
    private final WorkProgressReader progress;

    public WorkProgressController(WorkProgressReader progress)
    {
        this.progress = requireNonNull(progress, "progress is null");
    }

    @GetMapping("/agent/tasks/{taskId}/progress")
    public ResponseEntity<WorkProgress> task(@PathVariable String taskId, @RequestParam Optional<Long> since)
    {
        return ResponseEntity.of(progress.ofTask(TaskId.valueOf(taskId), since.map(Instant::ofEpochMilli)));
    }

    @GetMapping("/api/agent-review/{reviewId}/progress")
    public ResponseEntity<WorkProgress> review(@PathVariable String reviewId, @RequestParam Optional<Long> since)
    {
        return ResponseEntity.of(progress.ofReview(reviewId, since.map(Instant::ofEpochMilli)));
    }
}
