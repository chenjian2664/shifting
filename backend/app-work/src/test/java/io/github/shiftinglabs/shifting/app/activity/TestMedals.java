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
import io.github.shiftinglabs.shifting.app.service.InMemoryAppSettingsStore;
import io.github.shiftinglabs.shifting.app.story.StoryLinks;
import io.github.shiftinglabs.shifting.core.domain.Activity;
import io.github.shiftinglabs.shifting.core.domain.AgendaTarget;
import io.github.shiftinglabs.shifting.core.domain.Gain;
import io.github.shiftinglabs.shifting.core.domain.GainRecord;
import io.github.shiftinglabs.shifting.core.domain.RepoRef;
import io.github.shiftinglabs.shifting.core.domain.Workspace;
import io.github.shiftinglabs.shifting.core.store.ActivityStore;
import io.github.shiftinglabs.shifting.core.store.GainStore;
import io.github.shiftinglabs.shifting.core.store.PullRequestStore;
import io.github.shiftinglabs.shifting.core.store.WorkspaceStore;
import org.junit.jupiter.api.Test;
import org.mockito.MockMakers;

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
import static org.mockito.Mockito.withSettings;

class TestMedals
{
    private static final ZoneId ZONE = ZoneId.systemDefault();
    private static final String STORAGE = "owner/repo:plugin/storage";
    private static final String CATALOG = "owner/repo:plugin/catalog";

    @Test
    void groupsEachAreasMilestonesIntoMedals()
    {
        GainStore gains = mock(GainStore.class);
        when(gains.all()).thenReturn(ImmutableList.of(
                record(STORAGE, Gain.Kind.SHIPPED, "owner/repo#5", "2026-11-03T10:00", 8),
                record(CATALOG, Gain.Kind.UNBLOCKED, "owner/repo#34", "2026-11-10T10:00", 3),
                record(STORAGE, Gain.Kind.SHIPPED, "owner/repo#12", "2026-11-17T10:00", 9)));
        InMemoryAppSettingsStore settings = new InMemoryAppSettingsStore();
        Instant now = instant("2026-11-18T09:00");
        Medals medals = new Medals(gains, settings, mock(ActivityStore.class), mock(PullRequestStore.class), mock(WorkspaceStore.class),
                mock(StoryLinks.class), Clock.fixed(now, ZONE));

        Medals.View view = medals.view();

        // The most recently earned first; First step counts both areas.
        assertThat(view.medals()).extracting(Medals.Medal::kind).containsExactly("story", "first", "merge", "contrib");
        assertThat(view.medals().get(1).earned()).extracting(Medals.Earned::area).containsExactly(STORAGE, CATALOG);
        // The first look sets the mark, so history never pops up as new.
        assertThat(view.seen()).isEqualTo(now);
        assertThat(settings.get("medals.seen")).contains(now.toString());
    }

    @Test
    void eachMedalNamesTheItemThatEarnedItAndWhereItOpens()
    {
        GainStore gains = mock(GainStore.class);
        when(gains.all()).thenReturn(ImmutableList.of(
                record(STORAGE, Gain.Kind.SHIPPED, "owner/repo#5", "2026-11-03T10:00", 8),
                // A first step's own gain names its area; the ledger still has the item's title.
                new GainRecord(CATALOG, new Gain(Gain.Kind.LEARNED, instant("2026-11-04T10:00"), "owner/repo#34", "First step in plugin/catalog", Optional.of("owner/repo"), 1,
                        Optional.empty(), Optional.empty())),
                record("owner/repo:docs", Gain.Kind.CLOSED, "task:7f3c", "2026-11-05T10:00", 1)));
        ActivityStore activities = mock(ActivityStore.class);
        when(activities.since(any())).thenReturn(ImmutableList.of(new Activity("COMMENTED:owner/repo#34@1", instant("2026-11-04T10:00"), Activity.Verb.COMMENTED,
                Optional.of("owner/repo"), "owner/repo#34", "Bound the catalog cache")));
        PullRequestStore pullRequests = mock(PullRequestStore.class);
        when(pullRequests.findIdByRepoAndNumber("owner/repo", 5)).thenReturn(Optional.of(5L));
        Workspace workspace = mock(Workspace.class, withSettings().mockMaker(MockMakers.INLINE));
        when(workspace.id()).thenReturn("ws1");
        when(workspace.monitoredRepository()).thenReturn(RepoRef.of("owner", "repo"));
        WorkspaceStore workspaces = mock(WorkspaceStore.class);
        when(workspaces.findAll()).thenReturn(ImmutableList.of(workspace));
        Medals medals = new Medals(gains, new InMemoryAppSettingsStore(), activities, pullRequests, workspaces,
                mock(StoryLinks.class), Clock.fixed(instant("2026-11-18T09:00"), ZONE));

        Medals.Medal first = medals.view().medals().stream().filter(medal -> medal.kind().equals("first")).findFirst().orElseThrow();

        // A stored pull request opens as one, any other number as an issue of the watched repository, and a task in its repository's workspace.
        assertThat(first.earned()).extracting(Medals.Earned::title, Medals.Earned::target).containsExactly(
                tuple(Optional.of("Title of owner/repo#5"), Optional.of(AgendaTarget.pull(5, "owner/repo", 5, Optional.of("ws1")))),
                tuple(Optional.of("Bound the catalog cache"), Optional.of(AgendaTarget.issue("owner/repo", 34, "ws1"))),
                tuple(Optional.of("Title of task:7f3c"), Optional.of(AgendaTarget.of(AgendaTarget.Kind.TASK, "ws1", "7f3c"))));
    }

    private static GainRecord record(String area, Gain.Kind kind, String subject, String at, int effort)
    {
        return new GainRecord(area, new Gain(kind, instant(at), subject, "Title of " + subject, Optional.of("owner/repo"), effort, Optional.empty(), Optional.empty()));
    }

    private static Instant instant(String at)
    {
        return LocalDateTime.parse(at).atZone(ZONE).toInstant();
    }
}
