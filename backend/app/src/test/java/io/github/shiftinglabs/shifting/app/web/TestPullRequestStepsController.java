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
import org.junit.jupiter.api.Test;
import org.mockito.InOrder;
import org.springframework.test.web.servlet.MockMvc;

import static org.mockito.Mockito.inOrder;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;
import static org.springframework.test.web.servlet.setup.MockMvcBuilders.standaloneSetup;

class TestPullRequestStepsController
{
    private static final String PATH = "/api/workspaces/ws1/pull-requests/40/ticket-news";

    private final PullRequestTickets tickets = mock(PullRequestTickets.class);
    private final MockMvc mvc = standaloneSetup(new PullRequestStepsController(mock(), mock(), mock(), mock(), tickets)).build();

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
