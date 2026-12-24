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

import com.google.common.base.CharMatcher;
import com.google.common.base.Splitter;
import com.google.common.collect.ImmutableList;
import com.google.common.collect.ImmutableListMultimap;
import com.google.common.collect.ImmutableSet;
import com.google.common.collect.Multimaps;
import com.google.common.hash.Hashing;
import io.github.shiftinglabs.shifting.core.domain.RuleRun;

import java.util.Collection;
import java.util.Comparator;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Stream;

import static com.google.common.collect.ImmutableList.toImmutableList;
import static io.github.shiftinglabs.shifting.core.domain.RuleRun.Verdict.AGREED;
import static io.github.shiftinglabs.shifting.core.domain.RuleRun.Verdict.PENDING;
import static java.nio.charset.StandardCharsets.UTF_8;
import static java.util.Objects.requireNonNull;

/**
 * The rules Shifting finds by itself. Each case of a rule that came with Shifting, while that only watches, also counts for the repository it
 * was in and, inside it, for its person, each label and each folder. Where the user does the job more steadily than elsewhere shows as a
 * rule of its own, which only reads the wider rule's record until the user decides about it.
 */
public final class FoundRules
{
    private static final String ID = "found-";
    private static final String PERSON = "authors: ";
    private static final String LABEL = "labels: ";
    private static final String FOLDER = "paths: ";
    private static final String INSIDE = "/**";
    private static final Pattern SUBJECT = Pattern.compile("([\\w.-]+/[\\w.-]+)(?:#\\d+)?");
    // A list or a path pattern in a rule's header would read these as more than themselves.
    private static final CharMatcher SPECIAL = CharMatcher.anyOf(",[]{}*?\\");
    // A row is worth showing from half of what it takes to ask, when at least half of the last cases there were right too.
    private static final int LAST = 10;
    /** How many show at most for one rule: the longest rows. */
    private static final int SHOWN = 5;
    // Each kind of place in turn, and a folder before the one it is in, so that of two that say the same the closer one stays.
    private static final Comparator<String> CLOSEST = Comparator.comparing((String place) -> place.substring(0, place.indexOf(':')))
            .thenComparing(Comparator.comparingInt(String::length).reversed()).thenComparing(Comparator.naturalOrder());

    private final AgentRule wide;
    private final RuleDefinition job;
    private final int needed;
    private final Map<String, List<String>> places;
    private final List<RuleDefinition> decided;

    private FoundRules(AgentRule wide, Map<String, List<String>> places, List<AgentRule> saved)
    {
        this.wide = requireNonNull(wide, "wide is null");
        this.job = RuleText.parse(wide.text());
        this.needed = RuleCount.needed(job, AgentRule.Mode.OBSERVE);
        this.places = requireNonNull(places, "places is null");
        // A rule the user wrote and took away again says nothing about the ones found since.
        this.decided = saved.stream().filter(rule -> !rule.id().equals(wide.id()) && (!rule.removed() || is(rule.id()))).map(rule -> RuleText.parse(rule.text()))
                .filter(job::sameJob).collect(toImmutableList());
    }

    /** Where something happened, each as the header line of a rule that fits only there: its person, its labels, and its files' folders, two deep. */
    public static List<String> places(Optional<String> author, Collection<String> labels, Collection<String> files)
    {
        return ImmutableList.<String>builder()
                .addAll(author.map(PERSON::concat).stream().iterator())
                .addAll(labels.stream().map(LABEL::concat).iterator())
                .addAll(files.stream().flatMap(FoundRules::folders).distinct().map(folder -> FOLDER + folder + INSIDE).iterator())
                .build();
    }

    private static Stream<String> folders(String file)
    {
        List<String> parts = Splitter.on('/').splitToList(file);
        return Stream.of(1, 2).filter(depth -> parts.size() > depth).map(depth -> String.join("/", parts.subList(0, depth)));
    }

    static boolean is(String id)
    {
        return id.startsWith(ID);
    }

    /** Whether a found rule that only watches has nothing left to ask: its wider rule does the job there too, or is gone. */
    static boolean settled(AgentRule rule, List<AgentRule> saved)
    {
        if (!is(rule.id()) || rule.removed() || rule.mode() != AgentRule.Mode.OBSERVE) {
            return false;
        }
        RuleDefinition job = RuleText.parse(rule.text());
        return saved.stream().filter(wider -> BuiltInRules.is(wider.id()) && RuleText.parse(wider.text()).sameJob(job))
                .anyMatch(wider -> wider.removed() || wider.mode() != AgentRule.Mode.OBSERVE);
    }

    /** What the user did by hand where no closer rule does the job already, newest first. */
    static List<RuleRun> elsewhere(AgentRule wide, List<RuleRun> cases, Map<String, List<String>> places, List<AgentRule> saved)
    {
        FoundRules rules = new FoundRules(wide, places, saved.stream().filter(rule -> !rule.removed() && rule.mode() != AgentRule.Mode.OBSERVE).collect(toImmutableList()));
        return cases.stream().filter(run -> repository(run).filter(name -> rules.decided(name, places.getOrDefault(run.key(), ImmutableList.of()))).isEmpty())
                .collect(toImmutableList());
    }

    /** The closer rules in the cases of one that watches, the longest rows first. */
    static List<CountedRule> in(AgentRule wide, List<RuleRun> cases, Map<String, List<String>> places, List<AgentRule> saved)
    {
        return new FoundRules(wide, places, saved).find(cases);
    }

