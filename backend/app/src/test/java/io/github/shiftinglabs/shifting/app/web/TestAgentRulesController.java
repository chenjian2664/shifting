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

import com.fasterxml.jackson.databind.ObjectMapper;
import com.google.common.collect.ImmutableList;
import com.google.common.collect.ImmutableMap;
import io.github.shiftinglabs.shifting.app.service.InMemoryAppSettingsStore;
import io.github.shiftinglabs.shifting.app.service.rules.AgentRuleService;
import io.github.shiftinglabs.shifting.app.service.rules.InMemoryRuleRunStore;
import io.github.shiftinglabs.shifting.core.domain.RuleRun;
import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.http.converter.json.MappingJackson2HttpMessageConverter;
import org.springframework.test.web.servlet.MockMvc;

import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.containsString;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;
import static org.springframework.test.web.servlet.setup.MockMvcBuilders.standaloneSetup;

class TestAgentRulesController
{
    private static final String RULES = "/api/settings/agent-rules/";
    private static final String RULE = """
            ---
            name: Review PRs that need me
            when: review-requested
            does: review
            agrees-when: reviewed
            ---
            Review it for correctness first, then nits. Draft comments only.
            """;

    private final ObjectMapper mapper = new ObjectMapper().findAndRegisterModules();
    private final InMemoryRuleRunStore runs = new InMemoryRuleRunStore();
    private final Clock clock = Clock.fixed(Instant.parse("2026-11-03T08:00:00Z"), ZoneOffset.UTC);
    private final AgentRuleService service = new AgentRuleService(new InMemoryAppSettingsStore(), runs, mapper, clock);
    private final MockMvc mvc = standaloneSetup(new AgentRulesController(service, clock))
            .setMessageConverters(new MappingJackson2HttpMessageConverter(mapper))
            .setControllerAdvice(new GlobalExceptionHandler())
            .build();

    @Test
    void turnsOnOnlyTheVersionTheUserLookedAt()
            throws Exception
    {
        String id = service.add(RULE).getFirst().id();
        for (String incomplete : ImmutableList.of("{}", "{\"version\":0}", "{\"step\":\"TURN_ON\"}")) {
            mvc.perform(post(RULES + id + "/on").contentType(MediaType.APPLICATION_JSON).content(incomplete)).andExpect(status().isBadRequest());
        }
        mvc.perform(post(RULES + id + "/on").contentType(MediaType.APPLICATION_JSON).content("{\"step\":\"TURN_ON\",\"version\":0}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[0].mode").value("SUGGEST"))
                .andExpect(jsonPath("$[0].version").value(1));
        mvc.perform(post(RULES + id + "/on").contentType(MediaType.APPLICATION_JSON).content("{\"step\":\"TURN_ON\",\"version\":0}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.message", containsString("rule changed")));
        mvc.perform(post(RULES + id + "/watch")).andExpect(status().isOk()).andExpect(jsonPath("$[0].mode").value("OBSERVE"));
    }

