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
package io.github.shiftinglabs.shifting.core.domain;

import com.google.common.collect.ImmutableList;
import io.github.shiftinglabs.shifting.core.domain.StepAction.Email;
import io.github.shiftinglabs.shifting.core.domain.StepAction.NewTicket;
import io.github.shiftinglabs.shifting.core.domain.StepAction.NextTask;
import io.github.shiftinglabs.shifting.core.domain.StepAction.SlackMessage;
import io.github.shiftinglabs.shifting.core.domain.StepAction.TicketComment;
import org.junit.jupiter.api.Test;

import java.util.List;
import java.util.Optional;
import java.util.stream.IntStream;

import static com.google.common.collect.ImmutableList.toImmutableList;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class TestStepAction
{
    private static final String URL = "https://github.com/owner/repo/pull/40";

    @Test
    void theAddressStandsWhereverTheWordsNameThePullRequest()
    {
        assertThat(new NewTicket("connection", "cloud", "DEMO", "10001", "After {pull request}", "See {pull request}", Optional.empty()).withPullRequest(URL))
                .isEqualTo(new NewTicket("connection", "cloud", "DEMO", "10001", "After " + URL, "See " + URL, Optional.empty()));
        List<String> cleo = ImmutableList.of("cleo@demo.example");
        assertThat(new Email("ana@demo.example", cleo, ImmutableList.of(), "Merged: {pull request}", "See {pull request}").withPullRequest(URL))
                .isEqualTo(new Email("ana@demo.example", cleo, ImmutableList.of(), "Merged: " + URL, "See " + URL));
    }

    @Test
    void wordsThatWouldBeTooLongWithItStayAsTheyAre()
    {
        SlackMessage message = new SlackMessage("T1", "C1", Optional.empty(), "ana in #uploads", "{pull request}" + "x".repeat(4980));
        assertThat(message.withPullRequest(URL)).isEqualTo(message);
        assertThat(message.withPullRequest("#")).isNotEqualTo(message);
    }

    @Test
    void anEmailGoesToAsManyPeopleAsTheMailboxTakes()
    {
        List<String> people = IntStream.range(0, 100).mapToObj(number -> "person" + number + "@demo.example").collect(toImmutableList());
        List<String> others = IntStream.range(100, 200).mapToObj(number -> "person" + number + "@demo.example").collect(toImmutableList());
        assertThat(new Email("ana@demo.example", people, others, "Upload limits", "20 MB works now.").cc()).hasSize(100);
        List<String> more = ImmutableList.<String>builder().addAll(people).add("cleo@demo.example").build();
        assertThatThrownBy(() -> new Email("ana@demo.example", more, ImmutableList.of(), "Upload limits", "20 MB works now.")).hasMessageContaining("100");
        assertThatThrownBy(() -> new Email("ana@demo.example", ImmutableList.of(), people, "Upload limits", "20 MB works now.")).hasMessageContaining("100");
    }

    @Test
    void aStepHoldsNothingThatTheUserCouldNotSee()
    {
        String hidden = "\u202E\u200B" + Character.toString(0xE0061);
        Email email = new Email("ana@demo.example" + hidden, ImmutableList.of("cleo" + hidden + "@demo.example"), ImmutableList.of("CLEO@demo.example" + hidden), "Limits" + hidden,
                "20 MB" + hidden + " work.");
        assertThat(email).isEqualTo(new Email("ana@demo.example", ImmutableList.of("cleo@demo.example"), ImmutableList.of(), "Limits", "20 MB work."));
        assertThat(new SlackMessage("T1", "C1", Optional.empty(), "ana" + hidden, "It works." + hidden))
                .isEqualTo(new SlackMessage("T1", "C1", Optional.empty(), "ana", "It works."));
        assertThat(new TicketComment("jira", "cloud", "7", "DEMO-7", "Merged." + hidden).text()).isEqualTo("Merged.");
        assertThat(new NewTicket("jira", "cloud", "DEMO", "Task", "Docs" + hidden, hidden, Optional.empty()))
                .isEqualTo(new NewTicket("jira", "cloud", "DEMO", "Task", "Docs", "", Optional.empty()));
        assertThat(new NextTask("Docs" + hidden, "Go on" + hidden, Optional.empty(), Optional.empty(), Optional.empty(), Optional.empty()).text()).isEqualTo("Go on");
        assertThatThrownBy(() -> new TicketComment("jira", "cloud", "7", "DEMO-7", hidden)).hasMessageContaining("text is blank");
    }

    @Test
    void anEmailGoesToNobodyTwice()
    {
        Email email = new Email("ana@demo.example", ImmutableList.of("cleo@demo.example", "Cleo@demo.example", "ben@demo.example"),
                ImmutableList.of("BEN@demo.example", "dan@demo.example"), "Upload limits", "20 MB works now.");
        assertThat(email.to()).containsExactly("cleo@demo.example", "ben@demo.example");
        assertThat(email.cc()).containsExactly("dan@demo.example");
    }

    @Test
    void aStrangerAtAPublicMailServiceIsNoColleague()
    {
        for (String from : ImmutableList.of("demo-dan@gmail.com", "demo-dan@Outlook.com", "demo-dan@hotmail.co.uk", "demo-dan@yahoo.com.sg")) {
            String stranger = "demo-cleo" + from.substring(from.indexOf('@'));
            assertThat(Email.people(ImmutableList.of(stranger, "ana@demo.example"), ImmutableList.of(), Email.namesFor(from))).isEqualTo(stranger + " and ana@demo.example");
        }
        assertThat(Email.people(ImmutableList.of("cleo@demo.example"), ImmutableList.of("demo-eve@gmail.com"), Email.namesFor("dan@demo.example")))
                .isEqualTo("cleo (copy to demo-eve@gmail.com)");
        // A company's own site can be called live.
        assertThat(Email.namesFor("dan@live.demo.example").apply("cleo@live.demo.example")).isEqualTo("cleo");
    }
}
