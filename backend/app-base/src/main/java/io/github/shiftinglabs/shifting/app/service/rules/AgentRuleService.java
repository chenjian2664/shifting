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

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.google.common.collect.ImmutableList;
import io.github.shiftinglabs.shifting.agent.spi.ProviderApprovalScope;
import io.github.shiftinglabs.shifting.core.domain.PullRequest;
import io.github.shiftinglabs.shifting.core.domain.RuleAuthorization;
import io.github.shiftinglabs.shifting.core.domain.RuleRun;
import io.github.shiftinglabs.shifting.core.store.AppSettingsStore;
import io.github.shiftinglabs.shifting.core.store.RuleRunStore;
import org.springframework.stereotype.Service;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicLong;
import java.util.function.UnaryOperator;
import java.util.stream.Stream;

import static com.google.common.base.Preconditions.checkArgument;
import static com.google.common.base.Preconditions.checkState;
import static com.google.common.collect.ImmutableList.toImmutableList;
import static com.google.common.collect.ImmutableSet.toImmutableSet;
import static io.github.shiftinglabs.shifting.core.domain.Checks.checkText;
import static io.github.shiftinglabs.shifting.core.domain.RuleRun.Verdict.AGREED;
import static io.github.shiftinglabs.shifting.core.domain.RuleRun.Verdict.DISAGREED;
import static java.util.Objects.requireNonNull;
import static java.util.stream.Collectors.groupingBy;

/** The user's rules and the ones that came with Shifting, kept like skills as one app setting, and their records. */
@Service
public class AgentRuleService
{
    private static final String SETTINGS_KEY = "agent.rules";
    private static final TypeReference<List<AgentRule>> RULE_LIST = new TypeReference<>() {};
    private static final int MAXIMUM_RULES = 50;
    private static final Duration BETWEEN_ASKS = Duration.ofDays(1);

    private final AppSettingsStore store;
    private final RuleRunStore runs;
    private final ObjectMapper mapper;
    private final Clock clock;
    private final AtomicLong revision = new AtomicLong();

    public AgentRuleService(AppSettingsStore store, RuleRunStore runs, ObjectMapper mapper, Clock clock)
    {
        this.store = requireNonNull(store, "store is null");
        this.runs = requireNonNull(runs, "runs is null");
        this.mapper = requireNonNull(mapper, "mapper is null");
        this.clock = requireNonNull(clock, "clock is null");
    }

    /** The user's own rules and the ones they decided about as they were saved, then the built-in ones, then what Shifting found in the records of these. */
    public synchronized List<AgentRuleView> list()
    {
        return views(saved());
    }

    /** The rules with a record of their own, which are all but the ones only found so far. */
    public synchronized List<AgentRuleView> kept()
    {
        return count(saved()).kept().stream().map(AgentRuleView::of).collect(toImmutableList());
    }

    /** Every run of the rule, newest first. History survives edits and removal; a count starts where the user last decided about the rule. */
    public synchronized List<RuleRun> record(String id)
    {
        checkText(id, "id");
        return (FoundRules.is(id) ? found(id, saved()) : Optional.<CountedRule>empty()).map(CountedRule::record).orElseGet(() -> runs.findByRule(id));
    }

    /** What the rule did and what it watched, newest first, with what left its record. */
    public List<RuleRun> history(String id)
    {
        List<RuleRun> record = record(id);
        Set<String> known = record.stream().map(RuleRun::key).collect(toImmutableSet());
        Stream<RuleRun> left = runs.acted(Instant.EPOCH).stream().filter(run -> run.ruleId().equals(id) && !known.contains(run.key()));
        return Stream.concat(record.stream(), left).collect(toImmutableList());
    }

    /** How much each rule did since then, the busiest first; one that did nothing is left out. */
    public List<RuleTally> tallies(Instant since)
    {
        return runs.acted(since).stream().collect(groupingBy(RuleRun::ruleId)).entrySet().stream()
                // A run's key begins with what it is about, such as "pr:12:".
                .map(rule -> new RuleTally(rule.getKey(), rule.getValue().size(),
                        (int) rule.getValue().stream().map(run -> run.key().split(":", 3)).map(key -> key[0] + ":" + key[1]).distinct().count(),
                        rule.getValue().getFirst().occurredAt()))
                .sorted(Comparator.comparingInt(RuleTally::times).reversed().thenComparing(RuleTally::ruleId))
                .collect(toImmutableList());
    }

