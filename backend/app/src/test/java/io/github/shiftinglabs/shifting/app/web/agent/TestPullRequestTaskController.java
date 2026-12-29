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

import io.github.shiftinglabs.shifting.agent.core.AgentTask;
import io.github.shiftinglabs.shifting.agent.core.TaskId;
import io.github.shiftinglabs.shifting.agent.core.TaskState;
import io.github.shiftinglabs.shifting.app.agent.PullRequestTaskService;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.EnumSource;
import org.mockito.MockMakers;

import java.util.Optional;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;
import static org.mockito.Mockito.withSettings;

class TestPullRequestTaskController
{
    /** A failed task is still the pull request's own, which a start returns; only after a completed one it makes the next. */
    @ParameterizedTest
    @EnumSource(TaskState.class)
    void saysWhetherAStartMakesTheNextTask(TaskState state)
    {
        TaskId id = TaskId.random();
        AgentTask task = mock(AgentTask.class, withSettings().mockMaker(MockMakers.INLINE));
        when(task.id()).thenReturn(id);
        when(task.workspaceId()).thenReturn(Optional.of("workspace"));
        when(task.state()).thenReturn(state);
        PullRequestTaskService tasks = mock(PullRequestTaskService.class);
        when(tasks.find("workspace", "example/project", 41)).thenReturn(Optional.of(task));

        assertThat(new PullRequestTaskController(tasks).find("workspace", "example/project", 41).getBody())
                .isEqualTo(new PullRequestTaskController.TaskLink("workspace", id.toString(), state == TaskState.COMPLETED));
    }
}
