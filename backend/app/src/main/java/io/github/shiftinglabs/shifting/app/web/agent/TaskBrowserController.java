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

import io.github.shiftinglabs.shifting.app.agent.TaskBrowser;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import static java.util.Objects.requireNonNull;

/** Only the authenticated desktop polls for a task's browser actions and returns what its local page showed. */
@RestController
@RequestMapping("/api/task-browser/requests")
public class TaskBrowserController
{
    private final TaskBrowser browser;

    public TaskBrowserController(TaskBrowser browser)
    {
        this.browser = requireNonNull(browser, "browser is null");
    }

    @GetMapping
    public TaskBrowser.Snapshot requests(@RequestParam(defaultValue = "-1") long after)
            throws InterruptedException
    {
        return browser.poll(after);
    }

    @PostMapping("/{id}")
    public void answer(@PathVariable String id, @RequestBody Answer answer)
    {
        browser.complete(id, answer.result());
    }

    public record Answer(String result)
    {
        public Answer
        {
            requireNonNull(result, "result is null");
        }
    }
}