    /** The rule that sent a task the message with this idempotency key. */
    public Optional<RuleSource> source(String turnKey)
    {
        return runs.findByTurn(turnKey).flatMap(run -> kept(run.ruleId()).map(rule -> new RuleSource(rule.name(), rule.event(), run)));
    }

    /** What a saved rule says, also after it was removed. */
    private synchronized Optional<RuleDefinition> kept(String id)
    {
        return saved().stream().filter(rule -> rule.id().equals(id)).findFirst().map(rule -> RuleText.parse(rule.text()));
    }

    public List<RuleRun> recentRuns()
    {
        return runs.recent();
    }

    public List<RuleRun> pendingRuns()
    {
        return runs.pendingAutomatic();
    }

    /** What a rule that reruns checks by itself has made of the ones that failed on the pull request's last push, once it took them. */
    public synchronized Optional<RuleRun> rerun(PullRequest pr)
    {
        return saved().stream()
                .filter(rule -> rule.mode() == AgentRule.Mode.AUTO && !rule.removed() && RuleText.parse(rule.text()).action() == RuleDefinition.Action.RERUN)
                .flatMap(rule -> runs.find(rule.id(), rerunKey(pr, rule.version())).stream())
                .findFirst();
    }

    /** Failed checks as an event of their pull request: known by the push, so a push is run again once, however often it fails. */
    public static String failedPush(PullRequest pr)
    {
        return "checks:" + Optional.ofNullable(pr.headPushedAt()).map(Instant::getEpochSecond).orElse(0L);
    }

    public static String rerunKey(PullRequest pr, long version)
    {
        return automaticKey("pr:" + pr.id() + ":" + failedPush(pr), version);
    }

    /** The key of a run by a rule that acts by itself: turned on again, it judges the event anew. */
    public static String automaticKey(String event, long version)
    {
        String[] parts = event.split(":", 3);
        return parts[0] + ":" + parts[1] + ":rule:" + version + ":" + parts[2];
    }

    /** The rules to be on from the first day that the user has not decided about, as someone who skipped the setup or began before there were any. */
    public synchronized List<AgentRuleView> starters()
    {
        List<AgentRule> rules = saved();
        Set<String> undecided = rules.stream().filter(rule -> BuiltInRules.starter(rule.id()) && rule.undecided()).map(AgentRule::id).collect(toImmutableSet());
        return undecided.isEmpty() || askedLately(rules, clock.instant()) ? ImmutableList.of()
                : views(rules).stream().filter(rule -> undecided.contains(rule.id())).collect(toImmutableList());
    }

    /** Whether the user decided about a rule in the last day, in which Shifting asks for nothing more. */
    private static boolean askedLately(List<AgentRule> rules, Instant now)
    {
        return rules.stream().flatMap(rule -> rule.decidedAt().stream()).anyMatch(at -> at.isAfter(now.minus(BETWEEN_ASKS)));
    }

    /**
     * What to ask the user about what they do by hand and what they make of prepared work, the one that waits longest first. Before these, on
     * any day, come the rules that stopped, since their work stands still.
     */
    public synchronized List<RuleAsk> asks()
    {
        Instant now = clock.instant();
        List<AgentRule> rules = saved();
        List<CountedRule> counted = count(rules).all().collect(toImmutableList());
        Stream<RuleAsk> stopped = counted.stream().filter(rule -> !rule.unused().isEmpty())
                .map(rule -> new RuleAsk(AgentRuleView.of(rule), RuleAsk.Step.KEEP, rule.unused()));
        Stream<RuleAsk> further = counted.stream().flatMap(rule -> next(rule.rule()).map(step -> new RuleAsk(AgentRuleView.of(rule), step, rule.inRow())).stream())
                .filter(ask -> ask.rule().inRow() >= ask.rule().needed())
                .sorted(Comparator.comparing(ask -> RuleCount.reached(ask.cases(), ask.rule().needed())));
        return (askedLately(rules, now) ? stopped : Stream.concat(stopped, further)).collect(toImmutableList());
    }