    private List<CountedRule> find(List<RuleRun> cases)
    {
        int everywhere = RuleCount.inRow(cases).size();
        // The wider one asks about these too.
        if (everywhere >= needed) {
            return ImmutableList.of();
        }
        ImmutableListMultimap<String, RuleRun> repositories = Multimaps.index(cases, run -> repository(run).orElse(""));
        ImmutableList.Builder<CountedRule> found = ImmutableList.builder();
        for (String repository : repositories.keySet()) {
            if (repository.isEmpty() || decided(repository, ImmutableList.of())) {
                continue;
            }
            List<RuleRun> there = repositories.get(repository);
            count(repository, Optional.empty(), there, everywhere).ifPresent(found::add);
            int whole = RuleCount.inRow(there).size();
            if (whole >= needed) {
                continue;
            }
            Set<List<RuleRun>> rows = new HashSet<>();
            there.stream().flatMap(run -> places.getOrDefault(run.key(), ImmutableList.of()).stream()).distinct().sorted(CLOSEST)
                    .filter(place -> !decided(repository, ImmutableList.of(place)))
                    .flatMap(place -> count(repository, Optional.of(place), there, Math.max(everywhere, whole)).stream())
                    .filter(rule -> rows.add(rule.inRow()))
                    .forEach(found::add);
        }
        return found.build().stream().sorted(Comparator.comparingInt((CountedRule rule) -> rule.inRow().size()).reversed()).limit(SHOWN).collect(toImmutableList());
    }

    private Optional<CountedRule> count(String repository, Optional<String> place, List<RuleRun> there, int longerThan)
    {
        List<RuleRun> record = place.isEmpty() ? there : there.stream().filter(run -> places.getOrDefault(run.key(), ImmutableList.of()).contains(place.orElseThrow()))
                .collect(toImmutableList());
        if (2 * record.size() < needed) {
            return Optional.empty();
        }
        // A no may have been here too when nobody read its person, labels or files, so it ends the row as one that was here does.
        Set<RuleRun> known = ImmutableSet.copyOf(record);
        List<RuleRun> inRow = RuleCount.inRow(there.stream()
                .filter(run -> known.contains(run) || run.verdict() != AGREED && place.filter(line -> unread(run, line)).isPresent()).collect(toImmutableList()));
        List<RuleRun> last = record.stream().filter(run -> run.verdict() != PENDING).limit(LAST).collect(toImmutableList());
        if (2 * inRow.size() < needed || inRow.size() <= longerThan || 2 * last.stream().filter(run -> run.verdict() == AGREED).count() < last.size()) {
            return Optional.empty();
        }
        return keptTo(repository, place).map(rule -> new CountedRule(rule, record, inRow));
    }

    private boolean unread(RuleRun run, String place)
    {
        return Optional.ofNullable(places.get(run.key())).filter(lines -> !place.startsWith(FOLDER) || lines.stream().anyMatch(line -> line.startsWith(FOLDER))).isEmpty();
    }

    /** Whether the user already decided about a rule that fits everything in this place, whatever they decided. */
    private boolean decided(String repository, List<String> lines)
    {
        return decided.stream().anyMatch(rule -> !rule.ownedLines() && (rule.repositories().isEmpty() || rule.repositories().stream().anyMatch(repository::equalsIgnoreCase))
                && among(rule.authors(), PERSON, lines) && among(rule.labels(), LABEL, lines) && among(rule.paths(), FOLDER, lines));
    }

    private static boolean among(List<String> wanted, String kind, List<String> lines)
    {
        return wanted.isEmpty() || wanted.stream().map(kind::concat).anyMatch(lines::contains);
    }

    /** The repository a case was in; a Jira ticket has none. */
    private static Optional<String> repository(RuleRun run)
    {
        Matcher subject = SUBJECT.matcher(run.subject());
        return subject.matches() ? Optional.of(subject.group(1)) : Optional.empty();
    }

    /** The wide rule kept to one place, unless a rule's header cannot say that place. */
    private Optional<AgentRule> keptTo(String repository, Optional<String> place)
    {
        String name = place.map(this::name).orElse(job.name());
        String where = "repositories: " + repository + "\n" + place.map(line -> line + "\n").orElse("");
        String text = wide.text().replace("name: " + job.name() + "\n", "name: " + name + "\n" + where);
        if (place.map(FoundRules::value).filter(SPECIAL::matchesAnyOf).isPresent()) {
            return Optional.empty();
        }
        try {
            RuleText.parse(text);
        }
        catch (IllegalArgumentException unsaid) {
            return Optional.empty();
        }
        return Optional.of(new AgentRule(ID + Hashing.sha256().hashString(wide.id() + "\n" + where, UTF_8).toString().substring(0, 16), text, AgentRule.Mode.OBSERVE, false,
                wide.recordSince(), wide.decidedAt(), 0, 0));
    }

    /** What the rule is called there. A whole repository changes no name, since it shows beside it. */
    private String name(String place)
    {
        String about = (place.startsWith(PERSON) ? " from " : place.startsWith(LABEL) ? " labelled " : " that touch ") + value(place);
        return switch (job.action()) {
            case TASK -> "Start on issues" + about;
            case FIX, RERUN -> job.name() + " in pull requests" + about;
            case ANSWER -> job.name() + " on pull requests" + about;
            default -> job.name() + about;
        };
    }

    private static String value(String place)
    {
        String value = place.substring(place.indexOf(": ") + 2);
        return place.startsWith(FOLDER) ? value.substring(0, value.length() - INSIDE.length()) : value;
    }
}
