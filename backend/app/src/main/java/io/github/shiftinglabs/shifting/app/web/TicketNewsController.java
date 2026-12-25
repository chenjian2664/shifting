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

import io.github.shiftinglabs.shifting.app.items.PullRequestTickets;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;

import static java.util.Objects.requireNonNull;

/** The Jira tickets behind a pull request with how many of their comments are new, for the pull request's own page. */
@RestController
@RequestMapping("/api/workspaces/{workspaceId}/pull-requests/{number}/ticket-news")
public class TicketNewsController
{
    private final PullRequestTickets tickets;

    public TicketNewsController(PullRequestTickets tickets)
    {
        this.tickets = requireNonNull(tickets, "tickets is null");
    }

    /**
     * What is saved, at once. Jira is asked behind the answer, so the next one has what came of it.
     *
     * @param automatic whether the open page asks by itself, which leaves Jira alone in quiet hours
     */
    @GetMapping
    public List<PullRequestTickets.News> news(@PathVariable String workspaceId, @PathVariable int number, @RequestParam(defaultValue = "false") boolean automatic)
    {
        List<PullRequestTickets.News> saved = tickets.newComments(workspaceId, number);
        tickets.opened(workspaceId, number, automatic);
        return saved;
    }
}