    /** What a yes to the next question about the rule would do; empty where there is nothing more to hand over. */
    private static Optional<RuleAsk.Step> next(AgentRule rule)
    {
        RuleDefinition definition = RuleText.parse(rule.text());
        return rule.removed() ? Optional.empty() : switch (rule.mode()) {
            case OBSERVE -> definition.whenOn().map(_ -> RuleAsk.Step.TURN_ON);
            case SUGGEST -> definition.sends() && !rule.askedEnough() ? Optional.of(RuleAsk.Step.PUSH) : Optional.empty();
            case AUTO -> Optional.empty();
        };
    }

    /** The user has the rule do its job from now on, also send what it prepares, or go on after it stopped, as the version they looked at says it. */
    public synchronized List<AgentRuleView> turnOn(String id, RuleAsk.Step step, long expectedVersion)
    {
        return replace(id, rule -> {
            checkArgument(rule.version() == expectedVersion, "The rule changed; look at what it does now before you turn it on");
            RuleDefinition definition = RuleText.parse(rule.text());
            return rule.set(switch (step) {
                case TURN_ON -> definition.whenOn().orElseThrow(() -> new IllegalArgumentException("Shifting cannot do this rule's job yet"));
                case PUSH -> {
                    checkArgument(definition.sends(), "This rule prepares nothing to send");
                    yield AgentRule.Mode.AUTO;
                }
                case KEEP -> {
                    checkArgument(rule.mode() != AgentRule.Mode.OBSERVE, "This rule is off");
                    yield rule.mode();
                }
            }, clock.instant());
        });
    }

    /** The user does the rule's job by hand again, and Shifting counts it from zero; this also brings back a removed rule. */
    public synchronized List<AgentRuleView> watch(String id)
    {
        return replace(id, rule -> rule.set(AgentRule.Mode.OBSERVE, clock.instant()));
    }

    /** The user answered a question about the rule with Not now. */
    public synchronized List<AgentRuleView> notNow(String id)
    {
        return replace(id, rule -> rule.declined(clock.instant()));
    }

    /** The current authorization, checked immediately before an action accepts the rule's scope. One that stopped has none. */
    public synchronized Optional<RuleAuthorization> authorization(String id, long expectedVersion)
    {
        return saved().stream().filter(rule -> rule.id().equals(id) && rule.version() == expectedVersion && rule.mode() == AgentRule.Mode.AUTO && !rule.removed())
                .filter(rule -> RuleCount.unused(rule, runs.findByRule(id)).isEmpty())
                .map(rule -> new RuleAuthorization(rule.id(), RuleText.parse(rule.text()).name(), rule.version())).findFirst();
    }

    /** Only typed provider facts participate; a command's text and model-written explanations cannot grant access. */
    public synchronized Optional<RuleAuthorization> authorizePermission(ProviderApprovalScope scope, String taskRepository)
    {
        String repository = scope.repository().orElse(taskRepository);
        return saved().stream()
                .filter(rule -> rule.mode() == AgentRule.Mode.AUTO && !rule.removed())
                .filter(rule -> {
                    RuleDefinition definition = RuleText.parse(rule.text());
                    return definition.event() == RuleDefinition.Event.PERMISSION_REQUESTED && definition.action() == RuleDefinition.Action.ALLOW
                            && definition.operations().contains(scope.operation().key()) && definition.hosts().containsAll(scope.hosts())
                            && (definition.repositories().isEmpty() || definition.repositories().contains(repository));
                })
                .map(rule -> new RuleAuthorization(rule.id(), RuleText.parse(rule.text()).name(), rule.version())).findFirst();
    }

    /** Only the user's explicit yes to the exact reviewer and repository can stand in for their click on this batch. */
    public synchronized Optional<RuleAuthorization> authorizeReviewFix(String repository, String reviewer)
    {
        if (!RuleText.reviewFixScope(repository, reviewer)) {
            return Optional.empty();
        }
        ReviewFixPermission permission = new ReviewFixPermission(repository, reviewer);
        return saved().stream().filter(rule -> rule.mode() == AgentRule.Mode.AUTO && !rule.removed()).filter(permission::matches)
                .map(rule -> new RuleAuthorization(rule.id(), RuleText.parse(rule.text()).name(), rule.version())).findFirst();
    }

