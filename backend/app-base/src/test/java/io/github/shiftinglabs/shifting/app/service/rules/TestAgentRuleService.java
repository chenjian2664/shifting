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
import io.github.shiftinglabs.shifting.agent.spi.ProviderApprovalScope;
import io.github.shiftinglabs.shifting.app.service.InMemoryAppSettingsStore;
import io.github.shiftinglabs.shifting.core.domain.PullRequest;
import io.github.shiftinglabs.shifting.core.domain.RuleAuthorization;
import io.github.shiftinglabs.shifting.core.domain.RuleRun;
import org.junit.jupiter.api.Test;
import org.mockito.MockMakers;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Optional;

import static io.github.shiftinglabs.shifting.app.service.rules.BuiltInRules.ANSWER_REVIEWERS;
import static io.github.shiftinglabs.shifting.app.service.rules.BuiltInRules.HAND_OFF_CHORES;
import static io.github.shiftinglabs.shifting.app.service.rules.BuiltInRules.MERGE_WHEN_READY;
import static io.github.shiftinglabs.shifting.app.service.rules.BuiltInRules.PREPARE_REVIEWS;
import static io.github.shiftinglabs.shifting.app.service.rules.BuiltInRules.RERUN_CHECKS;
import static io.github.shiftinglabs.shifting.app.service.rules.TestRuleText.NETWORK_PERMISSION;
import static io.github.shiftinglabs.shifting.app.service.rules.TestRuleText.REVIEW_FIX_PERMISSION;
import static io.github.shiftinglabs.shifting.app.service.rules.TestRuleText.STORAGE_REVIEW;
import static io.github.shiftinglabs.shifting.core.domain.RuleRun.Verdict.AGREED;
import static io.github.shiftinglabs.shifting.core.domain.RuleRun.Verdict.DISAGREED;
import static io.github.shiftinglabs.shifting.core.domain.RuleRun.Verdict.EDITED;
import static io.github.shiftinglabs.shifting.core.domain.RuleRun.Verdict.PENDING;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;
import static org.mockito.Mockito.withSettings;

class TestAgentRuleService
{
    private static final Instant SAVED = Instant.parse("2026-11-03T08:00:00Z");
    private static final Instant LATER = SAVED.plus(Duration.ofDays(2));

    private final InMemoryAppSettingsStore store = new InMemoryAppSettingsStore();
    private final InMemoryRuleRunStore runs = new InMemoryRuleRunStore();
    private final ObjectMapper mapper = new ObjectMapper().findAndRegisterModules();

    @Test
    void turningARuleOnBindsTheVersionTheUserSawAndNewInstructionsTakeItBack()
    {
        AgentRuleService rules = service(SAVED);
        AgentRuleView draft = rules.add(NETWORK_PERMISSION).getFirst();
        assertThat(rules.authorization(draft.id(), draft.version())).isEmpty();
        AgentRuleView on = rules.turnOn(draft.id(), RuleAsk.Step.TURN_ON, draft.version()).getFirst();
        assertThat(on.acts()).isTrue();
        assertThat(on.version()).isEqualTo(draft.version() + 1);
        assertThat(service(LATER).authorization(on.id(), on.version())).hasValueSatisfying(authorization -> {
            assertThat(authorization.ruleId()).isEqualTo(on.id());
            assertThat(authorization.ruleName()).isEqualTo(on.rule().name());
            assertThat(authorization.ruleVersion()).isEqualTo(on.version());
        });
        assertThatThrownBy(() -> rules.turnOn(draft.id(), RuleAsk.Step.TURN_ON, draft.version())).hasMessageContaining("rule changed");

        // Removed it does nothing, and Undo gives it back as it was.
        rules.remove(on.id());
        assertThat(rules.authorization(on.id(), on.version())).isEmpty();
        AgentRuleView back = view(rules.restore(on.id()), on.id());
        assertThat(rules.authorization(back.id(), back.version())).isPresent();

        // A new name changes nothing it does, so it stays on; new instructions are the user's to look at again.
        AgentRuleView renamed = rules.update(on.id(), NETWORK_PERMISSION.replace("Allow GitHub network access", "Allow GitHub")).getFirst();
        assertThat(rules.authorization(renamed.id(), renamed.version())).isPresent();
        AgentRuleView edited = rules.update(on.id(), NETWORK_PERMISSION.replace("selected repository", "current repository")).getFirst();
        assertThat(edited.on()).isFalse();
        assertThat(rules.authorization(edited.id(), edited.version())).isEmpty();
        assertThat(edited.recordSince()).isEqualTo(SAVED);
    }

    @Test
    void permissionRulesRequireExactHostsOperationsAndRepository()
    {
        AgentRuleService rules = service(SAVED);
        AgentRuleView draft = rules.add(NETWORK_PERMISSION).getFirst();
        ProviderApprovalScope network = new ProviderApprovalScope(ProviderApprovalScope.Operation.NETWORK_ACCESS, ImmutableList.of("api.github.com"), Optional.empty());
        byHand(draft.id(), 0, 12, AGREED);
        assertThat(rules.authorizePermission(network, "acme/warehouse")).isEmpty();
        rules.turnOn(draft.id(), RuleAsk.Step.TURN_ON, draft.version());
        assertThat(rules.authorizePermission(network, "acme/warehouse")).isPresent();
        assertThat(rules.authorizePermission(network, "acme/other")).isEmpty();
        assertThat(rules.authorizePermission(new ProviderApprovalScope(ProviderApprovalScope.Operation.NETWORK_ACCESS,
                ImmutableList.of("api.github.com", "other.example"), Optional.empty()), "acme/warehouse")).isEmpty();
        assertThat(rules.authorizePermission(new ProviderApprovalScope(ProviderApprovalScope.Operation.NETWORK_ACCESS,
                ImmutableList.of("api.github.com.attacker.example"), Optional.empty()), "acme/warehouse")).isEmpty();
        assertThat(rules.authorizePermission(new ProviderApprovalScope(ProviderApprovalScope.Operation.GITHUB_READ,
                ImmutableList.of("api.github.com"), Optional.of("acme/warehouse")), "acme/warehouse")).isEmpty();
        rules.watch(draft.id());
        assertThat(rules.authorizePermission(network, "acme/warehouse")).isEmpty();
    }

