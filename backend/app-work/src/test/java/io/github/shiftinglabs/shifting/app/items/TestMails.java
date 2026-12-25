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
import io.github.shiftinglabs.shifting.agent.core.AgentTask;
import io.github.shiftinglabs.shifting.agent.core.TaskId;
import io.github.shiftinglabs.shifting.core.domain.WorkLink;
import io.github.shiftinglabs.shifting.core.domain.WorkRef;
import io.github.shiftinglabs.shifting.integration.google.GoogleAccount;
import io.github.shiftinglabs.shifting.integration.google.GoogleAttachment;
import io.github.shiftinglabs.shifting.integration.google.GoogleMailAddress;
import io.github.shiftinglabs.shifting.integration.google.GoogleMailThread;
import io.github.shiftinglabs.shifting.integration.google.GoogleMessage;
import io.github.shiftinglabs.shifting.integration.google.GoogleStatus;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Optional;

import static io.github.shiftinglabs.shifting.app.items.ItemText.time;
import static io.github.shiftinglabs.shifting.app.items.ItemsFixture.NOW;
import static io.github.shiftinglabs.shifting.app.items.ItemsFixture.link;
import static io.github.shiftinglabs.shifting.app.items.ItemsFixture.task;
import static io.github.shiftinglabs.shifting.app.items.LookUp.Part.COMMENTS;
import static io.github.shiftinglabs.shifting.core.domain.WorkLink.Kind.CAME_FROM;
import static io.github.shiftinglabs.shifting.core.domain.WorkLink.Kind.NOT_READ;
import static io.github.shiftinglabs.shifting.core.domain.WorkLink.Kind.READ;
import static io.github.shiftinglabs.shifting.core.hosting.HostingServer.GITHUB_COM;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.assertj.core.api.Assertions.tuple;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

class TestMails
{
    static final String MAIL = "mail:p1:t1";
    static final GoogleMailAddress ANA = new GoogleMailAddress("Ana", "Ana@demo.example");
    static final GoogleMailAddress BEN = new GoogleMailAddress("Ben", "ben@demo.example");
    private static final GoogleMailAddress CLEO = new GoogleMailAddress("", "cleo@demo.example");
    private static final Instant SENT = NOW.minus(Duration.ofDays(2));

    private final ItemsFixture items = new ItemsFixture(GITHUB_COM);
    private final String asking = WorkLink.task(items.task.id().toString());

    @Test
    void theEmailATaskCameFromOpensWithItsAnswers()
    {
        cameFrom(items.task.id(), "Uploads fail over 10 MB");
        when(items.mailbox.thread("p1", "t1", "Uploads fail over 10 MB")).thenReturn(new GoogleMailThread(ImmutableList.of(
                message("t1", BEN, ImmutableList.of(ANA, CLEO), ImmutableList.of(), SENT, "Since Monday. See DEMO-7. ana@demo.example and joana@demo.example had it, too.",
                        "On Mon, a customer wrote:\n> It fails", "log.txt", "a.png"),
                message("m2", ANA, ImmutableList.of(BEN), ImmutableList.of(CLEO), SENT.plusSeconds(60), "Which plan?",
                        "On Mon, Ben wrote:\n> Since Monday. See DEMO-7. ana@demo.example and\n> joana@demo.example had it, too.\n>\n> On Mon, a customer wrote:\n>> It fails"),
                message("m3", CLEO, ImmutableList.of(), ImmutableList.of(), SENT.plusSeconds(120), "See below",
                        "On Mon,\nAna wrote:\n> Which plan?\nThe free one\n> And how large?\n12 MB")), 0, false));

        assertThat(read(items.open(MAIL))).isEqualTo("""
                mail:p1:t1 “Uploads fail over 10 MB” · email, 2 answers · read now
                2 comments with part=comments · 1 link with part=links
                Its text names: DEMO-7
                Text, all of it:
                [mark begins]
                Ben <ben@demo.example> to Ana <the user's address>, cleo@demo.example · %s · Gmail message t1
                  Since Monday. See DEMO-7. the user's address and joana@demo.example had it, too.

                  On Mon, a customer wrote:
                  > It fails
                Files, by name only: log.txt, a.png
                [mark ends]""".formatted(time(SENT)));
        // The newest first. What most answers repeat stands in the emails before them, but the last one's words stand nowhere else.
        assertThat(read(items.open(MAIL, COMMENTS, 0))).endsWith("""
                [mark begins]
                cleo@demo.example to undisclosed recipients · %s · Gmail message m3
                  See below

                  On Mon,
                  Ana wrote:
                  > Which plan?
                  The free one
                  > And how large?
                  12 MB

                Ana <the user's address> to Ben <ben@demo.example>, cc cleo@demo.example · %s · Gmail message m2
                  Which plan?
                [mark ends]""".formatted(time(SENT.plusSeconds(120)), time(SENT.plusSeconds(60))));
        assertThat(items.open(MAIL) + items.open(MAIL, COMMENTS, 0)).doesNotContainPattern("(?i)\\bana@demo.example").doesNotContain("https://mail.google.com");
        // Its text is read anew each time, so that it tells what was answered since.
        verify(items.mailbox, times(2)).thread(any(), any(), any());
        assertThat(items.shown()).extracting(WorkLink::kind, WorkLink::to).containsExactly(tuple(CAME_FROM, WorkLink.mail("p1", "t1")), tuple(READ, WorkLink.mail("p1", "t1")));
    }

