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

import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Optional;
import java.util.Set;
import java.util.function.UnaryOperator;
import java.util.stream.Stream;

import static com.google.common.base.Preconditions.checkArgument;
import static com.google.common.collect.ImmutableList.toImmutableList;
import static io.github.shiftinglabs.shifting.core.domain.Checks.checkOptionalText;
import static io.github.shiftinglabs.shifting.core.domain.Checks.checkText;
import static io.github.shiftinglabs.shifting.core.domain.VisibleText.visible;
import static java.util.Objects.requireNonNullElse;

/**
 * What a {@link PullRequestStep} does, with all it needs to do it later without asking again. Its words can say {@link #PULL_REQUEST} where the
 * address of the pull request belongs, which may not exist yet when they are written. They hold nothing that the user could not see.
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
            to = checkText(visible(to), "to", TITLE);
            text = checkText(visible(text), "text", WORDS);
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
            text = checkText(visible(text), "text", BODY);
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
            title = checkText(visible(title), "title", TITLE);
            body = visible(body);
            checkArgument(body.length() <= BODY, "body is too long");
            checkOptionalText(relates, "relates", 100);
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
            from = checkText(visible(from), "from", 320);
            to = once(to, ImmutableList.of());
            cc = once(cc, to);
            checkArgument(!to.isEmpty() && to.size() <= 100 && cc.size() <= 100, "An email goes to 1 to 100 addresses, and in copy to at most 100");
            subject = checkText(visible(subject), "subject", 1_000);
            body = checkText(visible(body), "body", BODY);
        }

        /**
         * What a sender calls people: a colleague by name, and anybody else by the whole address. Where anybody can have an address, the same domain makes no
         * colleague.
         */
        public static UnaryOperator<String> namesFor(String from)
        {
            String domain = from.substring(from.lastIndexOf('@'));
            return PublicMail.has(domain.substring(1)) ? UnaryOperator.identity()
                    : person -> person.endsWith(domain) ? person.substring(0, person.length() - domain.length()) : person;
        }

        /** Everybody who gets it, each as {@code name} calls them, and who only gets a copy. "And 1 more" would hide who that is. */
        public static String people(List<String> to, List<String> cc, UnaryOperator<String> name)
        {
            return listed(to, name) + (cc.isEmpty() ? "" : " (copy to " + listed(cc, name) + ")");
        }

        private static String listed(List<String> people, UnaryOperator<String> name)
        {
            List<String> names = people.stream().map(name).collect(toImmutableList());
            return names.size() == 1 ? names.getFirst() : String.join(", ", names.subList(0, names.size() - 1)) + " and " + names.getLast();
        }

        /** Nobody gets it twice, however their address was written. */
        private static List<String> once(List<String> addresses, List<String> already)
        {
            Set<String> given = new HashSet<>();
            already.forEach(address -> given.add(address.toLowerCase(Locale.ROOT)));
            return addresses.stream().map(VisibleText::visible).filter(address -> given.add(address.toLowerCase(Locale.ROOT))).collect(toImmutableList());
        }
    }

    /**
     * The task that goes on from the pull request.
     *
     * @param title what the user calls it until it starts
     * @param text what its agent is asked to do
     * @param agent the agent account that works on it; without one, the repository's own
     * @param draft what the text was written from, when an agent wrote it down in a talk with the user; empty when they wrote it alone
     */
    record NextTask(String title, String text, Optional<String> agent, Optional<String> model, Optional<String> effort, Optional<Draft> draft)
            implements StepAction
    {
        public NextTask
        {
            title = checkText(visible(title), "title", TITLE);
            text = checkText(visible(text), "text", BODY);
            checkOptionalText(agent, "agent", 200);
            checkOptionalText(model, "model", 255);
            checkOptionalText(effort, "effort", 100);
            checkArgument(model.isPresent() || effort.isEmpty(), "effort requires a model");
            // A step that was saved before there were drafts says nothing of one.
            draft = requireNonNullElse(draft, Optional.empty());
        }

        /** Everything the text may retell, the thing that the task delivers first, each once. The user sees it beside the text. */
        public List<String> picks()
        {
            return draft.stream().flatMap(from -> Stream.concat(from.works().stream(), from.added().stream())).distinct().collect(toImmutableList());
        }
    }

    /**
     * What a talk about the next task had. Each thing stands as {@link UserWords#PICK} has it, as in the user's own words.
     *
     * @param works the issue, ticket or work item that the task delivers
     * @param added what the text may retell besides, such as what the user picked for the talk
     */
    record Draft(Optional<String> works, List<String> added)
    {
        private static final int MOST = 60;

        public Draft
        {
            works = requireNonNullElse(works, Optional.empty());
            added = ImmutableList.copyOf(requireNonNullElse(added, ImmutableList.of()));
            checkArgument(added.size() <= MOST, "A talk has at most %s things", MOST);
            checkArgument(Stream.concat(works.stream(), added.stream()).allMatch(pick -> UserWords.PICK.matcher(pick).matches()), "Only picked things belong to a draft");
        }
    }

    /** The same with the pull request's address in its words, or as it is when they would be too long with it. */
    default StepAction withPullRequest(String address)
    {
        UnaryOperator<String> said = words -> words.replace(PULL_REQUEST, address);
        try {
            return switch (this) {
                case SlackMessage message -> new SlackMessage(message.team(), message.channel(), message.thread(), message.to(), said.apply(message.text()));
                case TicketComment comment -> new TicketComment(comment.connectionId(), comment.cloudId(), comment.issueId(), comment.key(), said.apply(comment.text()));
                case NewTicket ticket -> new NewTicket(ticket.connectionId(), ticket.cloudId(), ticket.project(), ticket.type(), said.apply(ticket.title()),
                        said.apply(ticket.body()), ticket.relates());
                case Email email -> new Email(email.from(), email.to(), email.cc(), said.apply(email.subject()), said.apply(email.body()));
                case NextTask task -> new NextTask(task.title(), said.apply(task.text()), task.agent(), task.model(), task.effort(), task.draft());
            };
        }
        catch (IllegalArgumentException tooLong) {
            return this;
        }
    }

    /** Whether it says something to people in the user's name. Said long after its moment, it needs their click. */
    default boolean speaks()
    {
        return this instanceof SlackMessage || this instanceof Email;
    }
}
