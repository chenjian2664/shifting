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
package io.github.shiftinglabs.shifting.app.items;

import com.google.common.collect.ImmutableList;
import io.github.shiftinglabs.shifting.app.items.SlackPlaces.Place;
import io.github.shiftinglabs.shifting.app.service.settings.SourceAccess;
import io.github.shiftinglabs.shifting.app.slack.SlackAddress;
import io.github.shiftinglabs.shifting.app.slack.SlackCards;
import io.github.shiftinglabs.shifting.app.slack.SlackFailure;
import io.github.shiftinglabs.shifting.app.slack.SlackGroup;
import io.github.shiftinglabs.shifting.app.slack.SlackGroup.Workspace;
import io.github.shiftinglabs.shifting.app.slack.SlackThread;
import io.github.shiftinglabs.shifting.app.slack.SlackThreads;
import io.github.shiftinglabs.shifting.app.slack.SlackWindow;
import io.github.shiftinglabs.shifting.app.slack.SlackWindow.Channel;
import io.github.shiftinglabs.shifting.core.store.SlackMessageStore;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.Optional;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/** Reading a channel is covered in {@link TestSlackMessages}. */
class TestSlackPlaces
{
    private static final Workspace DEMO = new Workspace("T1", "Demo", "https://demo.slack.com/", "U1", true, ImmutableList.of());
    private static final String TS = "1766600000.000100";
    // An answer in the thread means the thread.
    private static final SlackAddress ANSWER = SlackAddress.of("https://demo.slack.com/archives/C1/p1766610000000200?thread_ts=" + TS + "&cid=C1").orElseThrow();
    private static final SlackThread THREAD = new SlackThread("C1", Optional.of("#uploads"),
            ImmutableList.of(SlackThread.Post.read(TS, "U2", "ana", "Uploads fail", Optional.empty())));

    private final SlackWindow window = mock(SlackWindow.class);
    private final SlackGroup group = mock(SlackGroup.class);
    private final SourceAccess access = mock(SourceAccess.class);
    private final SlackThreads threads = new SlackThreads(mock(SlackMessageStore.class), mock(SlackCards.class),
            Clock.fixed(Instant.parse("2026-12-24T12:00:00Z"), ZoneOffset.UTC));
    private final SlackPlaces places = new SlackPlaces(window, threads, group, access);

    @BeforeEach
    void setUp()
    {
        when(window.workspace("demo.slack.com")).thenReturn(DEMO);
        when(window.thread("T1", "C1", TS)).thenReturn(THREAD);
        when(group.workspaces()).thenReturn(ImmutableList.of(DEMO));
    }

    @Test
    void aThreadIsCalledAfterWhoBeganItAndIsReadOnlyWhenNoCopyIsThere()
    {
        Place thread = new Place(DEMO, "C1", Optional.of(TS), "ana in #uploads", Optional.of("Uploads fail"));
        assertThat(places.thread("workspace", ANSWER)).isEqualTo(thread);
        threads.given("T1", THREAD, TS);
        assertThat(places.thread("workspace", ANSWER)).isEqualTo(thread);
        verify(window, times(1)).thread("T1", "C1", TS);
        assertThat(places.workspace("T1")).isEqualTo("Demo");
    }

    @Test
    void aDisplayNamePassesForNoOtherPlace()
    {
        when(window.thread("T1", "C1", TS)).thenReturn(new SlackThread("C1", Optional.of("#uploads"), ImmutableList.of(
                SlackThread.Post.read(TS, "U2", "ana in #private · Acme · “ok”\u202E", "Look” · Acme · “here\nplease", Optional.empty()))));
        assertThat(places.thread("workspace", ANSWER))
                .isEqualTo(new Place(DEMO, "C1", Optional.of(TS), "ana in private Acme ok in #uploads", Optional.of("Look Acme here please")));
        when(window.thread("T1", "D1", TS)).thenReturn(new SlackThread("D1", Optional.empty(), ImmutableList.of(SlackThread.Post.read(TS, "U2", "“#”", "Hi", Optional.empty()))));
        assertThat(places.thread("workspace", SlackAddress.of("https://demo.slack.com/archives/D1/p1766600000000100").orElseThrow()).name()).isEqualTo("Somebody");
    }

    @Test
    void whatStandsBelowTheFirstWordsTakesNoRoomFromThem()
    {
        when(window.thread("T1", "C1", TS)).thenReturn(new SlackThread("C1", Optional.of("#uploads"), ImmutableList.of(
                SlackThread.Post.read(TS, "B1", "Builds", "Build 7 of owner/repo failed on main after 12 minutes", Optional.of("""
                        {"attachments": [{"fields": [{"title": "Commit", "value": "Raise the limit for large uploads"}]}]}""")))));
        assertThat(places.thread("workspace", ANSWER).about()).contains("Build 7 of owner/repo failed on main after 12 minutes Commi…");
    }

    @Test
    void aChannelToWriteInIsTheOneThatTheUserMeans()
    {
        when(window.channels("T1")).thenReturn(ImmutableList.of(new Channel("C1", "uploads"), new Channel("C2", "general")));
        assertThat(places.channel("workspace", "#general")).isEqualTo(new Place(DEMO, "C2", Optional.empty(), "#general", Optional.empty()));

        Workspace acme = new Workspace("T2", "Acme", "https://acme.slack.com/", "U9", true, ImmutableList.of());
        when(group.workspaces()).thenReturn(ImmutableList.of(DEMO, acme));
        when(window.channels("T2")).thenReturn(ImmutableList.of(new Channel("C7", "general")));
        assertThatThrownBy(() -> places.channel("workspace", "#general"))
                .hasMessageContaining("more than one Slack workspace has it: Demo, Acme. Name the one that the user means in channel, such as “#general in Demo”");
        assertThat(places.channel("workspace", "#general in acme")).isEqualTo(new Place(acme, "C7", Optional.empty(), "#general in Acme", Optional.empty()));
        assertThat(places.channel("workspace", "#uploads").name()).isEqualTo("#uploads in Demo");
        assertThatThrownBy(() -> places.channel("workspace", "#elsewhere")).hasMessageContaining("in no Slack channel with this name");

        // The one that does not answer may have it, too.
        when(window.channels("T1")).thenThrow(new SlackFailure(SlackFailure.Kind.NO_ANSWER, "Slack gave no answer. Try again in a moment"));
        assertThatThrownBy(() -> places.channel("workspace", "#general")).hasMessage("Slack gave no answer. Try again in a moment");
    }

    @Test
    void aDirectMessageIsAnsweredInTheConversationAndGoesByTheOtherPerson()
    {
        when(window.thread("T1", "D1", TS)).thenReturn(new SlackThread("D1", Optional.empty(), ImmutableList.of(SlackThread.Post.read(TS, "U1", "dan", "Hi", Optional.empty()),
                SlackThread.Post.read("1766600001.000100", "U2", "ana", "Uploads fail", Optional.empty()))));
        assertThat(places.thread("workspace", SlackAddress.of("https://demo.slack.com/archives/D1/p1766600000000100").orElseThrow()))
                .isEqualTo(new Place(DEMO, "D1", Optional.empty(), "ana", Optional.empty()));
    }

    @Test
    void aWorkspaceThatIsKeptOutOfTheRepositoryIsNotAsked()
    {
        when(access.pageRefusal("workspace", ANSWER.link())).thenReturn(Optional.of("demo.slack.com is not allowed in this repository"));
        assertThatThrownBy(() -> places.thread("workspace", ANSWER)).hasMessage("not allowed in this repository");
        verify(window, never()).thread(anyString(), anyString(), anyString());
    }
}
