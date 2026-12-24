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
package io.github.shiftinglabs.shifting.app.activity;

import io.github.shiftinglabs.shifting.core.domain.Gain;
import io.github.shiftinglabs.shifting.core.domain.GainRecord;
import io.github.shiftinglabs.shifting.core.domain.PullRequestRef;
import io.github.shiftinglabs.shifting.core.domain.PullRequestSize;
import io.github.shiftinglabs.shifting.core.store.GainStore;
import io.github.shiftinglabs.shifting.core.store.PullRequestStore;
import org.springframework.stereotype.Service;

import java.time.Clock;
import java.time.DayOfWeek;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.temporal.TemporalAdjusters;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.function.Function;
import java.util.stream.Stream;

import static com.google.common.collect.ImmutableList.toImmutableList;
import static com.google.common.collect.ImmutableMap.toImmutableMap;
import static java.util.Comparator.comparing;
import static java.util.Objects.requireNonNull;

/**
 * The user's merged changes, and the changes of others that merged after their review, over up to half a year: what Growth draws by
 * repository and week. Worked out from the kept gains on each read, so it reaches back past the activity ledger's 90 days.
 */
@Service
public class WorkHistory
{
    static final int WEEKS = 26;

    private final GainStore gains;
    private final PullRequestStore pullRequests;
    private final Clock clock;

    public WorkHistory(GainStore gains, PullRequestStore pullRequests, Clock clock)
    {
        this.gains = requireNonNull(gains, "gains is null");
        this.pullRequests = requireNonNull(pullRequests, "pullRequests is null");
        this.clock = requireNonNull(clock, "clock is null");
    }

    /**
     * @param weeks the Monday of each week shown, oldest first, as ISO dates
     * @param areas every area with finished work over all time, the most first
     * @param items the work of those weeks, the newest first
     */
    public record View(List<String> weeks, List<Area> areas, List<Item> items) {}

    /**
     * @param key the repository, and the folder when there is one, such as "owner/repo:plugin/storage"
     * @param level new, contributor, regular or go_to
     */
    public record Area(String key, String level) {}

    /**
     * One change that merged.
     *
     * @param own whether it is the user's own change; otherwise their review or merge let it in
     * @param subject the pull request, such as "owner/repo#12"
     * @param author whose change it was, when it was not the user's and is known
     * @param comments how much was said on it, none when it is not stored
     */
    public record Item(boolean own, Instant at, String subject, String repository, String title, Optional<String> author, int comments, int additions, int deletions) {}

    public View view()
    {
        List<GainRecord> records = gains.all();
        ZoneId zone = ZoneId.systemDefault();
        LocalDate monday = monday(clock.instant(), zone);
        LocalDate oldest = monday.minusWeeks(WEEKS - 1);
        List<Gain> merged = records.stream().map(GainRecord::gain).filter(WorkHistory::merged).filter(gain -> !monday(gain.at(), zone).isBefore(oldest)).collect(toImmutableList());
        LocalDate first = merged.stream().findFirst().map(gain -> monday(gain.at(), zone)).orElse(monday);
        Map<String, PullRequestSize> sizes = pullRequests.findMergedSizes(first.atStartOfDay(zone).toInstant()).stream()
                .collect(toImmutableMap(pr -> key(pr.repo(), pr.number()), Function.identity(), (kept, ignored) -> kept));
        return new View(
                Stream.iterate(first, day -> !day.isAfter(monday), day -> day.plusWeeks(1)).map(LocalDate::toString).collect(toImmutableList()),
                Growth.grow(records, clock.instant()).stream().filter(area -> area.mastery() > 0)
                        .map(area -> new Area(area.area(), area.level().name().toLowerCase(Locale.ROOT))).collect(toImmutableList()),
                merged.stream().sorted(comparing(Gain::at).reversed()).map(gain -> item(gain, sizes)).collect(toImmutableList()));
    }

    /** A pull request that merged as the user's own or after their review; an agent let go on, a task or an issue is neither. */
    private static boolean merged(Gain gain)
    {
        return (gain.kind() == Gain.Kind.SHIPPED || gain.kind() == Gain.Kind.UNBLOCKED) && PullRequestRef.parse(gain.subject()).isPresent();
    }

    private static Item item(Gain gain, Map<String, PullRequestSize> sizes)
    {
        PullRequestRef change = PullRequestRef.parse(gain.subject()).orElseThrow();
        Optional<PullRequestSize> size = Optional.ofNullable(sizes.get(key(change.repoFullName(), change.number())));
        return new Item(gain.kind() == Gain.Kind.SHIPPED, gain.at(), gain.subject(), change.repoFullName(), gain.title(), gain.from(),
                size.map(PullRequestSize::comments).orElse(0), size.map(PullRequestSize::additions).orElse(0), size.map(PullRequestSize::deletions).orElse(0));
    }

    private static String key(String repo, int number)
    {
        return repo.toLowerCase(Locale.ROOT) + "#" + number;
    }

    private static LocalDate monday(Instant at, ZoneId zone)
    {
        return LocalDate.ofInstant(at, zone).with(TemporalAdjusters.previousOrSame(DayOfWeek.MONDAY));
    }
}