    @Test
    void checksSavesEditsAndRemovesARule()
            throws Exception
    {
        mvc.perform(post(RULES + "check").contentType(MediaType.APPLICATION_JSON).content(body(RULE)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.name").value("Review PRs that need me"))
                .andExpect(jsonPath("$.event").value("REVIEW_REQUESTED"))
                .andExpect(jsonPath("$.action").value("REVIEW"))
                .andExpect(jsonPath("$.agreement").value("REVIEWED"))
                .andExpect(jsonPath("$.withinDays").value(3));
        // Only the built-in rules are there before the user saves one; theirs come first.
        mvc.perform(get("/api/settings/agent-rules")).andExpect(status().isOk()).andExpect(jsonPath("$.length()").value(7)).andExpect(jsonPath("$[0].builtIn").value(true));

        mvc.perform(post("/api/settings/agent-rules").contentType(MediaType.APPLICATION_JSON).content(body(RULE)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(8))
                .andExpect(jsonPath("$[0].builtIn").value(false))
                .andExpect(jsonPath("$[0].mode").value("OBSERVE"))
                .andExpect(jsonPath("$[0].removed").value(false))
                .andExpect(jsonPath("$[0].able").value(true))
                .andExpect(jsonPath("$[0].needed").value(10))
                .andExpect(jsonPath("$[0].rule.name").value("Review PRs that need me"))
                .andExpect(jsonPath("$[0].inRow").value(0));
        String id = service.list().getFirst().id();
        runs.save(RuleRun.observed(id, "pr:7:requested:1", "acme/warehouse#7", "Fix the flaky test", Instant.parse("2026-11-03T09:00:00Z")).decide(RuleRun.Verdict.AGREED));
        mvc.perform(get("/api/settings/agent-rules")).andExpect(jsonPath("$[0].inRow").value(1));
        mvc.perform(get(RULES + id + "/runs"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[0].subject").value("acme/warehouse#7"))
                .andExpect(jsonPath("$[0].verdict").value("AGREED"));
        mvc.perform(get(RULES + "missing/runs")).andExpect(status().isOk()).andExpect(jsonPath("$.length()").value(0));

        mvc.perform(put(RULES + id).contentType(MediaType.APPLICATION_JSON).content(body(RULE.replace("then nits", "then style"))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[0].rule.body").value("Review it for correctness first, then style. Draft comments only."));
        // A removed rule stays in the list, so that it can come back: with its record by Undo, or counting from zero.
        mvc.perform(delete(RULES + id)).andExpect(status().isOk()).andExpect(jsonPath("$[0].removed").value(true));
        mvc.perform(post(RULES + id + "/restore")).andExpect(jsonPath("$[0].removed").value(false)).andExpect(jsonPath("$[0].inRow").value(1));
        mvc.perform(delete(RULES + id)).andExpect(status().isOk());
        mvc.perform(post(RULES + id + "/watch")).andExpect(jsonPath("$[0].removed").value(false));
        mvc.perform(delete(RULES + "builtin-prepare-reviews")).andExpect(status().isOk());
        mvc.perform(delete(RULES + "missing")).andExpect(status().isBadRequest());
    }

    @Test
    void aSecondNotNowRemovesTheRuleAndASuggestionIsDismissedOnce()
            throws Exception
    {
        String id = service.add(RULE).getFirst().id();
        mvc.perform(post(RULES + id + "/not-now")).andExpect(status().isOk()).andExpect(jsonPath("$[0].removed").value(false));
        mvc.perform(post(RULES + id + "/not-now")).andExpect(status().isOk()).andExpect(jsonPath("$[0].removed").value(true));

        runs.save(RuleRun.suggested(id, "pr:11:requested:0", "acme/warehouse#11", "Change 11", Instant.parse("2026-11-03T10:00:00Z")).started("review:review-1"));
        mvc.perform(post(RULES + id + "/dismiss").contentType(MediaType.APPLICATION_JSON).content("{\"key\":\"pr:11:requested:0\"}"))
                .andExpect(status().isOk());
        assertThat(service.record(id)).singleElement().extracting(RuleRun::verdict).isEqualTo(RuleRun.Verdict.DISAGREED);
        mvc.perform(post(RULES + id + "/dismiss").contentType(MediaType.APPLICATION_JSON).content("{\"key\":\"pr:11:requested:0\"}"))
                .andExpect(status().isBadRequest());
    }

    @Test
    void talliesWhatRulesDidInTheLastDays()
            throws Exception
    {
        runs.save(RuleRun.suggested("rule-1", "pr:11:requested:0", "acme/warehouse#11", "Change 11", Instant.parse("2026-10-20T10:00:00Z")).started("review:review-1"));
        runs.save(RuleRun.suggested("rule-1", "pr:11:requested:1", "acme/warehouse#11", "Change 11", Instant.parse("2026-11-02T10:00:00Z")).started("review:review-1"));
        mvc.perform(get(RULES + "tallies?days=7")).andExpect(status().isOk()).andExpect(jsonPath("$.length()").value(1)).andExpect(jsonPath("$[0].times").value(1));
        mvc.perform(get(RULES + "tallies?days=30")).andExpect(jsonPath("$[0].ruleId").value("rule-1")).andExpect(jsonPath("$[0].times").value(2))
                .andExpect(jsonPath("$[0].items").value(1));
        mvc.perform(get(RULES + "tallies?days=0")).andExpect(status().isBadRequest());
        mvc.perform(get(RULES + "tallies?days=400")).andExpect(status().isBadRequest());
    }

    @Test
    void aTextThatIsNotARuleIsABadRequestThatSaysWhy()
            throws Exception
    {
        mvc.perform(post("/api/settings/agent-rules/check").contentType(MediaType.APPLICATION_JSON).content(body(RULE.replace("does: review\n", ""))))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.message", containsString("Add a \"does\" line")));
        mvc.perform(post("/api/settings/agent-rules").contentType(MediaType.APPLICATION_JSON).content(body(RULE.replace("review-requested", "issue-closed"))))
                .andExpect(status().isBadRequest());
        mvc.perform(get("/api/settings/agent-rules")).andExpect(jsonPath("$.length()").value(7));
    }

    private String body(String text)
            throws Exception
    {
        return mapper.writeValueAsString(ImmutableMap.of("text", text));
    }
}
