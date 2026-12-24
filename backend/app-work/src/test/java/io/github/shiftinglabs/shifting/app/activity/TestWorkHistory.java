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

import com.google.common.collect.ImmutableList;
import io.github.shiftinglabs.shifting.core.domain.Gain;
import io.github.shiftinglabs.shifting.core.domain.GainRecord;
import io.github.shiftinglabs.shifting.core.domain.PullRequestSize;
import io.github.shiftinglabs.shifting.core.store.GainStore;
import io.github.shiftinglabs.shifting.core.store.PullRequestStore;
import org.junit.jupiter.api.Test;

import java.time.Clock;
import java.time.Instant;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.Optional;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.tuple;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

class TestWorkHistory
{
    private static final ZoneId ZONE = ZoneId.systemDefault();

    private final GainStore gains = mock(GainStore.class);
    private final PullRequestStore pullRequests = mock(PullRequestStore.class);

    @Test
    void namesEachWeekSinceTheFirstMergeAndSizesItsChanges()
    {
        when(gains.all()).thenReturn(ImmutableList.of(
                gain("owner/repo:plugin/storage", Gain.Kind.SHIPPED, "Owner/repo#5", "2026-11-03T10:00", 45, Optional.empty()),
                gain("owner/lib", Gain.Kind.UNBLOCKED, "owner/lib#34", "2026-11-10T10:00", 3, Optional.of("sam")),
                // An agent let go on, a finished task and a request to review are no merged change.
                gain("owner/repo:docs", Gain.Kind.UNBLOCKED, "task:7f3c", "2026-11-11T10:00", 1, Optional.empty()),
                gain("owner/repo:docs", Gain.Kind.CLOSED, "work:w8", "2026-11-12T10:00", 1, Optional.empty()),
                gain("owner/repo:docs", Gain.Kind.ASKED, "owner/repo#40", "2026-11-12T11:00", 1, Optional.of("kim"))));
        when(pullRequests.findMergedSizes(any())).thenReturn(ImmutableList.of(new PullRequestSize("owner/repo", 5, 17, 473, 58)));

        WorkHistory.View view = history("2026-11-18T09:00").view();

        assertThat(view.weeks()).containsExactly("2026-11-02", "2026-11-09", "2026-11-16");
        assertThat(view.areas()).extracting(WorkHistory.Area::key, WorkHistory.Area::level).containsExactly(
                tuple("owner/repo:plugin/storage", "regular"), tuple("owner/lib", "new"), tuple("owner/repo:docs", "new"));
        // The newest first; a change nobody stored has no size and no comments.
        assertThat(view.items()).extracting(WorkHistory.Item::own, WorkHistory.Item::subject, WorkHistory.Item::author, WorkHistory.Item::comments, WorkHistory.Item::additions,
                WorkHistory.Item::deletions).containsExactly(
                tuple(false, "owner/lib#34", Optional.of("sam"), 0, 0, 0),
                tuple(true, "Owner/repo#5", Optional.empty(), 17, 473, 58));
    }

    @Test
    void reachesBackHalfAYearAtMost()
    {
        when(gains.all()).thenReturn(ImmutableList.of(
                gain("owner/repo", Gain.Kind.SHIPPED, "owner/repo#1", "2026-05-20T10:00", 3, Optional.empty()),
                gain("owner/repo", Gain.Kind.SHIPPED, "owner/repo#2", "2026-05-25T10:00", 3, Optional.empty())));

        WorkHistory.View view = history("2026-11-18T09:00").view();

        assertThat(view.weeks()).hasSize(WorkHistory.WEEKS).startsWith("2026-05-25").endsWith("2026-11-16");
        assertThat(view.items()).extracting(WorkHistory.Item::subject).containsExactly("owner/repo#2");
    }

    @Test
    void isThisWeekAloneBeforeAnythingMerged()
    {
        when(gains.all()).thenReturn(ImmutableList.of());

        WorkHistory.View view = history("2026-11-18T09:00").view();

        assertThat(view.weeks()).containsExactly("2026-11-16");
        assertThat(view.areas()).isEmpty();
        assertThat(view.items()).isEmpty();
    }

    private WorkHistory history(String at)
    {
        return new WorkHistory(gains, pullRequests, Clock.fixed(instant(at), ZONE));
    }

    private static GainRecord gain(String area, Gain.Kind kind, String subject, String at, int effort, Optional<String> from)
    {
        return new GainRecord(area, new Gain(kind, instant(at), subject, "Title of " + subject, Optional.of("owner/repo"), effort, Optional.empty(), from));
    }

    private static Instant instant(String at)
    {
        return LocalDateTime.parse(at).atZone(ZONE).toInstant();
    }
}