    @Test
    void offersToApproveReviewFixesAfterFiveManualApprovalsForOneReviewerInOneRepository()
    {
        PullRequest pr = pullRequest("acme/warehouse");
        for (int i = 1; i <= 4; i++) {
            service(SAVED.plusSeconds(i)).reviewFixDecision(pr, "riley", "batch-" + i, true);
        }
        AgentRuleService rules = service(SAVED.plusSeconds(5));
        rules.reviewFixDecision(pr, "Riley", "batch-4", true);
        rules.reviewFixDecision(pr, "sam", "batch-5", true);
        rules.reviewFixDecision(pullRequest("acme/other"), "riley", "batch-6", true);
        assertThat(rules.asks()).isEmpty();
        assertThat(rules.list()).filteredOn(AgentRuleView::found).singleElement().extracting(AgentRuleView::inRow).isEqualTo(4);

        rules.reviewFixDecision(pr, "riley", "batch-7", false);
        for (int i = 8; i <= 11; i++) {
            service(SAVED.plusSeconds(i)).reviewFixDecision(pr, "riley", "batch-" + i, true);
        }
        assertThat(rules.asks()).isEmpty();
        rules = service(SAVED.plusSeconds(12));
        rules.reviewFixDecision(pr, "Riley", "batch-12", true);
        assertThat(rules.asks()).singleElement().satisfies(ask -> {
            assertThat(ask.rule().found()).isTrue();
            assertThat(ask.step()).isEqualTo(RuleAsk.Step.TURN_ON);
            assertThat(ask.rule().rule().authors()).containsExactly("riley");
            assertThat(ask.rule().rule().repositories()).containsExactly("acme/warehouse");
            assertThat(ask.cases()).hasSize(5);
        });
        AgentRuleView ask = rules.asks().getFirst().rule();
        assertThat(rules.kept()).noneMatch(AgentRuleView::found);
        assertThat(rules.authorizeReviewFix(pr.repo(), "riley")).isEmpty();
        rules.turnOn(ask.id(), RuleAsk.Step.TURN_ON, ask.version());

        AgentRuleService later = service(LATER);
        RuleAuthorization approval = later.authorizeReviewFix("ACME/warehouse", "Riley").orElseThrow();
        assertThat(later.authorizeReviewFix(pr.repo(), "sam")).isEmpty();
        assertThat(later.authorizeReviewFix("acme/other", "riley")).isEmpty();
        assertThat(later.authorizeReviewFix(pr.repo(), "riley\nauthors: sam")).isEmpty();
        assertThat(later.asks()).isEmpty();
        later.reviewFixApproved(pr, "riley", "batch-13", approval);
        later.reviewFixApproved(pr, "riley", "batch-13", approval);
        assertThat(later.record(ask.id())).hasSize(11).first().satisfies(run -> {
            assertThat(run.authorization()).contains(approval);
            assertThat(run.acted()).isTrue();
            assertThat(run.needsReconciliation()).isFalse();
        });
        later.watch(ask.id());
        assertThat(later.authorizeReviewFix(pr.repo(), "riley")).isEmpty();
        assertThatThrownBy(() -> later.reviewFixApproved(pr, "riley", "batch-14", approval)).isInstanceOf(IllegalStateException.class);
        assertThat(view(later.list(), ask.id()).inRow()).isZero();
    }

    @Test
    void manualDecisionsAfterNotNowCountAgainButNeverReviveARemovedRule()
    {
        PullRequest pr = pullRequest("acme/warehouse");
        for (int i = 1; i <= 5; i++) {
            service(SAVED.plusSeconds(i)).reviewFixDecision(pr, "riley", "batch-" + i, true);
        }
        AgentRuleService rules = service(SAVED.plusSeconds(10));
        String id = rules.asks().getFirst().rule().id();
        rules.notNow(id);
        for (int i = 11; i <= 15; i++) {
            service(SAVED.plusSeconds(i)).reviewFixDecision(pr, "riley", "batch-" + i, true);
        }
        assertThat(rules.asks()).isEmpty();
        AgentRuleService later = service(LATER);
        assertThat(later.asks()).singleElement().satisfies(ask -> assertThat(ask.rule().id()).isEqualTo(id));
        assertThat(view(later.notNow(id), id).saidNo()).isTrue();
        AgentRuleService again = service(LATER.plus(Duration.ofDays(2)));
        for (int i = 20; i <= 25; i++) {
            again.reviewFixDecision(pr, "riley", "batch-" + i, true);
        }
        assertThat(again.asks()).isEmpty();
        assertThat(again.authorizeReviewFix(pr.repo(), "riley")).isEmpty();
        assertThat(again.record(id)).hasSize(10);
    }

