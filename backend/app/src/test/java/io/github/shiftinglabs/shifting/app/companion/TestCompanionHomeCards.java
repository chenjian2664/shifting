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
package io.github.shiftinglabs.shifting.app.companion;

import com.google.common.collect.ImmutableList;
import io.github.shiftinglabs.shifting.app.agenda.AgendaView;
import io.github.shiftinglabs.shifting.app.companion.CompanionHomeContract.Card;
import io.github.shiftinglabs.shifting.app.companion.CompanionHomeContract.Fact;
import io.github.shiftinglabs.shifting.app.companion.CompanionHomeContract.Option;
import io.github.shiftinglabs.shifting.core.domain.AgendaTarget;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

import java.util.Collections;
import java.util.Optional;

import static org.assertj.core.api.Assertions.assertThat;

class TestCompanionHomeCards
{
    @Test
    void aCardKeepsNoMoreThanThePhoneShows()
    {
        Card card = Card.saying("card", "failed", CompanionHomeSubjects.task("waiting", "Reader", Optional.empty(), Optional.empty()), "x".repeat(500))
                .facts(Collections.nCopies(5, new Fact("clock", "no output 5 min", "warn", false))).options(Collections.nCopies(5, Option.dismiss("card")))
                .context(ImmutableList.of(" ", "1", "2", "3", "4", "5", "6", "7")).build();

        assertThat(card.verdict()).hasSize(400);
        assertThat(card.facts()).hasSize(3);
        assertThat(card.options()).hasSize(3);
        assertThat(card.context()).containsExactly("1", "2", "3", "4", "5", "6");
    }

    /** A pick and a card of the waiting queue take the same step, but start a task, mark a draft ready and answer someone in their own way. */
    @ParameterizedTest
    @CsvSource({
            "start, start, Start, startTask, Start a task",
            "mark_ready, open, Open, markReady, Mark ready",
            "answer, open, Open, open, Reply",
            "reply, open, Reply, open, Reply",
            "re_review, review, Re-review, review, Re-review",
            "rerun, rerun, Rerun checks, rerun, Rerun checks",
            "merge, merge, Merge, merge, Merge",
            "fix, open, Open, open, Open"})
    void aPickAndAQueueCardTakeTheItemsStep(String action, String pick, String pickLabel, String queue, String queueLabel)
    {
        boolean starts = action.equals("start");
        AgendaView.Item item = item(starts ? "issue:owner/repo#61" : "pr:owner/repo#41", action,
                starts ? AgendaTarget.issue("owner/repo", 61, "workspace") : AgendaTarget.pull(7, "owner/repo", 41, Optional.of("workspace")));

        assertThat(CompanionHomeQueueCards.step(item, true)).extracting(Option::id, Option::label).containsExactly(pick, pickLabel);
        assertThat(CompanionHomeQueueCards.step(item, false)).extracting(Option::id, Option::label).containsExactly(queue, queueLabel);
    }

    private static AgendaView.Item item(String ref, String action, AgendaTarget target)
    {
        return new AgendaView.Item(ref, "focus", action, "Manifest reads time out", "reported twice this week", Optional.empty(), Optional.of("workspace"), target,
                Optional.empty(), Optional.empty(), Optional.empty(), Optional.empty(), "open", true, Optional.empty(), Optional.empty(), Optional.empty(), Optional.empty(),
                Optional.empty(), Optional.empty(), Optional.empty());
    }
}
