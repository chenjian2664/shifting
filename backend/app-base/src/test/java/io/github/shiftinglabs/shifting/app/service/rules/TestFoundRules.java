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
package io.github.shiftinglabs.shifting.app.service.rules;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.google.common.collect.ImmutableList;
import io.github.shiftinglabs.shifting.app.service.InMemoryAppSettingsStore;
import io.github.shiftinglabs.shifting.core.domain.RuleRun;
import org.junit.jupiter.api.Test;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Optional;

import static com.google.common.collect.ImmutableList.toImmutableList;
import static io.github.shiftinglabs.shifting.app.service.rules.BuiltInRules.ASSIGNED_ISSUES;
import static io.github.shiftinglabs.shifting.app.service.rules.BuiltInRules.MERGE_WHEN_READY;
import static io.github.shiftinglabs.shifting.app.service.rules.BuiltInRules.PREPARE_REVIEWS;
import static io.github.shiftinglabs.shifting.core.domain.RuleRun.Verdict.AGREED;
import static io.github.shiftinglabs.shifting.core.domain.RuleRun.Verdict.DISAGREED;
import static io.github.shiftinglabs.shifting.core.domain.RuleRun.Verdict.PENDING;
import static org.assertj.core.api.Assertions.assertThat;

class TestFoundRules
{
    private static final Instant BEGAN = Instant.parse("2026-11-03T08:00:00Z");

    private final InMemoryAppSettingsStore store = new InMemoryAppSettingsStore();
    private final InMemoryRuleRunStore runs = new InMemoryRuleRunStore();
    private int happened;

    @Test
    void findsTheRepositoryWhereTheUserDoesTheJobMoreSteadily()
    {
        AgentRuleService rules = began();
        merges("acme/warehouse", AGREED, 2);
        assertThat(found(rules)).isEmpty();
        merges("acme/website", DISAGREED, 1);
        merges("acme/warehouse", AGREED, 1);
        assertThat(found(rules)).singleElement().satisfies(rule -> {
            assertThat(rule.rule().name()).isEqualTo("Merge approved pull requests");
            assertThat(rule.rule().repositories()).containsExactly("acme/warehouse");
            assertThat(rule.on()).isFalse();
            assertThat(rule.able()).isTrue();
            assertThat(rule.inRow()).isEqualTo(3);
            assertThat(rule.needed()).isEqualTo(5);
        });
        assertThat(wide(rules, MERGE_WHEN_READY).inRow()).isEqualTo(1);
        // It has no record of its own yet: it reads the wider rule's.
        assertThat(rules.kept()).noneMatch(AgentRuleView::found);
        assertThat(rules.record(found(rules).getFirst().id())).extracting(RuleRun::subject).containsExactly("acme/warehouse#4", "acme/warehouse#2", "acme/warehouse#1");
        assertThat(rules.asks()).isEmpty();

        merges("acme/warehouse", AGREED, 1);
        merges("acme/website", DISAGREED, 1);
        merges("acme/warehouse", AGREED, 1);
        assertThat(rules.asks()).singleElement().satisfies(ask -> {
            assertThat(ask.rule().id()).isEqualTo(found(rules).getFirst().id());
            assertThat(ask.cases()).hasSize(5);
        });
        // The wider one asks about these too once it is that far.
        merges("acme/website", AGREED, 4);
        assertThat(rules.asks()).extracting(ask -> ask.rule().id()).containsExactly(MERGE_WHEN_READY);
        assertThat(found(rules)).isEmpty();
    }

    @Test
    void aYesKeepsItAsARuleOfItsOwnAndTheWiderOneCountsElsewhere()
    {
        AgentRuleService rules = began();
        merges("acme/website", DISAGREED, 1);
        merges("acme/website", AGREED, 1);
        merges("acme/website", DISAGREED, 1);
        merges("acme/warehouse", AGREED, 3);
        merges("acme/website", AGREED, 1);
        assertThat(found(rules)).isEmpty();
        assertThat(wide(rules, MERGE_WHEN_READY).inRow()).isEqualTo(4);
        merges("acme/website", DISAGREED, 1);
        merges("acme/warehouse", AGREED, 2);

        AgentRuleView asked = rules.asks().getFirst().rule();
        AgentRuleView on = view(rules.turnOn(asked.id(), RuleAsk.Step.TURN_ON, asked.version()), asked.id());
        assertThat(on.acts()).isTrue();
        assertThat(on.found()).isTrue();
        assertThat(on.version()).isEqualTo(1);
        assertThat(rules.authorization(on.id(), on.version())).isPresent();
        assertThat(rules.kept()).extracting(AgentRuleView::id).contains(on.id());
        // It keeps the cases it was found in, and they are no longer the wider one's to ask on.
        assertThat(rules.record(on.id())).hasSize(5);
        assertThat(wide(rules, MERGE_WHEN_READY).inRow()).isZero();
        assertThat(found(rules)).hasSize(1);

        // Turned off it counts from zero, and is not found a second time.
        AgentRuleView off = view(rules.watch(on.id()), on.id());
        assertThat(off.on()).isFalse();
        assertThat(off.inRow()).isZero();
        assertThat(found(rules)).hasSize(1);
    }

