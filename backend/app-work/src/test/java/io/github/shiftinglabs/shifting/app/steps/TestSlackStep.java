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
package io.github.shiftinglabs.shifting.app.steps;

import com.google.common.collect.ImmutableList;
import io.github.shiftinglabs.shifting.app.service.settings.SourceAccess;
import io.github.shiftinglabs.shifting.app.slack.SlackFailure;
import io.github.shiftinglabs.shifting.app.slack.SlackGroup;
import io.github.shiftinglabs.shifting.app.slack.SlackGroup.Workspace;
import io.github.shiftinglabs.shifting.app.slack.SlackWindow;
import io.github.shiftinglabs.shifting.app.slack.SlackWindow.Posted;
import io.github.shiftinglabs.shifting.app.slack.SlackWindow.SignedIn;
import io.github.shiftinglabs.shifting.app.steps.StepWork.Outcome;
import io.github.shiftinglabs.shifting.core.domain.PullRequestStep;
import io.github.shiftinglabs.shifting.core.domain.PullRequestStep.Author;
import io.github.shiftinglabs.shifting.core.domain.PullRequestStep.Moment;
import io.github.shiftinglabs.shifting.core.domain.PullRequestStep.State;
import io.github.shiftinglabs.shifting.core.domain.StepAction.SlackMessage;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

import java.time.Instant;
import java.util.Optional;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class TestSlackStep
{
    private static final Workspace DEMO = new Workspace("T1", "Demo", "https://demo.slack.com/", "U1", true, ImmutableList.of());
    private static final SlackMessage MESSAGE = new SlackMessage("T1", "C1", Optional.of("1766600000.000100"), "ana in #uploads", "An upload over the limit says why now.");

    private static final Posted POSTED = new Posted("https://demo.slack.com/archives/C1/p1766600000000200", "1766600000.000200");

    private final SlackWindow window = mock(SlackWindow.class);
    private final SlackGroup group = mock(SlackGroup.class);
    private final SourceAccess access = mock(SourceAccess.class);
    private final SlackStep step = new SlackStep(window, group, access);

    @BeforeEach
    void signedIn()
    {
        when(group.workspaces()).thenReturn(ImmutableList.of(DEMO));
        when(window.workspaces()).thenReturn(new SignedIn(true, ImmutableList.of(DEMO)));
        when(access.pageRefusal(any(), any())).thenReturn(Optional.empty());
    }

    @Test
    void theMessageGoesOutAsItWasSaidAndLeadsBackToItself()
    {
        when(window.post("T1", "C1", Optional.of("1766600000.000100"), MESSAGE.text())).thenReturn(POSTED);

        assertThat(step.check("workspace", MESSAGE)).isEqualTo(MESSAGE);
        assertThat(run(MESSAGE)).isEqualTo(Outcome.done(Optional.of(POSTED.permalink())));
    }

    @Test
    void aTitleThatCallsEverybodyCallsNobody()
    {
        when(window.post(any(), any(), any(), any())).thenReturn(POSTED);

        run(new SlackMessage("T1", "C1", Optional.empty(), "#uploads", "Merged: <!channel> read Map<String, Integer> & <@U7>"));
        verify(window).post("T1", "C1", Optional.empty(), "Merged: &lt;!channel&gt; read Map&lt;String, Integer&gt; &amp; &lt;@U7&gt;");
    }

    @Test
    void itWaitsForTheWindowAndForTheSignIn()
    {
        assertThat(step.waitsFor(MESSAGE)).isEmpty();
        when(window.workspaces()).thenReturn(new SignedIn(true, ImmutableList.of()));
        assertThat(step.waitsFor(MESSAGE)).contains("Waits for a Slack page that is signed in to its workspace");
        when(window.workspaces()).thenReturn(new SignedIn(false, ImmutableList.of(DEMO)));
        assertThat(step.waitsFor(MESSAGE)).contains("Waits for a Slack page that is signed in to Demo");
    }

    @ParameterizedTest
    @CsvSource({"UNREACHABLE, PLANNED", "REFUSED, FAILED", "NO_ANSWER, UNSURE"})
    void onlyALostAnswerLeavesItOpenWhetherTheMessageIsThere(SlackFailure.Kind kind, State state)
    {
        when(window.post(any(), any(), any(), any())).thenThrow(new SlackFailure(kind, "Slack says why"));

        assertThat(run(MESSAGE)).extracting(Outcome::state, Outcome::detail).containsExactly(state, Optional.of("Slack says why"));
    }

    @Test
    void aWorkspaceThatTheUserKeepsFromTheRepositoryIsNotWrittenTo()
    {
        when(access.pageRefusal("workspace", "https://demo.slack.com/")).thenReturn(Optional.of("not allowed in this repository"));

        assertThatThrownBy(() -> step.check("workspace", MESSAGE)).isInstanceOf(IllegalArgumentException.class).hasMessage("not allowed in this repository");
        assertThat(run(MESSAGE)).isEqualTo(Outcome.failed("not allowed in this repository"));
        assertThatThrownBy(() -> step.check("workspace", new SlackMessage("T2", "C1", Optional.empty(), "#uploads", "Hello"))).hasMessageContaining("sign in there");
        verify(window, never()).post(any(), any(), any(), any());
    }

    private Outcome run(SlackMessage message)
    {
        Instant now = Instant.parse("2026-12-20T12:00:00Z");
        return step.run(new PullRequestStep("step-1", "workspace", Optional.of("PULL:1:40"), Optional.empty(), Optional.empty(), Moment.MERGED, message, Author.USER,
                Optional.empty(), State.STARTED, Optional.empty(), 1, Optional.empty(), Optional.empty(), 1, now, now), Optional.empty());
    }
}