    /** One click counts once however many comments it covers. A refusal ends the row for just this reviewer and repository. */
    public synchronized void reviewFixDecision(PullRequest pr, String reviewer, String batchId, boolean approved)
    {
        if (!RuleText.reviewFixScope(pr.repo(), reviewer)) {
            return;
        }
        ReviewFixPermission permission = new ReviewFixPermission(pr.repo(), reviewer);
        List<AgentRule> matching = saved().stream().filter(permission::matches).collect(toImmutableList());
        List<String> watching = matching.isEmpty() ? ImmutableList.of(ReviewFixPermission.DECISIONS)
                : matching.stream().filter(rule -> !rule.removed() && rule.mode() == AgentRule.Mode.OBSERVE).map(AgentRule::id).collect(toImmutableList());
        String key = permission.key(pr, batchId);
        for (String id : watching) {
            if (runs.find(id, key).isEmpty()) {
                runs.save(RuleRun.observed(id, key, pr.repo() + "#" + pr.number(), pr.title(), clock.instant()).decide(approved ? AGREED : DISAGREED));
                revision.incrementAndGet();
            }
        }
    }

    /** A rule's approval is a receipt for granting permission, not evidence of a successful fix or another vote by the user. */
    public synchronized void reviewFixApproved(PullRequest pr, String reviewer, String batchId, RuleAuthorization authorization)
    {
        checkState(authorizeReviewFix(pr.repo(), reviewer).filter(authorization::equals).isPresent(), "The Auto-Review fix rule changed");
        ReviewFixPermission permission = new ReviewFixPermission(pr.repo(), reviewer);
        String key = automaticKey(permission.key(pr, batchId), authorization.ruleVersion());
        if (runs.find(authorization.ruleId(), key).isEmpty()) {
            runs.save(RuleRun.automatic(authorization, key, pr.repo() + "#" + pr.number(), pr.title(), clock.instant())
                    .started("pr:" + pr.id()).finished(RuleRun.Outcome.STARTED).because("Allowed Auto-Review fix to handle @" + reviewer + "’s comments"));
            revision.incrementAndGet();
        }
    }

    /** The user dismissed the work a suggestion did, so its run disagrees. */
    public synchronized void dismiss(String id, String key)
    {
        RuleRun run = runs.find(id, key).orElseThrow(() -> new IllegalArgumentException("Unknown run: " + key));
        checkArgument(run.suggestion() && run.work().isPresent() && run.verdict() == RuleRun.Verdict.PENDING, "Only a suggestion waiting for you can be dismissed");
        runs.save(run.decide(RuleRun.Verdict.DISAGREED));
    }

    /** Changes whenever a rule is saved, for caches that writes to the rules' own setting do not invalidate. */
    public long revision()
    {
        return revision.get();
    }

    /** What the text says, or why it cannot be a rule, without saving it. */
    public RuleDefinition check(String text)
    {
        return RuleText.parse(text);
    }

    /** A new rule only watches, with an empty record. */
    public synchronized List<AgentRuleView> add(String text)
    {
        RuleText.parse(text);
        List<AgentRule> current = saved();
        checkArgument(current.stream().filter(rule -> !BuiltInRules.is(rule.id()) && !rule.removed()).count() < MAXIMUM_RULES, "At most %s rules can be saved", MAXIMUM_RULES);
        return save(ImmutableList.<AgentRule>builder()
                .addAll(current)
                .add(AgentRule.watching(UUID.randomUUID().toString(), text, clock.instant()))
                .build());
    }

    public synchronized List<AgentRuleView> update(String id, String text)
    {
        checkArgument(!BuiltInRules.is(id), "A built-in rule's text is fixed; write your own rule to change it");
        RuleText.parse(text);
        return replace(id, rule -> rule.edited(text, clock.instant()));
    }

    /** Takes the rule off the list at once. It is kept, so that it can come back as it was. */
    public synchronized List<AgentRuleView> remove(String id)
    {
        return replace(id, rule -> rule.removed(true));
    }

    /** Undoes a removal: the rule goes on as before it. */
    public synchronized List<AgentRuleView> restore(String id)
    {
        return replace(id, rule -> rule.removed(false));
    }

