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
package io.github.shiftinglabs.shifting.app.web;

import io.github.shiftinglabs.shifting.app.steps.NextTaskDrafts;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

import static io.github.shiftinglabs.shifting.core.domain.Checks.checkText;
import static java.util.Objects.requireNonNull;

/** The talk in which the next task of a pull request is written down. */
@RestController
public class NextTaskDraftController
{
    private final NextTaskDrafts drafts;

    public NextTaskDraftController(NextTaskDrafts drafts)
    {
        this.drafts = requireNonNull(drafts, "drafts is null");
    }

    @PostMapping("/api/workspaces/{workspaceId}/pull-requests/{number}/next-task-draft")
    public NextTaskDrafts.Reply answer(@PathVariable String workspaceId, @PathVariable int number, @RequestBody NextTaskDrafts.Request request)
    {
        return drafts.answer(workspaceId, number, request);
    }

    @PostMapping("/api/next-task-draft/stop")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void stop(@RequestBody Stop request)
    {
        drafts.stop(checkText(request.key(), "key", 64));
    }

    public record Stop(String key) {}
}
