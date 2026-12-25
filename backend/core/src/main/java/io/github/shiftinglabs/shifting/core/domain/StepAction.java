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

import java.util.List;
import java.util.Optional;

import static com.google.common.base.Preconditions.checkArgument;
import static io.github.shiftinglabs.shifting.core.domain.Checks.checkOptionalText;
import static io.github.shiftinglabs.shifting.core.domain.Checks.checkText;

/**
 * What a {@link PullRequestStep} does, with all it needs to do it later without asking again. Its words can say {@link #PULL_REQUEST} where the
 * address of the pull request belongs, which may not exist yet when they are written.
 */
public sealed interface StepAction
{
    String PULL_REQUEST = "{pull request}";
    int WORDS = 5_000;
    int TITLE = 250;
    int BODY = 32_000;

    /**
     * A message in Slack, as the user.
     *
     * @param team the Slack workspace's id
     * @param channel the channel's id, or a person's for a direct message
     * @param thread the first message of the thread it answers in
     * @param to where it goes, as the user would say it: "ana in #uploads"
     */
    record SlackMessage(String team, String channel, Optional<String> thread, String to, String text)
            implements StepAction
    {
        public SlackMessage
        {
            checkText(team, "team", 100);
            checkText(channel, "channel", 100);
            checkOptionalText(thread, "thread", 100);
            checkText(to, "to", TITLE);
            checkText(text, "text", WORDS);
        }

        @Override
        public StepAction withPullRequest(String address)
        {
            return new SlackMessage(team, channel, thread, to, text.replace(PULL_REQUEST, address));
        }
    }

    /** A comment on a Jira ticket, as the user. */
    record TicketComment(String connectionId, String cloudId, String issueId, String key, String text)
            implements StepAction
    {
        public TicketComment
        {
            checkText(connectionId, "connectionId", 200);
            checkText(cloudId, "cloudId", 200);
            checkText(issueId, "issueId", 100);
            checkText(key, "key", 100);
            checkText(text, "text", BODY);
        }

        @Override
        public StepAction withPullRequest(String address)
        {
            return new TicketComment(connectionId, cloudId, issueId, key, text.replace(PULL_REQUEST, address));
        }
    }

    /**
     * A new Jira ticket, by the user.
     *
     * @param project the project's key
     * @param type the ticket type's id
     * @param relates the key of the ticket it is linked to
     */
    record NewTicket(String connectionId, String cloudId, String project, String type, String title, String body, Optional<String> relates)
            implements StepAction
    {
        public NewTicket
        {
            checkText(connectionId, "connectionId", 200);
            checkText(cloudId, "cloudId", 200);
            checkText(project, "project", 100);
            checkText(type, "type", 100);
            checkText(title, "title", TITLE);
            checkArgument(body.length() <= BODY, "body is too long");
            checkOptionalText(relates, "relates", 100);
        }

        @Override
        public StepAction withPullRequest(String address)
        {
            return new NewTicket(connectionId, cloudId, project, type, title, body.replace(PULL_REQUEST, address), relates);
        }
    }

    /**
     * An email from one of the user's Google accounts, in plain text.
     *
     * @param from the account's address
     */
    record Email(String from, List<String> to, List<String> cc, String subject, String body)
            implements StepAction
    {
        public Email
        {
            checkText(from, "from", 320);
            to = ImmutableList.copyOf(to);
            cc = ImmutableList.copyOf(cc);
            checkArgument(!to.isEmpty() && to.size() + cc.size() <= 100, "An email goes to 1 to 100 addresses");
            checkText(subject, "subject", 1_000);
            checkText(body, "body", BODY);
        }

        @Override
        public StepAction withPullRequest(String address)
        {
            return new Email(from, to, cc, subject, body.replace(PULL_REQUEST, address));
        }
    }

    /**
     * The task that goes on from the pull request.
     *
     * @param title what the user calls it until it starts
     * @param text what its agent is asked to do
     * @param agent the agent account that works on it; without one, the repository's own
     */
    record NextTask(String title, String text, Optional<String> agent, Optional<String> model, Optional<String> effort)
            implements StepAction
    {
        public NextTask
        {
            checkText(title, "title", TITLE);
            checkText(text, "text", BODY);
            checkOptionalText(agent, "agent", 200);
            checkOptionalText(model, "model", 255);
            checkOptionalText(effort, "effort", 100);
            checkArgument(model.isPresent() || effort.isEmpty(), "effort requires a model");
        }

        @Override
        public StepAction withPullRequest(String address)
        {
            return new NextTask(title, text.replace(PULL_REQUEST, address), agent, model, effort);
        }
    }

    /** The same with the pull request's address in its words. */
    StepAction withPullRequest(String address);

    /** Whether it says something to people in the user's name. Said long after its moment, it needs their click. */
    default boolean speaks()
    {
        return this instanceof SlackMessage || this instanceof Email;
    }
}