    private List<AgentRuleView> replace(String id, UnaryOperator<AgentRule> change)
    {
        List<AgentRule> current = saved();
        if (current.stream().anyMatch(rule -> rule.id().equals(id))) {
            return save(current.stream().map(rule -> rule.id().equals(id) ? change.apply(rule) : rule).collect(toImmutableList()));
        }
        // Once the user decides about a rule that was only found so far, it is kept like any other, with the cases it was found in.
        CountedRule found = found(id, current).orElseThrow(() -> new IllegalArgumentException("Unknown rule: " + id));
        AgentRule changed = change.apply(found.rule());
        found.record().forEach(run -> runs.save(RuleRun.observed(id, run.key(), run.subject(), run.title(), run.occurredAt()).decide(run.verdict())));
        return save(ImmutableList.<AgentRule>builder().addAll(current).add(changed).build());
    }

    private List<AgentRule> saved()
    {
        List<AgentRule> stored = stored().filter(AgentRuleService::readable).collect(toImmutableList());
        List<AgentRule> current = BuiltInRules.current(stored, clock.instant());
        if (!current.equals(stored)) {
            write(current);
        }
        return current;
    }

    private Stream<AgentRule> stored()
    {
        return store.get(SETTINGS_KEY).map(this::decode).orElse(ImmutableList.of()).stream();
    }

    /** Whether this version of the app knows what the rule says; one that a newer version saved must not keep the others from being read. */
    private static boolean readable(AgentRule rule)
    {
        try {
            RuleText.parse(rule.text());
            return true;
        }
        catch (IllegalArgumentException unknown) {
            return false;
        }
    }

    private List<AgentRuleView> save(List<AgentRule> rules)
    {
        write(rules);
        return views(rules);
    }

    private void write(List<AgentRule> rules)
    {
        Set<String> ids = rules.stream().map(AgentRule::id).collect(toImmutableSet());
        // What was left out stays saved, for the version that knows it.
        List<AgentRule> all = Stream.concat(rules.stream(), stored().filter(rule -> !ids.contains(rule.id()))).collect(toImmutableList());
        try {
            store.put(SETTINGS_KEY, mapper.writeValueAsString(all));
            revision.incrementAndGet();
        }
        catch (JsonProcessingException failure) {
            throw new IllegalStateException("Rules could not be encoded", failure);
        }
    }

    private List<AgentRuleView> views(List<AgentRule> rules)
    {
        return count(rules).all().map(AgentRuleView::of).collect(toImmutableList());
    }

    /** The rules that are kept, and the ones found in the records of these. */
    private record Counts(List<CountedRule> kept, List<CountedRule> found)
    {
        Stream<CountedRule> all()
        {
            return Stream.concat(kept.stream(), found.stream());
        }
    }

    private Counts count(List<AgentRule> rules)
    {
        ImmutableList.Builder<CountedRule> kept = ImmutableList.builder();
        ImmutableList.Builder<CountedRule> found = ImmutableList.builder();
        rules.stream().filter(rule -> !FoundRules.settled(rule, rules)).sorted(Comparator.comparingInt(rule -> BuiltInRules.position(rule.id()))).forEach(rule -> {
            List<RuleRun> record = runs.findByRule(rule.id());
            // A rule that only watches counts what the user did by hand, and one that prepares work what they made of it.
            List<RuleRun> cases = record.stream().filter(run -> run.suggestion() == (rule.mode() != AgentRule.Mode.OBSERVE) && run.skipped().isEmpty()
                    && run.authorization().isEmpty() && rule.counts(run.occurredAt())).collect(toImmutableList());
            if (BuiltInRules.is(rule.id()) && !rule.removed() && rule.mode() == AgentRule.Mode.OBSERVE && !cases.isEmpty()) {
                Map<String, List<String>> places = runs.places(rule.id());
                cases = FoundRules.elsewhere(rule, cases, places, rules);
                found.addAll(FoundRules.in(rule, cases, places, rules));
            }
            kept.add(new CountedRule(rule, record, RuleCount.inRow(cases)));
        });
        found.addAll(ReviewFixPermission.found(runs.findByRule(ReviewFixPermission.DECISIONS), rules));
        return new Counts(kept.build(), found.build());
    }

    /** A rule that is only found so far. */
    private Optional<CountedRule> found(String id, List<AgentRule> rules)
    {
        return count(rules).found().stream().filter(rule -> rule.rule().id().equals(id)).findFirst();
    }

    private List<AgentRule> decode(String json)
    {
        try {
            return ImmutableList.copyOf(mapper.readValue(json, RULE_LIST));
        }
        catch (JsonProcessingException | IllegalArgumentException failure) {
            throw new IllegalStateException("Saved rules could not be read", failure);
        }
    }
}
