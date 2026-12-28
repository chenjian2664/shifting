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

import com.fasterxml.jackson.annotation.JsonProperty;
import io.github.shiftinglabs.shifting.app.service.rules.AgentRuleService;
import io.github.shiftinglabs.shifting.app.service.rules.AgentRuleView;
import io.github.shiftinglabs.shifting.app.service.rules.RuleAsk;
import io.github.shiftinglabs.shifting.app.service.rules.RuleDefinition;
import io.github.shiftinglabs.shifting.app.service.rules.RuleTally;
import io.github.shiftinglabs.shifting.core.domain.RuleRun;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.time.Clock;
import java.time.Duration;
import java.util.List;

import static com.google.common.base.Preconditions.checkArgument;
import static io.github.shiftinglabs.shifting.core.domain.Checks.checkText;
import static java.util.Objects.requireNonNull;

@RestController
@RequestMapping("/api/settings/agent-rules")
public class AgentRulesController
{
    private final AgentRuleService rules;
    private final Clock clock;

    public AgentRulesController(AgentRuleService rules, Clock clock)
    {
        this.rules = requireNonNull(rules, "rules is null");
        this.clock = requireNonNull(clock, "clock is null");
    }

    @GetMapping
    public List<AgentRuleView> list()
    {
        return rules.list();
    }

    @GetMapping("/{id}/runs")
    public List<RuleRun> record(@PathVariable String id)
    {
        return rules.history(id);
    }

    /** How much each rule did in the last days, the busiest first. */
    @GetMapping("/tallies")
    public List<RuleTally> tallies(@RequestParam int days)
    {
        checkArgument(days > 0 && days <= 365, "What rules did is kept for a year");
        return rules.tallies(clock.instant().minus(Duration.ofDays(days)));
    }

    @PostMapping
    public List<AgentRuleView> add(@RequestBody RuleRequest request)
    {
        return rules.add(request.text());
    }

    @PostMapping("/check")
    public RuleDefinition check(@RequestBody RuleRequest request)
    {
        return rules.check(request.text());
    }

    @PutMapping("/{id}")
    public List<AgentRuleView> update(@PathVariable String id, @RequestBody RuleRequest request)
    {
        return rules.update(id, request.text());
    }

    /** The user has the rule do its job from now on, also send what it prepares, or go on after it stopped, as the version they looked at says it. */
    @PostMapping("/{id}/on")
    public List<AgentRuleView> turnOn(@PathVariable String id, @RequestBody OnRequest request)
    {
        return rules.turnOn(id, request.step(), request.version());
    }

    /** Turns the rule off, or brings a removed one back: it counts what the user does by hand from zero. */
    @PostMapping("/{id}/watch")
    public List<AgentRuleView> watch(@PathVariable String id)
    {
        return rules.watch(id);
    }

    @PostMapping("/{id}/not-now")
    public List<AgentRuleView> notNow(@PathVariable String id)
    {
        return rules.notNow(id);
    }

    @DeleteMapping("/{id}")
    public List<AgentRuleView> remove(@PathVariable String id)
    {
        return rules.remove(id);
    }

    /** Undoes a removal. */
    @PostMapping("/{id}/restore")
    public List<AgentRuleView> restore(@PathVariable String id)
    {
        return rules.restore(id);
    }

    @PostMapping("/{id}/dismiss")
    public List<AgentRuleView> dismiss(@PathVariable String id, @RequestBody DismissRequest request)
    {
        rules.dismiss(id, request.key());
        return rules.list();
    }

    public record RuleRequest(String text)
    {
        public RuleRequest
        {
            checkText(text, "Rule text");
        }
    }

    public record OnRequest(@JsonProperty(required = true) RuleAsk.Step step, @JsonProperty(required = true) long version)
    {
        public OnRequest
        {
            requireNonNull(step, "step is null");
            checkArgument(version >= 0, "Rule version must not be negative");
        }
    }

    public record DismissRequest(String key)
    {
        public DismissRequest
        {
            checkText(key, "Run key");
        }
    }
}
