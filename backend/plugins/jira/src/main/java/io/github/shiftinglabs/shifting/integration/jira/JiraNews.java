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
package io.github.shiftinglabs.shifting.integration.jira;

import com.google.common.collect.ImmutableList;

import java.time.Instant;
import java.util.List;

import static io.github.shiftinglabs.shifting.core.domain.Checks.checkText;
import static java.util.Objects.requireNonNull;

/** What happened on listed tickets, and when the user last looked at each. */
public interface JiraNews
{
    /**
     * What changed on these tickets lately, newest first. With {@code refresh} the ones that moved since their last read are asked for in Jira;
     * the others answer from what is saved. A ticket that is not saved is left out.
     */
    List<TicketNews> news(String connectionId, String cloudId, List<String> issueIds, boolean refresh);

    /** The user has seen these tickets as they are now. Answers with what each said before. */
    List<TicketNews> looked(String connectionId, String cloudId, List<String> issueIds);

    /** How many comments others wrote on a saved ticket since the user last opened it in Shifting or, when they never did, since {@code began}. */
    int unseenComments(JiraIssue ticket, Instant began);

    /**
     * How many comments by others on a saved ticket Shifting first read after one time and until another, which can be long after they were
     * written. Those of the ticket's first read count from when they were written.
     */
    int commentsReadBetween(JiraIssue ticket, Instant after, Instant until);

    /**
     * What one ticket's news are.
     *
     * @param lookedAt when the user last looked; before their first look, a day before the site's news were first read
     */
    record TicketNews(String issueId, Instant lookedAt, List<JiraChange> changes)
    {
        public TicketNews
        {
            checkText(issueId, "issueId");
            requireNonNull(lookedAt, "lookedAt is null");
            changes = ImmutableList.copyOf(changes);
        }
    }
}
