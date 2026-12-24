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
package io.github.shiftinglabs.shifting.app.agenda;

import com.google.common.collect.ImmutableList;
import com.google.common.collect.ImmutableMap;
import com.google.common.collect.ImmutableSet;
import io.github.shiftinglabs.shifting.app.activity.Finishes;
import io.github.shiftinglabs.shifting.app.service.InMemoryAppSettingsStore;
import io.github.shiftinglabs.shifting.app.story.StoryLink;
import io.github.shiftinglabs.shifting.app.story.StoryLinks;
import io.github.shiftinglabs.shifting.core.domain.Activity;
import io.github.shiftinglabs.shifting.core.domain.AgendaDay;
import io.github.shiftinglabs.shifting.core.domain.AgendaTarget;
import io.github.shiftinglabs.shifting.core.domain.Gain;
import io.github.shiftinglabs.shifting.core.domain.GainRecord;
import io.github.shiftinglabs.shifting.core.store.ActivityStore;
import io.github.shiftinglabs.shifting.core.store.AgendaStore;
import io.github.shiftinglabs.shifting.core.store.GainStore;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;

import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.Collection;
import java.util.Map;
import java.util.Optional;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.tuple;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class TestAgendaRecaps
{
    private static final ZoneId ZONE = ZoneId.systemDefault();
    private static final String STORAGE = "owner/repo:plugin/storage";
    private static final String CATALOG = "owner/repo:plugin/catalog";

    private final AgendaService agenda = mock(AgendaService.class);
    private final AgendaStore days = mock(AgendaStore.class);
    private final GainStore gains = mock(GainStore.class);
    private final ActivityStore activities = mock(ActivityStore.class);
    private final StoryLinks stories = mock(StoryLinks.class);

    @Test
    void theDayIsRecappedAtAllCaughtUpTheHardestFirstWithWhatTheLogHasNotSeen()
    {
        today("2026-11-13", pick(12, "done", Optional.of(finish("shipped", 9, Optional.empty()))),
                pick(34, "done", Optional.of(finish("review", 4, Optional.of(new Finishes.Grown(STORAGE, 17, 4, "contributor", false))))),
                pick(41, "tomorrow", Optional.empty()));
        when(gains.all()).thenReturn(ImmutableList.of(
                record(STORAGE, Gain.Kind.SHIPPED, "owner/repo#5", "2026-11-10T10:00", 6),
                record(STORAGE, Gain.Kind.SHIPPED, "owner/repo#12", "2026-11-13T10:00", 9),
                record("owner/repo", Gain.Kind.LEARNED, "memory:1", "2026-11-13T11:00", 1)));
        when(days.find(LocalDate.parse("2026-11-13"))).thenReturn(Optional.of(day("2026-11-13").withWorth(Optional.of(true))));

        StoryLink story = new StoryLink("ws1", "a1");
        when(stories.of(any())).thenReturn(ImmutableMap.of("owner/repo#12", story));

        AgendaRecaps.Recap recaps = recaps("2026-11-13T15:00").recap();
        AgendaRecaps.Day recap = recaps.day().orElseThrow();

        assertThat(recap.worth()).contains(true);
        // #12 is logged already, so its pick adds nothing; the review of #34 is not, so its pick fills in.
        assertThat(recap.finished()).extracting(AgendaRecaps.Line::kind, AgendaRecaps.Line::subject, AgendaRecaps.Line::effort).containsExactly(
                tuple("shipped", "owner/repo#12", 9),
                tuple("unblocked", "owner/repo#34", 4),
                tuple("learned", "memory:1", 1));
        // Storage had 6 and the first-merge 2 before the day, then 9 logged and 4 from the pick: New to Contributor.
        assertThat(recap.grew()).extracting(AgendaRecaps.Grew::area, AgendaRecaps.Grew::before, AgendaRecaps.Grew::after, AgendaRecaps.Grew::level,
                AgendaRecaps.Grew::levelChanged).containsExactly(
                tuple(STORAGE, 8, 21, "contributor", true),
                tuple("owner/repo", 0, 1, "new", false));
        // The stories are looked up for the day's lines.
        ArgumentCaptor<Collection<String>> subjects = ArgumentCaptor.captor();
        verify(stories).of(subjects.capture());
        assertThat(subjects.getValue()).containsExactlyInAnyOrder("owner/repo#12", "owner/repo#34", "memory:1");
        assertThat(recaps.stories()).containsExactly(Map.entry("owner/repo#12", story));
    }

    @Test
    void anOpenPickHoldsTheRecapUntilTheUsualEndOfDay()
    {
        today("2026-11-13", pick(34, "open", Optional.empty()));
        when(gains.all()).thenReturn(ImmutableList.of(record(STORAGE, Gain.Kind.SHIPPED, "owner/repo#12", "2026-11-13T10:00", 9)));
        when(days.find(any())).thenReturn(Optional.empty());
        // The last actions of five earlier days; the 80th percentile is 18:30. Today's own actions do not count.
        when(activities.since(any())).thenReturn(ImmutableList.of(
                action("2026-11-06T09:00"), action("2026-11-06T17:00"), action("2026-11-09T17:30"), action("2026-11-10T18:00"), action("2026-11-11T18:30"),
                action("2026-11-12T19:00"), action("2026-11-13T23:00")));

        assertThat(recaps("2026-11-13T18:00").recap().day()).isEmpty();
        assertThat(recaps("2026-11-13T18:30").recap().day()).isPresent();
    }

    @Test
    void theFirstDayOfAWeekWithAListLooksBackOnTheWeekBefore()
    {
        today("2026-11-16", pick(41, "open", Optional.empty()));
        when(days.recent(7)).thenReturn(ImmutableList.of(day("2026-11-16"), day("2026-11-13")));
        when(days.find(any())).thenReturn(Optional.empty());
        when(gains.all()).thenReturn(ImmutableList.of(
                record(STORAGE, Gain.Kind.SHIPPED, "owner/repo#12", "2026-11-13T10:00", 9),
                record("owner/repo", Gain.Kind.LEARNED, "memory:1", "2026-11-17T08:00", 1)));

        assertThat(recaps("2026-11-16T09:00").recap().week()).isEqualTo(new AgendaRecaps.Week("2026-11-09", "2026-11-13"));

        // A later day of the same week has looked back already.
        today("2026-11-17", pick(41, "open", Optional.empty()));
        when(days.recent(7)).thenReturn(ImmutableList.of(day("2026-11-17"), day("2026-11-16")));
        assertThat(recaps("2026-11-17T09:00").recap().week()).isEqualTo(new AgendaRecaps.Week("2026-11-16", "2026-11-20"));

        // A week that finished nothing, only kept a lesson, is not looked back on.
        today("2026-11-23", pick(41, "open", Optional.empty()));
        when(days.recent(7)).thenReturn(ImmutableList.of(day("2026-11-23")));
        assertThat(recaps("2026-11-23T09:00").recap().week()).isEqualTo(new AgendaRecaps.Week("2026-11-23", "2026-11-27"));
    }

    private AgendaRecaps recaps(String at)
    {
        return new AgendaRecaps(agenda, days, new AgendaSettings(new InMemoryAppSettingsStore(), AgendaFixtures.mapper()), gains, activities, stories,
                Clock.fixed(instant(at), ZONE));
    }

    private void today(String day, AgendaView.Item... items)
    {
        today(day, ImmutableMap.of(), items);
    }

    private void today(String day, Map<String, Lessons.Kept> lessons, AgendaView.Item... items)
    {
        when(agenda.today(Optional.empty())).thenReturn(new AgendaView(day, instant(day + "T08:00"), ImmutableList.copyOf(items), Optional.empty(), Optional.empty(),
                Optional.empty(), lessons, ImmutableMap.of(), ImmutableMap.of(), ImmutableList.of(), ImmutableList.of(), Optional.empty(), false));
    }

    private static AgendaView.Item pick(int number, String status, Optional<Finishes.Finish> finish)
    {
        return new AgendaView.Item("pr:owner/repo#" + number, "asked", "review", "Change " + number, "", Optional.empty(), Optional.of("ws1"),
                AgendaTarget.pull(number, "owner/repo", number, Optional.of("ws1")), Optional.empty(), Optional.of(STORAGE), Optional.of("M"), Optional.empty(), status,
                false, Optional.empty(), Optional.empty(), finish, Optional.empty(), Optional.empty(), Optional.empty(), Optional.empty());
    }

    private static Finishes.Finish finish(String kind, int effort, Optional<Finishes.Grown> area)
    {
        return new Finishes.Finish(kind, effort, 200, 2, 0, 3, kind.equals("review") ? Optional.of("riley") : Optional.empty(), area, ImmutableList.of());
    }

    private static GainRecord record(String area, Gain.Kind kind, String subject, String at, int effort)
    {
        return new GainRecord(area, new Gain(kind, instant(at), subject, "Title of " + subject, Optional.of("owner/repo"), effort, Optional.empty(), Optional.empty()));
    }

    private static Activity action(String at)
    {
        return new Activity("REVIEWED:owner/repo#1@" + at, instant(at), Activity.Verb.REVIEWED, Optional.of("owner/repo"), "owner/repo#1", "Change 1");
    }

    private static AgendaDay day(String day)
    {
        Instant at = instant(day + "T08:00");
        return new AgendaDay(LocalDate.parse(day), at, at, at, ImmutableSet.of(), ImmutableList.of(), ImmutableMap.of(), Optional.empty(), Optional.empty(), Optional.empty());
    }

    private static Instant instant(String at)
    {
        return LocalDateTime.parse(at).atZone(ZONE).toInstant();
    }
}
