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
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicLong;
import java.util.function.UnaryOperator;

import static com.google.common.base.Preconditions.checkArgument;
import static com.google.common.collect.ImmutableList.toImmutableList;
import static io.github.shiftinglabs.shifting.core.domain.Checks.checkText;
import static java.util.Objects.requireNonNull;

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

    public synchronized List<AgentRuleView> list()
    {
        return views(saved());
    }

    /** Every run of the rule, newest first. History survives edits and removal; a count starts where the user last decided about the rule. */
    public synchronized List<RuleRun> record(String id)
    {
        checkText(id, "id");
        return runs.findByRule(id);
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

    /** What to ask the user, the one that waits longest first. For a day after they decided about a rule there is nothing. */
    public synchronized List<RuleAsk> asks()
    {
        Instant now = clock.instant();
        List<AgentRule> rules = saved();
        if (rules.stream().flatMap(rule -> rule.decidedAt().stream()).anyMatch(at -> at.isAfter(now.minus(BETWEEN_ASKS)))) {
            return ImmutableList.of();
        }
        return rules.stream().filter(rule -> !rule.removed() && rule.mode() == AgentRule.Mode.OBSERVE).flatMap(rule -> turnOnAsk(rule, now).stream())
                .sorted(Comparator.comparing(ask -> RuleCount.reached(ask.cases(), ask.rule().needed()))).collect(toImmutableList());
    }

    private Optional<RuleAsk> turnOnAsk(AgentRule rule, Instant now)
    {
        List<RuleRun> record = runs.findByRule(rule.id());
        AgentRuleView view = AgentRuleView.of(rule, record, now);
        return view.able() && view.inRow() >= view.needed()
                ? Optional.of(new RuleAsk(view, RuleAsk.Step.TURN_ON, RuleCount.inRow(AgentRuleView.byHand(rule, record)))) : Optional.empty();
    }

    /** The user has the rule do its job from now on, as the version they looked at says it. */
    public synchronized List<AgentRuleView> turnOn(String id, long expectedVersion)
    {
        AgentRule current = rule(id);
        checkArgument(current.version() == expectedVersion, "The rule changed; look at what it does now before you turn it on");
        AgentRule.Mode mode = RuleText.parse(current.text()).whenOn().orElseThrow(() -> new IllegalArgumentException("Shifting cannot do this rule's job yet"));
        return replace(id, rule -> rule.set(mode, clock.instant()));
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

    /** The current authorization, checked immediately before an action accepts the rule's scope. */
    public synchronized Optional<RuleAuthorization> authorization(String id, long expectedVersion)
    {
        return saved().stream().filter(rule -> rule.id().equals(id) && rule.version() == expectedVersion && rule.mode() == AgentRule.Mode.AUTO && !rule.removed())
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
        checkArgument(current.stream().anyMatch(rule -> rule.id().equals(id)), "Unknown rule: %s", id);
        return save(current.stream().map(rule -> rule.id().equals(id) ? change.apply(rule) : rule).collect(toImmutableList()));
    }

    private AgentRule rule(String id)
    {
        return saved().stream().filter(rule -> rule.id().equals(id)).findFirst().orElseThrow(() -> new IllegalArgumentException("Unknown rule: " + id));
    }

    private List<AgentRule> saved()
    {
        List<AgentRule> stored = store.get(SETTINGS_KEY).map(this::decode).orElse(ImmutableList.of());
        List<AgentRule> current = BuiltInRules.current(stored, clock.instant());
        if (!current.equals(stored)) {
            write(current);
        }
        return current;
    }

    private List<AgentRuleView> save(List<AgentRule> rules)
    {
        write(rules);
        return views(rules);
    }

    private void write(List<AgentRule> rules)
    {
        try {
            store.put(SETTINGS_KEY, mapper.writeValueAsString(rules));
            revision.incrementAndGet();
        }
        catch (JsonProcessingException failure) {
            throw new IllegalStateException("Rules could not be encoded", failure);
        }
    }

    /** The user's own rules as they saved them, then the built-in ones. */
    private List<AgentRuleView> views(List<AgentRule> rules)
    {
        Instant now = clock.instant();
        return rules.stream().sorted(Comparator.comparingInt(rule -> BuiltInRules.position(rule.id()))).map(rule -> AgentRuleView.of(rule, runs.findByRule(rule.id()), now))
                .collect(toImmutableList());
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
