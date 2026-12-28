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
import com.google.common.collect.ImmutableSet;
import io.github.shiftinglabs.shifting.agent.core.AgentTask;
import io.github.shiftinglabs.shifting.agent.core.AgentTurnService;
import io.github.shiftinglabs.shifting.agent.core.DevelopmentAutomation;
import io.github.shiftinglabs.shifting.agent.core.SentWords;
import io.github.shiftinglabs.shifting.agent.core.StartAgentTurnCommand;
import io.github.shiftinglabs.shifting.agent.core.TaskId;
import io.github.shiftinglabs.shifting.agent.core.store.AgentTaskStore;
import io.github.shiftinglabs.shifting.agent.core.store.AgentTurnStore;
import io.github.shiftinglabs.shifting.app.agent.InteractiveAgentTaskCreator;
import io.github.shiftinglabs.shifting.app.agent.InteractiveTaskNaming;
import io.github.shiftinglabs.shifting.app.items.HeldSources;
import io.github.shiftinglabs.shifting.app.items.HeldSources.Source;
import io.github.shiftinglabs.shifting.app.items.SentSources;
import io.github.shiftinglabs.shifting.app.service.settings.AppSettingsService;
import io.github.shiftinglabs.shifting.app.service.settings.ModelSettingsService;
import io.github.shiftinglabs.shifting.app.service.settings.SourceLimit;
import io.github.shiftinglabs.shifting.app.workspace.TaskPullRequestOwnership;
import io.github.shiftinglabs.shifting.core.domain.PullRequest;
import io.github.shiftinglabs.shifting.core.domain.PullRequestStep;
import io.github.shiftinglabs.shifting.core.domain.PullRequestStep.Author;
import io.github.shiftinglabs.shifting.core.domain.PullRequestStep.Moment;
import io.github.shiftinglabs.shifting.core.domain.PullRequestStep.State;
import io.github.shiftinglabs.shifting.core.domain.StepAction.Draft;
import io.github.shiftinglabs.shifting.core.domain.StepAction.NextTask;
import io.github.shiftinglabs.shifting.core.domain.WorkLink;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.mockito.MockMakers;

import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.Set;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.argThat;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.atLeastOnce;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;
import static org.mockito.Mockito.withSettings;

class TestNextTaskStep
{
    private static final Instant NOW = Instant.parse("2026-11-15T12:00:00Z");
    private static final String TEXT = "Go on with what DEMO-9 says: let each plan have its own limit.";
    private static final String TICKET = "[Limit by plan DEMO-9](jira:cloud:10044)";
    private static final String ISSUE = "[Uploads fail #12](issue:owner/repo#12)";
    private static final Optional<String> PLANNER = Optional.of(TaskId.random().toString());

    private final AgentTurnService turnService = mock(AgentTurnService.class);
    private final TaskPullRequestOwnership ownership = mock(TaskPullRequestOwnership.class);
    private final HeldSources held = mock(HeldSources.class);
    private final AppSettingsService settings = mock(AppSettingsService.class);
    private final PullRequest pull = mock(PullRequest.class, withSettings().mockMaker(MockMakers.INLINE));
    private final TaskId next = TaskId.random();
    private final InteractiveAgentTaskCreator creator = mock(InteractiveAgentTaskCreator.class, withSettings().mockMaker(MockMakers.INLINE));
    private final AgentTask task = mock(AgentTask.class, withSettings().mockMaker(MockMakers.INLINE));
    private final AgentTaskStore tasks = mock(AgentTaskStore.class);
    private final SentSources sources = mock(SentSources.class);
    private final PickedThings things = mock(PickedThings.class);
    private final NextTaskStep work = new NextTaskStep(creator, turnService, mock(AgentTurnStore.class), tasks, mock(ModelSettingsService.class), settings,
            mock(InteractiveTaskNaming.class), ownership, held, sources, things);

    @BeforeEach
    void setUp()
    {
        when(ownership.startedId(anyString(), any())).thenReturn(next);
        when(creator.createRelated(any(), anyString(), anyString(), any(), any(), anyString(), any())).thenReturn(task);
        when(task.id()).thenReturn(next);
        when(settings.developmentAutomation()).thenReturn(DevelopmentAutomation.DEFAULT);
        when(pull.repo()).thenReturn("owner/repo");
        when(pull.number()).thenReturn(40);
        when(pull.state()).thenReturn("merged");
    }

    @Test
    void whatTheUserPlannedByHandIsTheirsAsAWhole()
    {
        assertThat(started(step(Moment.MERGED, Optional.empty()))).isEqualTo(SentWords.typed(TEXT));
        verifyNoInteractions(held);
    }

    @Test
    void whatAnAgentPlannedStaysTheAgentsAlsoOnceTheUserCorrectedAWordOfIt()
    {
        Set<Source> had = ImmutableSet.of(new Source(SourceLimit.Kind.JIRA, "cloud"));
        when(held.sources("task:" + PLANNER.orElseThrow())).thenReturn(had);
        for (Author author : Author.values()) {
            SentWords message = started(step(Moment.MERGED, PLANNER).toBuilder().author(author).said(Optional.of("when this is merged, go on")).build());
            assertThat(message.words()).as("%s", author).isEmpty();
            assertThat(message.text()).isEqualTo("Shifting: owner/repo#40 merged. An agent planned this for then, as the user asked it to:\n\n" + TEXT);
        }
        // It may retell what its first task had read, whoever put its words last.
        verify(held, atLeastOnce()).tell(next, "workspace", had);
    }