    @Test
    void aSavedReviewFixRuleOnlyCoversItsExactReviewerAndCannotGrantProviderPermissions()
    {
        AgentRuleService rules = service(SAVED);
        AgentRuleView rule = rules.add(REVIEW_FIX_PERMISSION).getFirst();
        assertThat(rules.authorizeReviewFix("acme/warehouse", "riley")).isEmpty();
        rules.turnOn(rule.id(), RuleAsk.Step.TURN_ON, rule.version());
        assertThat(rules.authorizeReviewFix("acme/warehouse", "riley")).isPresent();
        assertThat(rules.authorizeReviewFix("acme/warehouse", "riley-other")).isEmpty();
        ProviderApprovalScope network = new ProviderApprovalScope(ProviderApprovalScope.Operation.NETWORK_ACCESS, ImmutableList.of("api.github.com"), Optional.empty());
        assertThat(rules.authorizePermission(network, "acme/warehouse")).isEmpty();
        rules.update(rule.id(), REVIEW_FIX_PERMISSION.replace("authors: riley", "authors: sam"));
        assertThat(rules.authorizeReviewFix("acme/warehouse", "riley")).isEmpty();
        assertThat(rules.authorizeReviewFix("acme/warehouse", "sam")).isEmpty();
    }

    private static PullRequest pullRequest(String repository)
    {
        PullRequest pr = mock(PullRequest.class, withSettings().mockMaker(MockMakers.INLINE));
        when(pr.id()).thenReturn(repository.equals("acme/warehouse") ? 1L : 2L);
        when(pr.repo()).thenReturn(repository);
        when(pr.number()).thenReturn(12);
        when(pr.title()).thenReturn("Update the importer");
        return pr;
    }

    @Test
    void aSavedRuleWatchesWithAnEmptyRecordAndSurvivesARestart()
    {
        AgentRuleView saved = service(SAVED).add(STORAGE_REVIEW).getFirst();

        assertThat(saved.on()).isFalse();
        assertThat(saved.removed()).isFalse();
        assertThat(saved.since()).isEqualTo(SAVED);
        assertThat(saved.rule().name()).isEqualTo("Review PRs that touch storage");
        assertThat(service(LATER).list()).first().isEqualTo(saved);
    }

    @Test
    void shippedRulesAreThereFromTheFirstReadAndCanBeTurnedOnAndRemovedButNotEdited()
    {
        List<AgentRuleView> shipped = service(SAVED).list();
        assertThat(shipped).extracting(view -> view.rule().name())
                .containsExactly("Answer your reviewers", "Fix failing checks and conflicts", "Rerun checks that failed by chance", "Merge approved pull requests",
                        "Prepare reviews", "Send back work that breaks your rules", "Start on issues assigned to you");
        assertThat(shipped).allSatisfy(view -> {
            assertThat(view.builtIn()).isTrue();
            assertThat(view.able()).isTrue();
            assertThat(view.on()).isFalse();
            assertThat(view.since()).isEqualTo(SAVED);
        });

        AgentRuleService later = service(LATER);
        assertThat(later.list()).isEqualTo(shipped);
        assertThatThrownBy(() -> later.update(PREPARE_REVIEWS, STORAGE_REVIEW)).isInstanceOf(IllegalArgumentException.class).hasMessageContaining("text is fixed");
        // One the user removed is not added again.
        later.remove(PREPARE_REVIEWS);
        assertThat(view(service(LATER).list(), PREPARE_REVIEWS).removed()).isTrue();
        assertThat(later.add(STORAGE_REVIEW)).extracting(AgentRuleView::builtIn).containsExactly(false, true, true, true, true, true, true, true);
    }

    @Test
    void whatTheRerunRuleMadeOfAPushIsFoundOnlyWhileItActs()
    {
        AgentRuleService rules = service(SAVED);
        rules.list();
        PullRequest pr = mock(PullRequest.class, withSettings().mockMaker(MockMakers.INLINE));
        when(pr.id()).thenReturn(7L);
        when(pr.headPushedAt()).thenReturn(SAVED);
        // While it watches it does nothing about the checks, whatever it recorded.
        runs.save(RuleRun.observed(RERUN_CHECKS, "pr:7:" + AgentRuleService.failedPush(pr), "acme/warehouse#7", "Change", SAVED));
        assertThat(rules.rerun(pr)).isEmpty();

        AgentRuleView on = view(rules.turnOn(RERUN_CHECKS, RuleAsk.Step.TURN_ON, 0), RERUN_CHECKS);
        assertThat(rules.rerun(pr)).isEmpty();
        RuleRun taken = RuleRun.automatic(rules.authorization(on.id(), on.version()).orElseThrow(), AgentRuleService.rerunKey(pr, on.version()), "acme/warehouse#7",
                "Change", SAVED);
        runs.save(taken);
        assertThat(rules.rerun(pr)).contains(taken);
        // A later push is another one, and a rule that is off has nothing in hand.
        when(pr.headPushedAt()).thenReturn(LATER);
        assertThat(rules.rerun(pr)).isEmpty();
        when(pr.headPushedAt()).thenReturn(SAVED);
        rules.watch(on.id());
        assertThat(rules.rerun(pr)).isEmpty();
    }

    @Test
    void offersTheRulesToStartWithTogetherUntilTheUserDecidedAboutEach()
    {
        AgentRuleService rules = service(SAVED);
        assertThat(rules.starters()).extracting(AgentRuleView::id).containsExactly(ANSWER_REVIEWERS, HAND_OFF_CHORES, RERUN_CHECKS);
        assertThat(rules.list()).filteredOn(AgentRuleView::starter).isEqualTo(rules.starters());

        // One prepares for the user's click, one acts by itself, and the one they leave off goes on counting. Then it asks nothing for a day.
        AgentRuleView preparing = view(rules.turnOn(ANSWER_REVIEWERS, RuleAsk.Step.TURN_ON, 0), ANSWER_REVIEWERS);
        assertThat(preparing.on()).isTrue();
        assertThat(preparing.acts()).isFalse();
        assertThat(rules.starters()).isEmpty();
        assertThat(service(LATER).starters()).extracting(AgentRuleView::id).containsExactly(HAND_OFF_CHORES, RERUN_CHECKS);
        assertThat(view(service(LATER).turnOn(RERUN_CHECKS, RuleAsk.Step.TURN_ON, 0), RERUN_CHECKS).acts()).isTrue();
        assertThat(view(service(LATER).notNow(HAND_OFF_CHORES), HAND_OFF_CHORES).on()).isFalse();
        assertThat(service(LATER.plus(Duration.ofDays(30))).starters()).isEmpty();
    }

