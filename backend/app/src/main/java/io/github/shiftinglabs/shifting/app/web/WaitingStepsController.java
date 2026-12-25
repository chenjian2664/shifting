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

import io.github.shiftinglabs.shifting.app.steps.WaitingSteps;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;

import static java.util.Objects.requireNonNull;

/** The steps of every pull request that wait for the user's click, for Home. An answer to one says what waits then: it again, when it did not go. */
@RestController
@RequestMapping("/api/pull-request-steps/waiting")
public class WaitingStepsController
{
    private final WaitingSteps steps;

    public WaitingStepsController(WaitingSteps steps)
    {
        this.steps = requireNonNull(steps, "steps is null");
    }

    @GetMapping
    public List<WaitingSteps.Waiting> list()
    {
        return steps.list();
    }

    @PostMapping("/{id}/send")
    public List<WaitingSteps.Waiting> send(@PathVariable String id, @RequestParam long revision)
    {
        steps.send(id, revision);
        return steps.list();
    }

    /** The user looked, and what nobody knew of is there. */
    @PostMapping("/{id}/found")
    public List<WaitingSteps.Waiting> found(@PathVariable String id, @RequestParam long revision)
    {
        steps.found(id, revision);
        return steps.list();
    }

    @DeleteMapping("/{id}")
    public List<WaitingSteps.Waiting> leaveOut(@PathVariable String id, @RequestParam long revision)
    {
        steps.leaveOut(id, revision);
        return steps.list();
    }
}