    @Test
    void theNextAgentHearsHowThePullRequestStandsAndNotWhatItWasPlannedFor()
    {
        when(pull.state()).thenReturn("open");
        assertThat(started(step(Moment.OPENED, PLANNER)).text()).startsWith("Shifting: owner/repo#40 is open. An agent planned this, and the user agreed:\n\n");
        when(pull.state()).thenReturn("closed");
        assertThat(started(step(Moment.NOW, PLANNER)).text()).startsWith("Shifting: owner/repo#40 closed without a merge. An agent planned this, and the user agreed:\n\n");
        when(pull.state()).thenReturn("merged");
        assertThat(started(step(Moment.OPENED, PLANNER)).text()).startsWith("Shifting: owner/repo#40 merged. An agent planned this, and the user agreed:\n\n");
    }

    @Test
    void whatAnAgentWroteDownInATalkIsNeverTheUsersOnlyWhatTheyPickedIs()
    {
        PullRequestStep step = drafted(Optional.of(TICKET), ImmutableList.of(TICKET, ISSUE));

        SentWords message = started(step);

        assertThat(message.text()).isEqualTo("Shifting: owner/repo#40 merged. An agent wrote down what comes next in a talk with the user, and the user agreed:\n\n" + TEXT
                + "\n\nWhat it is about, as the user agreed: " + TICKET + ", " + ISSUE);
        assertThat(message.words()).isEqualTo(TICKET + ", " + ISSUE);
        verify(things).deliver(task, "jira:cloud:10044", TEXT);
    }

    @Test
    void whatTheUserPicksForAStepOfAnAgentsGoesAlongToo()
    {
        PullRequestStep step = drafted(Optional.of(TICKET), ImmutableList.of()).toBuilder().taskId(PLANNER).build();

        SentWords message = started(step);

        assertThat(message.text()).startsWith("Shifting: owner/repo#40 merged. An agent planned this for then, and the user agreed:\n\n");
        assertThat(message.words()).isEqualTo(TICKET);
    }

    @Test
    void aDraftWithoutPicksHasNoWordOfTheUsersAndDeliversNothing()
    {
        SentWords message = started(drafted(Optional.empty(), ImmutableList.of()));

        assertThat(message.words()).isEmpty();
        assertThat(message.text()).endsWith("and the user agreed:\n\n" + TEXT);
        verifyNoInteractions(things);
    }

    @Test
    void theTaskStartsAlsoWhenItsTicketIsGoneByThen()
    {
        doThrow(new IllegalArgumentException("What the task delivers is gone")).when(things).deliver(any(), anyString(), anyString());

        assertThat(started(drafted(Optional.of(TICKET), ImmutableList.of())).words()).isEqualTo(TICKET);
    }

    @Test
    void aSecondTryStartsTheTaskThatIsThereAlsoOnceThePullRequestMerged()
    {
        when(tasks.find(next)).thenReturn(Optional.of(task));

        started(drafted(Optional.of(TICKET), ImmutableList.of()));

        // Made anew it would be refused, since it was made while the pull request was open.
        verifyNoInteractions(creator);
    }

    @Test
    void whatTheRepositoryMayNotHaveIsRefusedAsTheStepIsAdded()
    {
        doThrow(new IllegalArgumentException("You keep DEMO out of this repository")).when(sources).check(eq("workspace"), argThat(words -> words.words().contains(TICKET)));

        assertThatThrownBy(() -> work.check("workspace", drafted(Optional.of(TICKET), ImmutableList.of()).action())).hasMessage("You keep DEMO out of this repository");
        NextTask alone = new NextTask("Limit by plan", "See " + TICKET, Optional.of("codex"), Optional.of("test-model"), Optional.empty(), Optional.empty());
        assertThatThrownBy(() -> work.check("workspace", alone)).hasMessage("You keep DEMO out of this repository");
    }

    private static PullRequestStep drafted(Optional<String> works, List<String> added)
    {
        PullRequestStep step = step(Moment.MERGED, Optional.empty());
        return step.toBuilder().action(new NextTask("Limit by plan", TEXT, Optional.of("codex"), Optional.of("test-model"), Optional.of("high"),
                Optional.of(new Draft(works, added)))).build();
    }

    /** The message that the next task starts with. */
    private SentWords started(PullRequestStep step)
    {
        assertThat(work.run(step, Optional.of(pull)).result()).contains("task:" + next);
        ArgumentCaptor<StartAgentTurnCommand> command = ArgumentCaptor.forClass(StartAgentTurnCommand.class);
        verify(turnService, atLeastOnce()).start(command.capture());
        return command.getValue().message();
    }

    private static PullRequestStep step(Moment moment, Optional<String> planner)
    {
        NextTask action = new NextTask("Limit by plan", TEXT, Optional.of("codex"), Optional.of("test-model"), Optional.of("high"), Optional.empty());
        return new PullRequestStep("s1", "workspace", Optional.of(WorkLink.pullRequest(8, 40)), planner, Optional.empty(), moment, action, Author.USER, Optional.empty(),
                State.STARTED, Optional.empty(), 1, Optional.empty(), Optional.empty(), 0, NOW, NOW);
    }
}
