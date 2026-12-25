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
package io.github.shiftinglabs.shifting.app.home;

import com.google.common.collect.ImmutableList;
import io.github.shiftinglabs.shifting.agent.spi.ProviderApprovalRequest;
import io.github.shiftinglabs.shifting.core.domain.StepAction;
import io.github.shiftinglabs.shifting.core.domain.StepAction.Email;
import io.github.shiftinglabs.shifting.core.domain.StepAction.NewTicket;
import io.github.shiftinglabs.shifting.core.domain.StepAction.NextTask;
import io.github.shiftinglabs.shifting.core.domain.StepAction.SlackMessage;
import io.github.shiftinglabs.shifting.core.domain.StepAction.TicketComment;
import io.github.shiftinglabs.shifting.core.domain.WorkRef;

import java.util.List;
import java.util.Optional;
import java.util.regex.MatchResult;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Something that is written as the user, in the words that a history has for it.
 *
 * @param sentence what it is, such as "comment on DEMO-7", or "Commented on DEMO-7" once Shifting did it
 * @param thing what that names, and where it opens
 * @param words what is written there; empty when the sentence says it all
 */
record Write(String sentence, Optional<WorkRef> thing, String words)
{
    // How JiraTools, MailTools and StepTools write their cards, which the window reads in the same way.
    private static final Pattern COMMENT = Pattern.compile("(?s)(\\S+) · (\\S+) as [^\n]+\n\n(.+)");
    private static final Pattern STATUS = Pattern.compile("(?s)(\\S+) · (\\S+) as [^\n]+\n[^\n]+ → ([^\n]+?) \\([^\n]*\\).*");
    private static final Pattern MAIL = Pattern.compile("(?s)From: (\\S+)\nTo: ([^\n]+)\n(?:Cc: ([^\n]+)\n)?Subject: (.*)");
    private static final Pattern MESSAGE = Pattern.compile("(?s)([^\n]+?) · [^\n]+\n\n(.+)");
    private static final Pattern NEW_TICKET = Pattern.compile("(?s)[^\n]+\n\n([^\n]+).*");

    /**
     * What a step does.
     *
     * @param address of what it made
     * @param done whether that is told as something that Shifting did
     */
    static Write of(StepAction action, Optional<String> address, boolean done)
    {
        return switch (action) {
            case SlackMessage message -> of(done ? "Told " : "tell ", thing(WorkRef.SLACK, message.to(), "", address), message.text());
            case TicketComment comment -> of(done ? "Commented on " : "comment on ", thing(WorkRef.TICKET, comment.key(), "", address), comment.text());
            case NewTicket ticket -> of(done ? "Created " : "create ", thing(WorkRef.TICKET, address.map(url -> url.substring(url.lastIndexOf('/') + 1)).orElse("a ticket"),
                    ticket.title(), address), ticket.title());
            case Email email -> of(done ? "Emailed " : "email ", people(email.from(), email.to(), email.cc(), address), email.subject() + "\n\n" + email.body());
            case NextTask task -> new Write((done ? "Started " : "start ") + task.title(), Optional.empty(), "");
        };
    }

    /** What a card of Shifting's own tools asks for. Empty for a command, a question and a tool of the provider's, whose card has its arguments. */
    static Optional<Write> of(ProviderApprovalRequest card)
    {
        String detail = card.detail();
        if (card.kind() != ProviderApprovalRequest.Kind.TOOL || detail.isBlank() || detail.stripLeading().startsWith("{")) {
            return Optional.empty();
        }
        Optional<Write> known = switch (card.title()) {
            case "Comment on Jira ticket" -> read(COMMENT, detail)
                    .map(parts -> of("comment on ", thing(WorkRef.TICKET, parts.group(1), "", Optional.of(parts.group(2))), parts.group(3)));
            case "Change Jira status" -> read(STATUS, detail).map(parts -> new Write("set %s to %s".formatted(parts.group(1), parts.group(3)),
                    Optional.of(thing(WorkRef.TICKET, parts.group(1), "", Optional.of(parts.group(2)))), ""));
            case "Send email" -> read(MAIL, detail).map(parts -> of("email ", people(parts.group(1), addresses(parts.group(2)),
                    Optional.ofNullable(parts.group(3)).map(Write::addresses).orElse(ImmutableList.of()), Optional.empty()), parts.group(4)));
            case "Write in Slack" -> read(MESSAGE, detail).map(parts -> of("tell ", thing(WorkRef.SLACK, parts.group(1), "", Optional.empty()), parts.group(2)));
            case "Create Jira ticket" -> read(NEW_TICKET, detail).map(parts -> new Write("create a ticket", Optional.empty(), parts.group(1)));
            default -> Optional.empty();
        };
        // The other cards are called by what they ask for, such as "Push task branch".
        String title = card.title().replace(" task ", " the task’s ").replace("Create issue", "Create an issue");
        return known.or(() -> Optional.of(new Write(Character.toLowerCase(title.charAt(0)) + title.substring(1), Optional.empty(), "")));
    }

    private static Optional<MatchResult> read(Pattern card, String detail)
    {
        return Optional.of(card.matcher(detail)).filter(Matcher::matches).map(Matcher::toMatchResult);
    }

    private static Write of(String verb, WorkRef thing, String words)
    {
        return new Write(verb + thing.name(), Optional.of(thing), words);
    }

    private static WorkRef thing(String kind, String name, String title, Optional<String> address)
    {
        return new WorkRef(kind, name, title, "", "", address, Optional.empty());
    }

    private static List<String> addresses(String line)
    {
        return ImmutableList.copyOf(line.split(", "));
    }

    /** A colleague goes by name and anybody else by the whole address, as beside the pull request. */
    private static WorkRef people(String from, List<String> to, List<String> cc, Optional<String> address)
    {
        String domain = from.substring(from.lastIndexOf('@'));
        String first = to.getFirst();
        int others = to.size() + cc.size() - 1;
        String names = (first.endsWith(domain) ? first.substring(0, first.length() - domain.length()) : first) + (others == 0 ? "" : " and " + others + " more");
        return thing(WorkRef.LINK, names, "", address);
    }
}