    @Test
    void aSecondNotNowRemovesItAndItIsNotFoundAgain()
    {
        AgentRuleService rules = began();
        merges("acme/website", DISAGREED, 1);
        merges("acme/warehouse", AGREED, 3);
        merges("acme/website", DISAGREED, 1);
        merges("acme/warehouse", AGREED, 2);
        String id = rules.asks().getFirst().rule().id();
        assertThat(view(rules.notNow(id), id)).satisfies(rule -> {
            assertThat(rule.removed()).isFalse();
            assertThat(rule.inRow()).isZero();
        });
        assertThat(view(rules.notNow(id), id).saidNo()).isTrue();
        merges("acme/warehouse", AGREED, 4);
        merges("acme/website", DISAGREED, 1);
        merges("acme/warehouse", AGREED, 1);
        assertThat(found(rules)).extracting(AgentRuleView::id).containsExactly(id);
    }

    @Test
    void undoGivesARemovedOneBackAsItWas()
    {
        AgentRuleService rules = began();
        merges("acme/warehouse", AGREED, 3);
        merges("acme/website", DISAGREED, 1);
        merges("acme/warehouse", AGREED, 1);
        String id = found(rules).getFirst().id();
        assertThat(view(rules.remove(id), id).removed()).isTrue();
        assertThat(view(rules.restore(id), id)).satisfies(rule -> {
            assertThat(rule.removed()).isFalse();
            assertThat(rule.inRow()).isEqualTo(4);
        });
    }

    @Test
    void theOnesThatOnlyWatchLeaveWithTheWiderRuleAndTheOnesThatAreOnStay()
    {
        AgentRuleService rules = began();
        merges("acme/website", DISAGREED, 1);
        merges("acme/warehouse", AGREED, 3);
        merges("acme/website", DISAGREED, 1);
        String warehouse = found(rules).getFirst().id();
        rules.notNow(warehouse);
        merges("acme/tools", AGREED, 3);
        merges("acme/website", DISAGREED, 1);
        String tools = found(rules).stream().map(AgentRuleView::id).filter(id -> !id.equals(warehouse)).findFirst().orElseThrow();
        assertThat(view(rules.turnOn(tools, RuleAsk.Step.TURN_ON, 0), tools).on()).isTrue();

        assertThat(found(rules.turnOn(MERGE_WHEN_READY, RuleAsk.Step.TURN_ON, 0))).extracting(AgentRuleView::id).containsExactly(tools);
        assertThat(rules.kept()).extracting(AgentRuleView::id).doesNotContain(warehouse);
        assertThat(found(rules.remove(MERGE_WHEN_READY))).extracting(AgentRuleView::id).containsExactly(tools);
        // Watching again, the wider rule has its closer ones back.
        assertThat(found(rules.watch(MERGE_WHEN_READY))).extracting(AgentRuleView::id).containsExactlyInAnyOrder(tools, warehouse);
    }

    @Test
    void findsThePersonLabelOrFolderInsideARepository()
    {
        AgentRuleService rules = began();
        for (int i = 0; i < 5; i++) {
            review(AGREED, Optional.of("riley"), ImmutableList.of("bug"), ImmutableList.of("plugin/orc/src/Reader.java", "README.md"));
            review(DISAGREED, Optional.of("sam"), ImmutableList.of("bug"), ImmutableList.of("plugin/hive/src/Writer.java"));
        }
        // Riley's changes are also all those in one folder; the rule that says so first stays.
        assertThat(found(rules)).singleElement().satisfies(rule -> {
            assertThat(rule.rule().name()).isEqualTo("Prepare reviews from riley");
            assertThat(rule.rule().repositories()).containsExactly("acme/warehouse");
            assertThat(rule.rule().authors()).containsExactly("riley");
            assertThat(rule.inRow()).isEqualTo(5);
            assertThat(rule.needed()).isEqualTo(10);
        });

        review(AGREED, Optional.of("dana"), ImmutableList.of(), ImmutableList.of("plugin/orc/pom.xml"));
        assertThat(found(rules)).extracting(rule -> rule.rule().name()).containsExactly("Prepare reviews that touch plugin/orc", "Prepare reviews from riley");
        assertThat(found(rules).getFirst().rule().paths()).containsExactly("plugin/orc/**");
    }