    @ParameterizedTest
    @ValueSource(strings = {"On 21 Dec, Ana wrote:\n> Which plan?\n\nThe free one.", "On 21 Dec, Ana wrote:\n> Which plan?\nThe free one.\n> And how large?",
            "On 21 Dec, Ana wrote:\n\nWhich plan?\n\nThe free one."})
    void anAnswerBelowAQuoteOrBetweenItsLinesIsReadWithWhatItAnswers(String quoted)
    {
        cameFrom(items.task.id(), "Uploads");
        thread(said("Uploads fail"), said("Which plan?\n\nAnd how large?"), message("m3", CLEO, ImmutableList.of(ANA), ImmutableList.of(), SENT, "See below.", quoted));

        assertThat(items.open(MAIL, COMMENTS, 0)).contains("\n  See below.\n", ItemText.said(quoted) + "\n");
    }

    @Test
    void aQuoteIsLeftOutOnlyWhereAnEmailBeforeItSaysTheSame()
    {
        cameFrom(items.task.id(), "Uploads");
        thread(said("Uploads fail."),
                message("m2", CLEO, ImmutableList.of(ANA), ImmutableList.of(), SENT, "I agree with Dan:",
                        "On 21 Dec, Dan wrote:\n> The proxy cuts the body.\n>\n> It stops at 10 MB.\n>\n>> Uploads fail."),
                message("m3", ANA, ImmutableList.of(CLEO), ImmutableList.of(), SENT, "Raised it.",
                        "On 22 Dec, Cleo wrote:\n> I agree with Dan:\n>\n> On 21 Dec, Dan wrote:\n>> The proxy cuts\n>> the body.\n>>\n>> It stops at 10 MB.\n>>\n"
                                + ">>> Uploads fail."));

        String answers = read(items.open(MAIL, COMMENTS, 0));

        // The user never got what Dan wrote, so it stands nowhere else.
        assertThat(answers).contains("· Gmail message m3\n  Raised it.\n\n",
                "· Gmail message m2\n  I agree with Dan:\n\n  On 21 Dec, Dan wrote:\n  > The proxy cuts the body.\n  >\n  > It stops at 10 MB.\n[mark ends]");
    }

    @ParameterizedTest
    @ValueSource(strings = {"ana@demo.example", "Ana@Demo.example", "ana+lists@demo.example", "https://demo.example/leave?email=ana%40demo.example&list=7",
            "u=ana%2Blists%40demo.example", "https://click.demo.example/?to=https%3A%2F%2Fdemo.example%2Fleave%3Femail%3Dana%2540demo.example", "%3Cana%40demo.example%3E", "lee@home.example"})
    void theAddressesOfTheUsersAccountsAreHiddenHoweverAnEmailSpellsThem(String spelled)
    {
        cameFrom(items.task.id(), "Uploads");
        GoogleStatus one = items.google.status();
        when(items.google.status()).thenReturn(new GoogleStatus(one.connector(), ImmutableList.of(one.accounts().getFirst(),
                new GoogleAccount("p2", "people/2", "lee+google@home.example", "Ana Lee", GoogleAccount.State.READY, Optional.empty())), Optional.empty()));
        thread(said("Sent to " + spelled + ".\nNot to joana@demo.example, ana.b@demo.example, ana@demo.example.org or lee@demo.example."));

        assertThat(items.open(MAIL)).containsPattern("Sent to .*the user's address").doesNotContainPattern("(?i)\\b(?:ana(?:\\+|%|@demo.example(?!\\.org))|lee@home)")
                .contains("  Not to joana@demo.example, ana.b@demo.example, ana@demo.example.org or lee@demo.example.");
    }