    @Test
    void offersNoRuleTheUserRemovedOrSetBefore()
    {
        AgentRuleService rules = service(SAVED);
        rules.list();
        rules.remove(ANSWER_REVIEWERS);
        rules.watch(HAND_OFF_CHORES);
        assertThat(service(LATER).starters()).extracting(AgentRuleView::id).containsExactly(RERUN_CHECKS);
    }

    @Test
    void aNewShippedTextReplacesTheSavedOneAsAnEditWouldButItsNewNameSwitchesNothingOff()
            throws Exception
    {
        String shipped = BuiltInRules.current(ImmutableList.of(), SAVED).stream().filter(rule -> rule.id().equals(MERGE_WHEN_READY)).findFirst().orElseThrow().text();
        store.put("agent.rules", mapper.writeValueAsString(ImmutableList.of(
                new AgentRule(MERGE_WHEN_READY, shipped.replace("Merge your pull request", "Merge it"), AgentRule.Mode.AUTO, false, SAVED, Optional.empty(), 4, 0))));
        AgentRuleView merge = view(service(LATER).list(), MERGE_WHEN_READY);
        assertThat(merge.text()).isEqualTo(shipped);
        // Like the user's own edit, new words keep the record and take back the leave to act, which the user then gives again.
        assertThat(merge.on()).isFalse();
        assertThat(merge.version()).isEqualTo(5);
        assertThat(merge.recordSince()).isEqualTo(SAVED);

        store.put("agent.rules", mapper.writeValueAsString(ImmutableList.of(
                new AgentRule(MERGE_WHEN_READY, shipped.replace("Merge approved pull requests", "Merge when ready"), AgentRule.Mode.AUTO, false, SAVED, Optional.empty(), 4, 0))));
        AgentRuleView renamed = view(service(LATER).list(), MERGE_WHEN_READY);
        assertThat(renamed.rule().name()).isEqualTo("Merge approved pull requests");
        assertThat(renamed.acts()).isTrue();
        assertThat(renamed.version()).isEqualTo(4);
    }

    @Test
    void readsWhatEarlierVersionsSaved()
            throws Exception
    {
        String text = mapper.writeValueAsString(STORAGE_REVIEW);
        store.put("agent.rules", """
                [{"id":"rule-1","text":%s,"mode":"AUTO","paused":false,"recordSince":"2026-11-03T08:00:00Z","keptObserving":null,"version":3},
                {"id":"rule-2","text":%s,"mode":"SUGGEST","paused":true,"recordSince":"2026-11-03T08:00:00Z","keptObserving":"2026-11-04T08:00:00Z","version":1}]
                """.formatted(text, text));
        AgentRuleService rules = service(LATER);
        assertThat(view(rules.list(), "rule-1").acts()).isTrue();
        // One the user had paused is off their list now.
        assertThat(view(rules.list(), "rule-2")).satisfies(view -> {
            assertThat(view.removed()).isTrue();
            assertThat(view.since()).isEqualTo("2026-11-04T08:00:00Z");
        });
    }

    @Test
    void leavesOutARuleOnlyANewerVersionKnowsAndKeepsItSaved()
            throws Exception
    {
        store.put("agent.rules", """
                [{"id":"builtin-newer","text":%s,"mode":"AUTO","paused":false,"recordSince":"2026-11-03T08:00:00Z","keptObserving":null,"version":3,"notNow":0}]
                """.formatted(mapper.writeValueAsString(STORAGE_REVIEW.replace("pull-request-updated", "release-published"))));
        AgentRuleService rules = service(LATER);

        assertThat(rules.list()).hasSize(7).allMatch(AgentRuleView::builtIn);
        assertThat(view(rules.turnOn(MERGE_WHEN_READY, RuleAsk.Step.TURN_ON, 0), MERGE_WHEN_READY).acts()).isTrue();
        assertThat(store.get("agent.rules").orElseThrow()).containsOnlyOnce("builtin-newer").contains("release-published");
    }

    @Test
    void aFixRuleThatWasOnBeforeItCouldPushGoesOnWaitingForTheUsersClick()
            throws Exception
    {
        String shipped = BuiltInRules.current(ImmutableList.of(), SAVED).stream().filter(rule -> rule.id().equals(HAND_OFF_CHORES)).findFirst().orElseThrow().text();
        store.put("agent.rules", """
                [{"id":"%s","text":%s,"mode":"AUTO","paused":false,"recordSince":"2026-11-03T08:00:00Z","keptObserving":null,"version":3}]
                """.formatted(HAND_OFF_CHORES, mapper.writeValueAsString(shipped)));
        AgentRuleService rules = service(LATER);
        assertThat(view(rules.list(), HAND_OFF_CHORES).mode()).isEqualTo(AgentRule.Mode.SUGGEST);
        assertThat(rules.authorization(HAND_OFF_CHORES, 3)).isEmpty();

        // Once the user hands it the push too, that stays, and an Undo brings it back as far as it went.
        rules.turnOn(HAND_OFF_CHORES, RuleAsk.Step.PUSH, 3);
        assertThat(service(LATER).authorization(HAND_OFF_CHORES, 4)).isPresent();
        rules.watch(HAND_OFF_CHORES);
        rules.turnOn(HAND_OFF_CHORES, RuleAsk.Step.PUSH, 5);
        assertThat(service(LATER).authorization(HAND_OFF_CHORES, 6)).isPresent();
    }