    @Test
    void aNoThatMayHaveBeenTherePutsAnEndToTheRow()
    {
        AgentRuleService rules = began();
        for (int i = 0; i < 6; i++) {
            review(AGREED, Optional.of("riley"), ImmutableList.of("docs"), ImmutableList.of("docs/guide.md"));
            review(i == 0 ? DISAGREED : AGREED, Optional.of("sam"), ImmutableList.of(), ImmutableList.of("core/Main.java"));
        }
        review(DISAGREED, Optional.of("sam"), ImmutableList.of(), ImmutableList.of("core/Main.java"));
        assertThat(found(rules)).extracting(rule -> rule.rule().name()).containsExactly("Prepare reviews from riley");
        // Nobody read what this one changed, so it may have been in docs; its person is known.
        review(DISAGREED, Optional.of("sam"), ImmutableList.of(), ImmutableList.of());
        assertThat(found(rules)).extracting(rule -> rule.rule().name()).containsExactly("Prepare reviews from riley");
        rules.remove(found(rules).getFirst().id());
        assertThat(found(rules)).filteredOn(rule -> !rule.removed()).extracting(rule -> rule.rule().name()).containsExactly("Prepare reviews labelled docs");
        rules.remove(found(rules).stream().filter(rule -> !rule.removed()).findFirst().orElseThrow().id());
        assertThat(found(rules)).allMatch(AgentRuleView::removed);
        // One still open ends the count too, whatever came after it.
        runs.save(RuleRun.observed(MERGE_WHEN_READY, "pr:0:ready:0", "acme/tools#1", "Change", BEGAN).decide(PENDING));
        merges("acme/tools", AGREED, 5);
        assertThat(found(rules)).allMatch(AgentRuleView::removed);
    }

    @Test
    void leavesOutWhatARulesHeaderCannotSay()
    {
        AgentRuleService rules = began();
        for (int i = 0; i < 4; i++) {
            issue("issue:" + happened + ":github.com", "acme/warehouse#" + happened, i == 0 ? DISAGREED : AGREED, "labels: help, please", "labels: [draft]");
            issue("issue:" + happened + ":gitlab.com", "acme/tools/cli#" + happened, AGREED);
            issue("jira:site:" + happened, "LAKE-" + happened, AGREED, "labels: bug");
            issue("issue:" + happened + ":github.com", "acme/website#" + happened, DISAGREED);
        }
        assertThat(found(rules)).extracting(rule -> rule.rule().repositories().getFirst()).containsExactly("acme/warehouse");
        assertThat(found(rules).getFirst().rule().labels()).isEmpty();
    }

    @Test
    void namesTheFoldersOfAChangeTwoDeep()
    {
        List<String> files = ImmutableList.of("pom.xml", "docs/guide.md", "plugin/orc/src/Reader.java", "plugin/orc/pom.xml");
        assertThat(FoundRules.places(Optional.of("riley"), ImmutableList.of("bug"), files))
                .containsExactly("authors: riley", "labels: bug", "paths: docs/**", "paths: plugin/**", "paths: plugin/orc/**");
    }

    private AgentRuleService began()
    {
        service(BEGAN).list();
        return service(BEGAN.plus(Duration.ofDays(2)));
    }

    private AgentRuleService service(Instant now)
    {
        return new AgentRuleService(store, runs, new ObjectMapper().findAndRegisterModules(), Clock.fixed(now, ZoneOffset.UTC));
    }

    private void merges(String repository, RuleRun.Verdict verdict, int count)
    {
        for (int i = 0; i < count; i++) {
            happened++;
            runs.save(RuleRun.observed(MERGE_WHEN_READY, "pr:" + happened + ":ready:1", repository + "#" + happened, "Change", at()).decide(verdict),
                    ImmutableList.of("authors: me"));
        }
    }

    private void review(RuleRun.Verdict verdict, Optional<String> author, List<String> labels, List<String> files)
    {
        happened++;
        runs.save(RuleRun.observed(PREPARE_REVIEWS, "pr:" + happened + ":requested:0", "acme/warehouse#" + happened, "Change", at()).decide(verdict),
                FoundRules.places(author, labels, files));
    }

    private void issue(String key, String subject, RuleRun.Verdict verdict, String... places)
    {
        runs.save(RuleRun.observed(ASSIGNED_ISSUES, key, subject, "Issue", at()).decide(verdict), ImmutableList.copyOf(places));
        happened++;
    }

    private Instant at()
    {
        return BEGAN.plusSeconds(happened);
    }

    private static List<AgentRuleView> found(AgentRuleService rules)
    {
        return found(rules.list());
    }

    private static List<AgentRuleView> found(List<AgentRuleView> rules)
    {
        return rules.stream().filter(AgentRuleView::found).collect(toImmutableList());
    }

    private static AgentRuleView wide(AgentRuleService rules, String id)
    {
        return view(rules.list(), id);
    }

    private static AgentRuleView view(List<AgentRuleView> rules, String id)
    {
        return rules.stream().filter(rule -> rule.id().equals(id)).findFirst().orElseThrow();
    }
}