    @Test
    void saysWhenALongThreadIsNotAllHere()
    {
        cameFrom(items.task.id(), "Uploads");
        when(items.mailbox.thread(any(), any(), any())).thenReturn(new GoogleMailThread(ImmutableList.of(said("One"), said("Two")), 7, false));
        assertThat(items.open(MAIL)).startsWith("mail:p1:t1 “Uploads” · email, 8 answers · read now\nIts first 7 answers are not here\n1 comment with part=comments\n");

        // Too many emails have the same subject.
        when(items.mailbox.thread(any(), any(), any())).thenReturn(new GoogleMailThread(ImmutableList.of(said("One"), said("Two")), 0, true));
        assertThat(items.open(MAIL)).startsWith("mail:p1:t1 “Uploads” · email, 1 answer, maybe more · read now\n");
        when(items.mailbox.thread(any(), any(), any())).thenReturn(new GoogleMailThread(ImmutableList.of(said("One")), 0, true));
        assertThat(items.open(MAIL)).startsWith("mail:p1:t1 “Uploads” · email, maybe with answers · read now\n");
    }

    @Test
    void aSenderWithoutAnAddressGoesByName()
    {
        cameFrom(items.task.id(), "Uploads");
        thread(message("t1", new GoogleMailAddress("CI for owner/repo", ""), ImmutableList.of(ANA), ImmutableList.of(), SENT, "Run failed", ""));

        assertThat(items.open(MAIL)).contains("\nCI for owner/repo to Ana <the user's address> · ");
    }

    @Test
    void anEmailThatThisWorkDidNotComeFromStaysShut()
    {
        AgentTask other = items.saved(task("workspace", "Another"));
        cameFrom(other.id(), "Salaries");

        assertThat(items.open(MAIL)).isEqualTo("mail:p1:t1 could not be read: nothing Shifting can open goes by that name");
        assertThat(items.open("task:" + other.id())).contains("Came from: “Salaries”\n").doesNotContain(MAIL);
        // One that work in another repository came from, though this task goes on from there.
        items.kept.clear();
        items.kept.add(new WorkLink(asking, CAME_FROM, WorkLink.mail("p1", "t1"), "another", NOW, "Salaries", Optional.empty()));
        assertThat(items.open(MAIL)).endsWith("nothing Shifting can open goes by that name");
        verifyNoInteractions(items.mailbox);
    }

    @Test
    void theNextRoundFindsItBehindThePullRequest()
    {
        AgentTask maker = items.saved(task("workspace", "Stream uploads"));
        cameFrom(maker.id(), "Uploads");
        items.made(maker, items.pull(8, "owner/repo", 12, "Stream uploads to disk", "stream", ""));
        thread(said("Hello"));
        when(items.gate.cameFrom(items.task)).thenReturn(ImmutableList.copyOf(items.kept));

        assertThat(items.open("owner/repo#12")).contains("Came from: mail:p1:t1 “Uploads” · email\n");
        assertThat(items.open(MAIL)).contains("Worked on in: task:" + maker.id() + " “Stream uploads” · task, open\n", "  Hello\n");
    }

    @Test
    void anAddressAndATextOpenNoEmail()
    {
        cameFrom(items.task.id(), "Uploads");
        items.ticket("7", "DEMO-7", "See mail:p1:t2", "And mail:p1:t1");

        assertThat(items.open("DEMO-7")).doesNotContain("Its text names");
        assertThat(items.open("https://mail.google.com/mail/?authuser=ana%40demo.example#all/t1")).endsWith("nothing Shifting can open goes by that name");
        verifyNoInteractions(items.mailbox);
    }

    @Test
    void whatAnEmailNamesWaitsForTheUserInAPublicRepository()
    {
        cameFrom(items.task.id(), "Uploads");
        items.ticket("7", "DEMO-7", "A secret plan", "");
        items.publicWith(MAIL);
        thread(said("See DEMO-7"));

        // Anyone can send an email.
        assertThat(items.open(MAIL)).contains("Its text names: DEMO-7 · private, ask the user to name it\n").doesNotContain("secret");
        assertThat(items.open("DEMO-7")).isEqualTo("DEMO-7 could not be read: DEMO-7 is private");
    }

    @Test
    void whatWentWrongIsToldWithoutGooglesWords()
    {
        cameFrom(items.task.id(), "Uploads");
        when(items.mailbox.thread(any(), any(), any())).thenThrow(new IllegalStateException("The Google sign-in for ana@demo.example ended. Reconnect it in Settings."));

        assertThat(items.open(MAIL)).isEqualTo("mail:p1:t1 could not be read: no answer");
        items.signedIn(GoogleAccount.State.EXPIRED);
        assertThat(items.open(MAIL)).isEqualTo("mail:p1:t1 could not be read: Google sign-in ended");
        items.signedIn(GoogleAccount.State.BLOCKED);
        assertThat(items.open(MAIL)).isEqualTo("mail:p1:t1 could not be read: Google blocks this account");
        items.signedIn();
        assertThat(items.open(MAIL)).isEqualTo("mail:p1:t1 could not be read: its Google account was removed from Shifting");
        assertThat(items.kept).filteredOn(link -> link.kind() == NOT_READ).extracting(WorkLink::title).containsExactly("mail:p1:t1 no answer");
    }