    @Test
    void aChangedHeaderStartsANewRecordThatOnlyWatches()
    {
        AgentRuleService rules = service(SAVED);
        AgentRuleView rule = rules.add(STORAGE_REVIEW.replace("pull-request-updated", "review-requested")).getFirst();
        assertThat(rules.turnOn(rule.id(), RuleAsk.Step.TURN_ON, rule.version()).getFirst().mode()).isEqualTo(AgentRule.Mode.SUGGEST);

        AgentRuleView narrowed = service(LATER).update(rule.id(), STORAGE_REVIEW.replace("pull-request-updated", "review-requested").replace(", docs/storage.md", "")).getFirst();
        assertThat(narrowed.on()).isFalse();
        assertThat(narrowed.recordSince()).isEqualTo(LATER);
    }

    @Test
    void refusesWhatIsNotARuleAndWhatItCannotDo()
    {
        AgentRuleService rules = service(SAVED);
        AgentRuleView backport = rules.add("""
                ---
                name: Backport fixes
                when: pull-request-merged
                does: backport
                agrees-when: opened-backport
                ---
                Prepare the backport.
                """).getFirst();

        assertThat(backport.able()).isFalse();
        assertThatThrownBy(() -> rules.turnOn(backport.id(), RuleAsk.Step.TURN_ON, backport.version()))
                .isInstanceOf(IllegalArgumentException.class).hasMessageContaining("cannot do this rule's job");
        assertThatThrownBy(() -> rules.add(STORAGE_REVIEW.replace("does: review", "does: merge")))
                .isInstanceOf(IllegalArgumentException.class).hasMessageContaining("not merge");
        assertThatThrownBy(() -> rules.update(backport.id(), "not a rule")).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> rules.watch("missing")).isInstanceOf(IllegalArgumentException.class).hasMessageContaining("Unknown rule");
    }

    @Test
    void theFirstOpenCaseEndsTheCount()
    {
        // The rules began two days before what follows.
        service(SAVED).list();
        AgentRuleService rules = service(LATER);
        byHand(MERGE_WHEN_READY, 0, 2, AGREED);
        byHand(MERGE_WHEN_READY, 2, 1, DISAGREED);
        byHand(MERGE_WHEN_READY, 3, 3, AGREED);
        byHand(MERGE_WHEN_READY, 6, 1, PENDING);
        byHand(MERGE_WHEN_READY, 7, 4, AGREED);
        assertThat(view(rules.list(), MERGE_WHEN_READY).inRow()).isEqualTo(3);
        assertThat(rules.asks()).isEmpty();

        // Answered with a yes, it joins the row it stood in; with a no, the row starts after it.
        byHand(MERGE_WHEN_READY, 6, 1, AGREED);
        assertThat(view(rules.list(), MERGE_WHEN_READY).inRow()).isEqualTo(8);
        byHand(MERGE_WHEN_READY, 6, 1, DISAGREED);
        assertThat(view(rules.list(), MERGE_WHEN_READY).inRow()).isEqualTo(4);
    }

    @Test
    void asksAfterFiveInARowOrTenForReviewsAndAYesTurnsTheRuleOn()
    {
        // The rules began two days before what follows.
        service(SAVED).list();
        AgentRuleService rules = service(LATER);
        byHand(MERGE_WHEN_READY, 0, 4, AGREED);
        byHand(PREPARE_REVIEWS, 0, 9, AGREED);
        assertThat(rules.asks()).isEmpty();

        byHand(PREPARE_REVIEWS, 9, 1, AGREED);
        assertThat(rules.asks()).singleElement().satisfies(ask -> {
            assertThat(ask.rule().id()).isEqualTo(PREPARE_REVIEWS);
            assertThat(ask.step()).isEqualTo(RuleAsk.Step.TURN_ON);
            assertThat(ask.cases()).hasSize(10);
            assertThat(ask.cases().getFirst().subject()).isEqualTo("acme/warehouse#10");
        });
        // The row that was long enough first is asked about first, however long the others grew since.
        byHand(MERGE_WHEN_READY, 4, 1, AGREED);
        assertThat(rules.asks()).extracting(ask -> ask.rule().id()).containsExactly(MERGE_WHEN_READY, PREPARE_REVIEWS);

        AgentRuleView merge = view(rules.turnOn(MERGE_WHEN_READY, RuleAsk.Step.TURN_ON, rules.asks().getFirst().rule().version()), MERGE_WHEN_READY);
        assertThat(merge.acts()).isTrue();
        assertThat(merge.inRow()).isZero();
        // One question a day, whichever rule the last one was about.
        assertThat(service(LATER.plus(Duration.ofHours(23))).asks()).isEmpty();
        assertThat(service(LATER.plus(Duration.ofHours(25))).asks()).extracting(ask -> ask.rule().id()).containsExactly(PREPARE_REVIEWS);
    }

    @Test
    void notNowCountsFromZeroAndTheSecondOneRemovesTheRule()
    {
        // The rules began two days before what follows.
        service(SAVED).list();
        AgentRuleService rules = service(LATER);
        byHand(HAND_OFF_CHORES, 0, 6, AGREED);
        assertThat(view(rules.notNow(HAND_OFF_CHORES), HAND_OFF_CHORES)).satisfies(view -> {
            assertThat(view.removed()).isFalse();
            assertThat(view.inRow()).isZero();
        });

        Instant week = LATER.plus(Duration.ofDays(7));
        byHandAt(HAND_OFF_CHORES, LATER.plusSeconds(60), 5);
        AgentRuleService next = service(week);
        assertThat(next.asks()).extracting(ask -> ask.rule().id()).containsExactly(HAND_OFF_CHORES);
        assertThat(view(next.notNow(HAND_OFF_CHORES), HAND_OFF_CHORES)).satisfies(view -> {
            assertThat(view.removed()).isTrue();
            assertThat(view.saidNo()).isTrue();
        });

        // Off the list it is not asked about, however often the user does it, until they bring it back, which counts from zero.
        byHandAt(HAND_OFF_CHORES, week.plusSeconds(60), 5);
        AgentRuleService last = service(week.plus(Duration.ofDays(7)));
        assertThat(last.asks()).isEmpty();
        assertThat(view(last.watch(HAND_OFF_CHORES), HAND_OFF_CHORES)).satisfies(view -> {
            assertThat(view.removed()).isFalse();
            assertThat(view.inRow()).isZero();
        });
        byHandAt(HAND_OFF_CHORES, week.plus(Duration.ofDays(8)), 5);
        AgentRuleService again = service(week.plus(Duration.ofDays(10)));
        assertThat(view(again.notNow(HAND_OFF_CHORES), HAND_OFF_CHORES).removed()).isFalse();
    }

    @Test
    void asksToPushFixesByItselfOnceTenInARowWentOutAsTheyWere()
    {
        // The rules began two days before what follows.
        service(SAVED).list();
        AgentRuleService rules = service(SAVED.plusSeconds(1));
        AgentRuleView on = view(rules.turnOn(HAND_OFF_CHORES, RuleAsk.Step.TURN_ON, 0), HAND_OFF_CHORES);
        assertThat(on.mode()).isEqualTo(AgentRule.Mode.SUGGEST);

        prepared(HAND_OFF_CHORES, 10, 1, DISAGREED);
        prepared(HAND_OFF_CHORES, 11, 9, AGREED);
        // What nobody could use, and what the user did by hand, say nothing about its fixes. Neither does what another rule prepares.
        runs.save(RuleRun.suggested(HAND_OFF_CHORES, "pr:90:chore:conflict:0", "acme/warehouse#90", "Change 90", SAVED.plusSeconds(30)).skip("The branch changed since"));
        byHand(HAND_OFF_CHORES, 40, 5, AGREED);
        prepared(ANSWER_REVIEWERS, 10, 10, AGREED);
        AgentRuleService later = service(LATER);
        assertThat(view(later.list(), HAND_OFF_CHORES).inRow()).isEqualTo(9);
        assertThat(later.asks()).isEmpty();

        prepared(HAND_OFF_CHORES, 20, 1, AGREED);
        assertThat(later.asks()).singleElement().satisfies(ask -> {
            assertThat(ask.rule().id()).isEqualTo(HAND_OFF_CHORES);
            assertThat(ask.step()).isEqualTo(RuleAsk.Step.PUSH);
            assertThat(ask.cases()).hasSize(10);
        });
        AgentRuleView pushes = view(later.turnOn(HAND_OFF_CHORES, RuleAsk.Step.PUSH, on.version()), HAND_OFF_CHORES);
        assertThat(pushes.acts()).isTrue();
        assertThat(later.authorization(HAND_OFF_CHORES, pushes.version())).isPresent();
        assertThatThrownBy(() -> later.turnOn(PREPARE_REVIEWS, RuleAsk.Step.PUSH, 0)).isInstanceOf(IllegalArgumentException.class).hasMessageContaining("nothing to send");
    }

    @Test
    void asksToSendAnswersByItselfOnceFiveInARowWentOutAsTheyWere()
    {
        service(SAVED).list();
        AgentRuleView on = view(service(SAVED.plusSeconds(1)).turnOn(ANSWER_REVIEWERS, RuleAsk.Step.TURN_ON, 0), ANSWER_REVIEWERS);
        assertThat(on.mode()).isEqualTo(AgentRule.Mode.SUGGEST);
        assertThat(on.needed()).isEqualTo(5);
        prepared(ANSWER_REVIEWERS, 10, 1, EDITED);
        prepared(ANSWER_REVIEWERS, 11, 4, AGREED);
        AgentRuleService later = service(LATER);
        assertThat(later.asks()).isEmpty();

        prepared(ANSWER_REVIEWERS, 15, 1, AGREED);
        assertThat(later.asks()).singleElement().satisfies(ask -> {
            assertThat(ask.rule().id()).isEqualTo(ANSWER_REVIEWERS);
            assertThat(ask.step()).isEqualTo(RuleAsk.Step.PUSH);
            assertThat(ask.cases()).hasSize(5);
        });
        AgentRuleView sends = view(later.turnOn(ANSWER_REVIEWERS, RuleAsk.Step.PUSH, on.version()), ANSWER_REVIEWERS);
        assertThat(sends.acts()).isTrue();
        assertThat(later.authorization(ANSWER_REVIEWERS, sends.version())).isPresent();
        assertThat(service(LATER.plus(Duration.ofDays(2))).asks()).isEmpty();
    }

    @Test
    void twoNotNowsLeaveARulePreparingFixesAndEndTheQuestions()
    {
        // The rules began two days before what follows.
        service(SAVED).list();
        service(SAVED.plusSeconds(1)).turnOn(HAND_OFF_CHORES, RuleAsk.Step.TURN_ON, 0);
        prepared(HAND_OFF_CHORES, 10, 10, AGREED);
        assertThat(view(service(SAVED.plusSeconds(60)).notNow(HAND_OFF_CHORES), HAND_OFF_CHORES).mode()).isEqualTo(AgentRule.Mode.SUGGEST);
        prepared(HAND_OFF_CHORES, 100, 10, AGREED);
        assertThat(service(LATER).asks()).extracting(RuleAsk::step).containsExactly(RuleAsk.Step.PUSH);

        AgentRuleView kept = view(service(LATER).notNow(HAND_OFF_CHORES), HAND_OFF_CHORES);
        assertThat(kept.mode()).isEqualTo(AgentRule.Mode.SUGGEST);
        assertThat(kept.removed()).isFalse();
        prepared(HAND_OFF_CHORES, (int) Duration.ofDays(3).toSeconds(), 10, AGREED);
        assertThat(service(LATER.plus(Duration.ofDays(5))).asks()).isEmpty();
    }

    @Test
    void stopsARuleOnceTheUserDidNotUseTwoInARowUntilTheySayItGoesOn()
    {
        // The rules began two days before what follows.
        service(SAVED).list();
        AgentRuleService rules = service(SAVED.plusSeconds(1));
        AgentRuleView on = view(rules.turnOn(HAND_OFF_CHORES, RuleAsk.Step.TURN_ON, 0), HAND_OFF_CHORES);
        // One they changed first they did use, one that waits says nothing yet, and what they do by hand is no word about its work.
        prepared(HAND_OFF_CHORES, 10, 1, DISAGREED);
        prepared(HAND_OFF_CHORES, 11, 1, EDITED);
        prepared(HAND_OFF_CHORES, 12, 1, DISAGREED);
        prepared(HAND_OFF_CHORES, 13, 1, PENDING);
        byHand(HAND_OFF_CHORES, 40, 2, DISAGREED);
        assertThat(view(rules.list(), HAND_OFF_CHORES).on()).isTrue();
        assertThat(rules.asks()).isEmpty();

        // It asks at once, also on a day on which the user decided about a rule.
        prepared(HAND_OFF_CHORES, 14, 1, DISAGREED);
        assertThat(rules.asks()).singleElement().satisfies(ask -> {
            assertThat(ask.step()).isEqualTo(RuleAsk.Step.KEEP);
            assertThat(ask.cases()).extracting(RuleRun::subject).containsExactly("acme/warehouse#14", "acme/warehouse#12");
            assertThat(ask.rule().stopped()).isTrue();
            assertThat(ask.rule().on()).isFalse();
            assertThat(ask.rule().mode()).isEqualTo(AgentRule.Mode.SUGGEST);
        });

        AgentRuleService later = service(LATER);
        assertThatThrownBy(() -> later.turnOn(ANSWER_REVIEWERS, RuleAsk.Step.KEEP, 0)).isInstanceOf(IllegalArgumentException.class).hasMessageContaining("is off");
        AgentRuleView kept = view(later.turnOn(HAND_OFF_CHORES, RuleAsk.Step.KEEP, on.version()), HAND_OFF_CHORES);
        assertThat(kept.on()).isTrue();
        assertThat(kept.mode()).isEqualTo(AgentRule.Mode.SUGGEST);
        assertThat(later.asks()).isEmpty();
    }

    @Test
    void aRuleThatPushesFixesMayNotWhileItIsStopped()
    {
        service(SAVED).list();
        AgentRuleService rules = service(SAVED.plusSeconds(1));
        AgentRuleView pushes = view(rules.turnOn(HAND_OFF_CHORES, RuleAsk.Step.PUSH, 0), HAND_OFF_CHORES);
        RuleAuthorization leave = rules.authorization(HAND_OFF_CHORES, pushes.version()).orElseThrow();
        for (int second = 10; second < 12; second++) {
            assertThat(rules.authorization(HAND_OFF_CHORES, pushes.version())).isPresent();
            // Its tests failed, so it came to the user after all.
            runs.save(RuleRun.automatic(leave, "pr:" + second + ":rule:1:chore:failing:0", "acme/warehouse#" + second, "Change " + second, SAVED.plusSeconds(second))
                    .started("fix:task:" + second).finished(RuleRun.Outcome.STARTED).decide(DISAGREED));
        }
        assertThat(rules.authorization(HAND_OFF_CHORES, pushes.version())).isEmpty();
        assertThat(view(rules.list(), HAND_OFF_CHORES).acts()).isFalse();

        AgentRuleView kept = view(service(LATER).turnOn(HAND_OFF_CHORES, RuleAsk.Step.KEEP, pushes.version()), HAND_OFF_CHORES);
        assertThat(kept.acts()).isTrue();
        assertThat(service(LATER).authorization(HAND_OFF_CHORES, kept.version())).isPresent();
    }

    @Test
    void talliesWhatEachRuleDidAndNamesTheOneBehindAMessage()
    {
        AgentRuleService rules = service(LATER);
        rules.list();
        RuleRun answers = RuleRun.suggested(ANSWER_REVIEWERS, "pr:30:comments:1", "acme/warehouse#30", "Change 30", LATER).because("2 comments by riley");
        runs.save(answers.started("answers:task-30:1"));
        runs.sent(answers, "review-fix:held:prepare:1");
        runs.save(answers.skip("You pushed your own change"));
        runs.save(RuleRun.suggested(ANSWER_REVIEWERS, "pr:30:comments:2", "acme/warehouse#30", "Change 30", LATER.plusSeconds(60)).started("answers:task-30:2"));
        runs.save(RuleRun.suggested(ANSWER_REVIEWERS, "pr:31:comments:3", "acme/warehouse#31", "Change 31", LATER.plusSeconds(120)).skip("Daily limit"));
        runs.save(RuleRun.suggested(HAND_OFF_CHORES, "pr:32:chore:failing:0", "acme/warehouse#32", "Change 32", LATER.plusSeconds(180)).started("fix:task-32:4"));

        assertThat(rules.tallies(LATER)).containsExactly(new RuleTally(ANSWER_REVIEWERS, 2, 1, LATER.plusSeconds(60)),
                new RuleTally(HAND_OFF_CHORES, 1, 1, LATER.plusSeconds(180)));
        assertThat(rules.tallies(LATER.plusSeconds(120))).extracting(RuleTally::ruleId).containsExactly(HAND_OFF_CHORES);

        // Also once the rule is gone from the list.
        rules.remove(ANSWER_REVIEWERS);
        assertThat(rules.source("review-fix:held:prepare:1"))
                .contains(new RuleSource("Answer your reviewers", RuleDefinition.Event.REVIEWER_COMMENTED, answers.skip("You pushed your own change")));
        assertThat(rules.source("development:1")).isEmpty();
    }

    @Test
    void turningARuleOffCountsFromZero()
    {
        // The rules began two days before what follows.
        service(SAVED).list();
        AgentRuleService rules = service(LATER);
        byHand(PREPARE_REVIEWS, 0, 10, AGREED);
        rules.turnOn(PREPARE_REVIEWS, RuleAsk.Step.TURN_ON, 0);
        runs.save(RuleRun.suggested(PREPARE_REVIEWS, "pr:30:requested:0", "acme/warehouse#30", "Change 30", LATER.plusSeconds(60)).started("review:review-1"));

        AgentRuleView off = view(service(LATER.plus(Duration.ofDays(1))).watch(PREPARE_REVIEWS), PREPARE_REVIEWS);
        assertThat(off.on()).isFalse();
        assertThat(off.inRow()).isZero();
        assertThat(off.since()).isEqualTo(LATER.plus(Duration.ofDays(1)));
    }

    @Test
    void dismissingASuggestionDisagreesWithItOnce()
    {
        AgentRuleService rules = service(SAVED);
        String id = rules.add(STORAGE_REVIEW).getFirst().id();
        runs.save(RuleRun.suggested(id, "pr:7:head:1", "acme/warehouse#7", "Fix the flaky test", SAVED.plusSeconds(60)).started("review:review-1"));
        runs.save(RuleRun.observed(id, "pr:8:head:1", "acme/warehouse#8", "Add a cache", SAVED.plusSeconds(60)));

        rules.dismiss(id, "pr:7:head:1");
        assertThat(rules.record(id)).filteredOn(RuleRun::suggestion).singleElement().extracting(RuleRun::verdict).isEqualTo(DISAGREED);
        assertThatThrownBy(() -> rules.dismiss(id, "pr:7:head:1")).isInstanceOf(IllegalArgumentException.class).hasMessageContaining("waiting for you");
        assertThatThrownBy(() -> rules.dismiss(id, "pr:8:head:1")).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> rules.dismiss(id, "pr:9:head:1")).isInstanceOf(IllegalArgumentException.class).hasMessageContaining("Unknown run");
    }

    @Test
    void savingARuleChangesTheRevision()
    {
        AgentRuleService rules = service(SAVED);
        // The first read saves the shipped rules.
        rules.list();
        long before = rules.revision();
        String id = rules.add(STORAGE_REVIEW).getFirst().id();
        rules.remove(id);
        assertThat(rules.revision()).isEqualTo(before + 2);
    }

    @Test
    void keepsAtMostFiftyRules()
    {
        AgentRuleService rules = service(SAVED);
        for (int i = 0; i < 50; i++) {
            rules.add(STORAGE_REVIEW);
        }
        assertThatThrownBy(() -> rules.add(STORAGE_REVIEW)).isInstanceOf(IllegalArgumentException.class).hasMessageContaining("At most 50 rules");
        // One that was removed makes room, and keeps its record.
        rules.remove(rules.list().getFirst().id());
        rules.add(STORAGE_REVIEW);
    }

    private static AgentRuleView view(List<AgentRuleView> rules, String id)
    {
        return rules.stream().filter(view -> view.id().equals(id)).findFirst().orElseThrow();
    }

    /** Saves {@code count} times the user did or did not do the rule's job by hand, a second apart, from {@code fromSecond} seconds after the rules began. */
    private void byHand(String id, int fromSecond, int count, RuleRun.Verdict verdict)
    {
        for (int second = fromSecond + 1; second <= fromSecond + count; second++) {
            runs.save(RuleRun.observed(id, "pr:" + second + ":head:1", "acme/warehouse#" + second, "Change " + second, SAVED.plusSeconds(second)).decide(verdict));
        }
    }

    /** Saves {@code count} times the user used or did not use what the rule prepared, a second apart, from {@code fromSecond} seconds after the rules began. */
    private void prepared(String id, int fromSecond, int count, RuleRun.Verdict verdict)
    {
        for (int second = fromSecond; second < fromSecond + count; second++) {
            runs.save(RuleRun.suggested(id, "pr:" + second + ":chore:failing:0", "acme/warehouse#" + second, "Change " + second, SAVED.plusSeconds(second))
                    .started("fix:task:" + second).decide(verdict));
        }
    }

    private void byHandAt(String id, Instant from, int count)
    {
        for (int i = 0; i < count; i++) {
            Instant at = from.plusSeconds(i);
            runs.save(RuleRun.observed(id, "pr:" + at.getEpochSecond() + ":head:1", "acme/warehouse#" + at.getEpochSecond(), "Change", at).decide(AGREED));
        }
    }

    private AgentRuleService service(Instant now)
    {
        return new AgentRuleService(store, runs, mapper, Clock.fixed(now, ZoneOffset.UTC));
    }
}
