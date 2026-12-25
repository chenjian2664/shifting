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
package io.github.shiftinglabs.shifting.app.web;

import com.google.common.collect.ImmutableList;
import io.github.shiftinglabs.shifting.app.items.PullRequestTickets;
import io.github.shiftinglabs.shifting.app.steps.PullRequestSteps;
import io.github.shiftinglabs.shifting.app.web.PullRequestStepsController.ChangedStep;
import io.github.shiftinglabs.shifting.core.domain.PullRequestStep;
import io.github.shiftinglabs.shifting.core.domain.PullRequestStep.Moment;
import io.github.shiftinglabs.shifting.core.domain.StepAction.TicketComment;
import org.assertj.core.api.ThrowableAssert.ThrowingCallable;
import org.junit.jupiter.api.Test;
import org.mockito.InOrder;
import org.mockito.MockMakers;
import org.springframework.test.web.servlet.MockMvc;

import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.inOrder;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoMoreInteractions;
import static org.mockito.Mockito.when;
import static org.mockito.Mockito.withSettings;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;
import static org.springframework.test.web.servlet.setup.MockMvcBuilders.standaloneSetup;

class TestPullRequestStepsController
{
    private static final String PATH = "/api/workspaces/ws1/pull-requests/40/ticket-news";

    private final PullRequestTickets tickets = mock(PullRequestTickets.class);
    private final PullRequestSteps steps = mock(PullRequestSteps.class);
    private final PullRequestStepsController controller = new PullRequestStepsController(mock(), steps, mock(), mock(), tickets);
    private final MockMvc mvc = standaloneSetup(controller).build();

    @Test
    void aStepIsAnsweredOnlyInItsOwnWorkspace()
    {
        PullRequestStep step = mock(PullRequestStep.class, withSettings().mockMaker(MockMakers.INLINE));
        when(step.workspaceId()).thenReturn("ws1");
        when(steps.require("s1")).thenReturn(step);
        ChangedStep change = new ChangedStep(3, Moment.MERGED, new TicketComment("jira", "cloud", "7", "DEMO-7", "Merged."));

        for (ThrowingCallable answer : ImmutableList.<ThrowingCallable>of(() -> controller.change("ws2", "s1", change), () -> controller.send("ws2", "s1", 3),
                () -> controller.found("ws2", "s1", 3), () -> controller.leaveOut("ws2", "s1", 3))) {
            assertThatThrownBy(answer).hasMessageContaining("another workspace");
        }
        verify(steps, times(4)).require("s1");
        verifyNoMoreInteractions(steps);

        controller.change("ws1", "s1", change);
        controller.send("ws1", "s1", 3);
        controller.found("ws1", "s1", 3);
        controller.leaveOut("ws1", "s1", 3);
        verify(steps).change("s1", 3, Moment.MERGED, change.action());
        verify(steps).send("s1", 3);
        verify(steps).found("s1", 3);
        verify(steps).leaveOut("s1", 3);
    }

    @Test
    void answersWithWhatIsSavedAndAsksJiraBehindIt()
            throws Exception
    {
        when(tickets.newComments("ws1", 40))
                .thenReturn(ImmutableList.of(new PullRequestTickets.News("DEMO-7", 2, "Uploads fail over 10 MB", "In progress", "account", "cloud", "7")));

        mvc.perform(get(PATH)).andExpect(status().isOk()).andExpect(content().json("""
                [{"key":"DEMO-7","count":2,"title":"Uploads fail over 10 MB","status":"In progress","connectionId":"account","cloudId":"cloud","issueId":"7"}]
                """, true));
        mvc.perform(get(PATH).param("automatic", "true")).andExpect(status().isOk());

        InOrder order = inOrder(tickets);
        order.verify(tickets).newComments("ws1", 40);
        order.verify(tickets).opened("ws1", 40, false);
        order.verify(tickets).newComments("ws1", 40);
        order.verify(tickets).opened("ws1", 40, true);
    }
}