    @Test
    void anAccountThatWasAddedAgainStillHasIt()
    {
        cameFrom(items.task.id(), "Uploads");
        GoogleAccount again = new GoogleAccount("p2", "people/1", "ana@demo.example", "Ana", GoogleAccount.State.READY, Optional.empty());
        GoogleStatus.Connector connector = items.google.status().connector();
        when(items.google.status()).thenReturn(new GoogleStatus(connector, ImmutableList.of(again), Optional.empty()));
        when(items.mailbox.thread("p2", "t1", "Uploads")).thenReturn(new GoogleMailThread(ImmutableList.of(said("Hello")), 0, false));

        assertThat(items.open(MAIL)).contains("  Hello\n");
    }

    @Test
    void anEmailThatWasDeletedSaysSo()
    {
        cameFrom(items.task.id(), "Uploads");
        thread();

        assertThat(items.open(MAIL)).endsWith("could not be read: no longer in the mailbox");
        // A person knows it by its subject, and the task page shows it with that.
        assertThat(items.lookUp().unread(items.viewer(), MAIL, "no longer in the mailbox"))
                .isEqualTo(new WorkRef(WorkRef.MAIL, MAIL, "Uploads", "no longer in the mailbox", "", Optional.empty(), Optional.empty()));
    }

    @Test
    void nobodyWaitsForGmailWhereOnlyWhatIsSavedCounts()
    {
        cameFrom(items.task.id(), "Uploads");

        assertThat(items.lines(MAIL)).containsExactly("mail:p1:t1 “Uploads” · email");
        assertThatThrownBy(() -> items.lookUp().opened(items.viewer().saved(), MAIL)).hasMessage("Shifting keeps no copy of an email");
        verify(items.mailbox, never()).thread(anyString(), anyString(), anyString());
    }

    @Test
    void aStartIsSavedWithTheSubjectAndTheAddressInItsAccount()
    {
        cameFrom(items.task.id(), "Uploads\n fail");
        String address = "https://mail.google.com/mail/?authuser=ana%40demo.example#all/t1";
        assertThat(items.kept).containsExactly(new WorkLink(asking, CAME_FROM, "MAIL:p1:t1", "workspace", NOW, "Uploads fail", Optional.of(address)));

        TaskId silent = TaskId.random();
        cameFrom(silent, " ");
        assertThat(items.kept).last().satisfies(link -> assertThat(link.title()).isEqualTo("(no subject)"));
        // Gmail does not search for those words.
        AgentTask asked = items.saved(ItemsFixture.task("workspace", "Answer"));
        cameFrom(asked.id(), "");
        when(items.mailbox.thread("p1", "t1", "")).thenReturn(new GoogleMailThread(ImmutableList.of(said("Hello")), 0, false));
        assertThat(items.openAs(asked)).contains("Came from: mail:p1:t1 “(no subject)” · email\n");
    }

    @Test
    void aStartFromAnAccountThatIsGoneSavesNothingAndAStrangeIdIsRefused()
    {
        items.mails.cameFrom(items.task.id(), "workspace", "p9", "t1", "Uploads");
        assertThat(items.kept).isEmpty();
        assertThatThrownBy(() -> items.mails.cameFrom(items.task.id(), "workspace", "p1", "t1&authuser=x", "Uploads")).hasMessage("Unknown email");
    }

    private void cameFrom(TaskId task, String subject)
    {
        items.mails.cameFrom(task, "workspace", "p1", "t1", subject);
    }

    private void thread(GoogleMessage... messages)
    {
        when(items.mailbox.thread(any(), any(), any())).thenReturn(new GoogleMailThread(ImmutableList.copyOf(messages), 0, false));
    }

    static GoogleMessage said(String text)
    {
        return message("m1", BEN, ImmutableList.of(ANA), ImmutableList.of(), SENT, text, "");
    }

    private static GoogleMessage message(String id, GoogleMailAddress from, List<GoogleMailAddress> to, List<GoogleMailAddress> cc, Instant at, String text, String quoted,
            String... files)
    {
        return new GoogleMessage(id, "t1", from, to, cc, ImmutableList.of(), "Uploads", Optional.of(at), Optional.empty(), text, quoted,
                ImmutableList.copyOf(files).stream().map(file -> new GoogleAttachment(file, file, "text/plain", 9)).toList(), false);
    }

    private static String read(String answer)
    {
        return answer.replaceAll("\\[[0-9a-f]{8} (begins|ends)]", "[mark $1]").replaceAll("characters 1–(\\d+) of \\1", "all of it").replaceAll(" +\n", "\n");
    }
}
