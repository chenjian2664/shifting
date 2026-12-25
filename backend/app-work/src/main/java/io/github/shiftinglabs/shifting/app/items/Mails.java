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
package io.github.shiftinglabs.shifting.app.items;

import com.google.common.base.Splitter;
import com.google.common.collect.ImmutableList;
import com.google.common.collect.Sets;
import io.github.shiftinglabs.shifting.agent.core.TaskId;
import io.github.shiftinglabs.shifting.core.domain.WorkLink;
import io.github.shiftinglabs.shifting.core.domain.WorkRef;
import io.github.shiftinglabs.shifting.core.store.WorkLinkStore;
import io.github.shiftinglabs.shifting.integration.google.GoogleAccount;
import io.github.shiftinglabs.shifting.integration.google.GoogleAttachment;
import io.github.shiftinglabs.shifting.integration.google.GoogleMailAddress;
import io.github.shiftinglabs.shifting.integration.google.GoogleMailThread;
import io.github.shiftinglabs.shifting.integration.google.GoogleMailbox;
import io.github.shiftinglabs.shifting.integration.google.GoogleMessage;
import io.github.shiftinglabs.shifting.integration.google.GoogleWorkspace;
import org.springframework.stereotype.Component;

import java.time.Clock;
import java.util.List;
import java.util.Optional;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Stream;

import static com.google.common.base.Preconditions.checkArgument;
import static com.google.common.collect.ImmutableSet.toImmutableSet;
import static io.github.shiftinglabs.shifting.app.items.ItemText.said;
import static io.github.shiftinglabs.shifting.app.items.ItemText.time;
import static io.github.shiftinglabs.shifting.app.utils.ContextText.clip;
import static io.github.shiftinglabs.shifting.app.utils.ContextText.oneLine;
import static io.github.shiftinglabs.shifting.core.domain.WorkLink.Kind.CAME_FROM;
import static java.util.Objects.requireNonNull;
import static java.util.stream.Collectors.joining;

/**
 * The emails that work came from, each with the answers to it. No other one opens here, and none can be searched for. Gmail is asked each time,
 * since Shifting keeps nothing of an email but its subject and where it opens.
 */
@Component
public class Mails
        implements ItemReader
{
    private static final Pattern NAME = Pattern.compile("mail:[\\w-]+:[\\w-]+");
    private static final String NO_SUBJECT = "(no subject)";
    private static final int SUBJECT = 200;
    private static final int PERSON = 200;
    private static final Pattern QUOTE = Pattern.compile("(?m)^>");
    private static final Pattern QUOTE_MARKS = Pattern.compile("(?m)^[>\\h]+");
    private static final Pattern EMPTY_LINES = Pattern.compile("\n[>\\s]*\n");

    private final WorkLinkStore links;
    private final GoogleWorkspace google;
    private final GoogleMailbox mailbox;
    private final Clock clock;

    public Mails(WorkLinkStore links, GoogleWorkspace google, GoogleMailbox mailbox, Clock clock)
    {
        this.links = requireNonNull(links, "links is null");
        this.google = requireNonNull(google, "google is null");
        this.mailbox = requireNonNull(mailbox, "mailbox is null");
        this.clock = requireNonNull(clock, "clock is null");
    }

    /** Saves that a new task comes from the email that the user asked about. One of an account that is gone meanwhile is no error. */
    public void cameFrom(TaskId task, String workspaceId, String profile, String threadId, String subject)
    {
        checkArgument(NAME.matcher("mail:" + profile + ":" + threadId).matches(), "Unknown email");
        account(profile).ifPresent(account -> links.save(new WorkLink(WorkLink.task(task.toString()), CAME_FROM, WorkLink.mail(profile, threadId), workspaceId, clock.instant(),
                subject.isBlank() ? NO_SUBJECT : clip(subject, SUBJECT), Optional.of(account.threadPage(threadId)))));
    }

    private Optional<GoogleAccount> account(String profile)
    {
        return google.status().accounts().stream().filter(account -> account.profile().equals(profile)).findFirst();
    }

    @Override
    public Optional<String> name(Viewer viewer, String asked)
    {
        return NAME.matcher(asked).matches() ? given(viewer, asked).map(_ -> asked) : Optional.empty();
    }

    /** How the task, or one before it in the same repository, came from the email. */
    private static Optional<WorkLink> given(Viewer viewer, String name)
    {
        return viewer.gate().cameFrom(viewer.task()).stream().filter(link -> link.to().equals(key(name)) && link.workspaceId().equals(viewer.workspaceId())).findFirst();
    }

    private static String key(String name)
    {
        List<String> parts = Splitter.on(':').splitToList(name);
        return WorkLink.mail(parts.get(1), parts.get(2));
    }

    /** The name of an email in a text opens nothing. */
    @Override
    public List<String> named(Viewer viewer, String text, Optional<String> home)
    {
        return ImmutableList.of();
    }

    @Override
    public Optional<String> closed(Viewer viewer, String name)
    {
        return viewer.closed(names(name));
    }

    private static List<String> names(String name)
    {
        return ImmutableList.of(name, key(name));
    }

    @Override
    public Optional<WorkRef> line(Viewer viewer, String name)
    {
        return given(viewer, name).map(link -> ref(name, link, ""));
    }

    private static WorkRef ref(String name, WorkLink link, String facts)
    {
        return new WorkRef(WorkRef.MAIL, name, link.title(), facts, "", link.address(), Optional.empty());
    }

    @Override
    public String kind(Viewer viewer, String name)
    {
        return WorkRef.MAIL;
    }

    @Override
    public Item read(Viewer viewer, String name)
    {
        viewer.check(name, names(name));
        if (viewer.local()) {
            throw new ItemUnavailableException("Shifting keeps no copy of an email");
        }
        WorkLink link = given(viewer, name).orElseThrow();
        List<String> parts = Splitter.on(':').splitToList(name);
        List<GoogleAccount> accounts = google.status().accounts();
        // An account that was removed and added again has another id, but the same mail.
        GoogleAccount account = accounts.stream().filter(each -> each.profile().equals(parts.get(1))).findFirst()
                .or(() -> accounts.stream().filter(other -> link.address().equals(Optional.of(other.threadPage(parts.get(2))))).findFirst())
                .orElseThrow(() -> new ItemUnavailableException("its Google account was removed from Shifting"));
        GoogleMailThread thread = thread(account, parts.get(2), link.title());
        if (thread.messages().isEmpty()) {
            throw new ItemUnavailableException("no longer in the mailbox");
        }
        List<String> told = told(thread.messages(), addresses(accounts));
        String answers = StartText.count(told.size() - 1 + thread.leftOut(), "answer");
        String more = !thread.more() ? "" : answers.isEmpty() ? "maybe with answers" : ", maybe more";
        return new Item(link.to(), ref(name, link, answers + more), "read now",
                // A stranger may have written it, so what it names waits for the user.
                false, links.to(link.to()).stream().filter(other -> other.kind() == CAME_FROM && other.workspaceId().equals(viewer.workspaceId()))
                        .flatMap(other -> WorkLink.taskId(other.from()).stream()).collect(toImmutableSet()), Optional.empty(),
                thread.leftOut() == 0 ? ImmutableList.of() : ImmutableList.of("Its first " + thread.leftOut() + " answers are not here"),
                told.getFirst(), told.subList(1, told.size()).reversed(), ImmutableList.of(), ImmutableList.of());
    }

    private GoogleMailThread thread(GoogleAccount account, String threadId, String subject)
    {
        try {
            return mailbox.thread(account.profile(), threadId, subject.equals(NO_SUBJECT) ? "" : subject);
        }
        catch (RuntimeException failure) {
            // Google's own words may hold the address of the account, whose state tells the same.
            throw new ItemUnavailableException(switch (account(account.profile()).map(GoogleAccount::state).orElse(GoogleAccount.State.EXPIRED)) {
                case READY -> "no answer";
                case EXPIRED -> "Google sign-in ended";
                case BLOCKED -> "Google blocks this account";
            });
        }
    }

    /** The addresses of the user's accounts, as a text or a link has them, also with a tag such as "+lists". They say who the user is, and no agent needs that. */
    private static Pattern addresses(List<GoogleAccount> accounts)
    {
        return Pattern.compile(accounts.stream().map(GoogleAccount::email).map(address -> {
            int at = address.lastIndexOf('@');
            return Pattern.quote(address.substring(0, at).replaceFirst("\\+.*", "")) + "(?:(?:\\+|%(?:25)*2B)[\\w.+-]{0,64})?(?:@|%(?:25)*40)"
                    + Pattern.quote(address.substring(at + 1));
        }).collect(joining("|", "(?i)(?:(?<=%[0-9a-f]{2})|(?<![\\w.%+-]))(?:", ")(?![\\w-]|\\.\\w)")));
    }

    /** Each email, oldest first, without what those before it say already. */
    private static List<String> told(List<GoogleMessage> messages, Pattern addresses)
    {
        Set<String> known = Sets.newHashSet("");
        ImmutableList.Builder<String> told = ImmutableList.builder();
        for (GoogleMessage message : messages) {
            told.add(addresses.matcher(told(message, known)).replaceAll("the user's address"));
            Stream.of(message.text(), message.quoted()).flatMap(EMPTY_LINES::splitAsStream).map(Mails::plain).forEach(known::add);
        }
        return told.build();
    }

    /** Who wrote to whom and when, with the id by which the user's message names the one they asked about, then the words, and the names of the files. */
    private static String told(GoogleMessage message, Set<String> known)
    {
        String to = people(message.to());
        String cc = people(message.cc());
        String files = message.attachments().stream().map(GoogleAttachment::name).collect(joining(", "));
        return person(message.from()) + " to " + (to.isEmpty() ? "undisclosed recipients" : to) + (cc.isEmpty() ? "" : ", cc " + cc)
                + message.date().map(at -> " · " + time(at)).orElse("") + " · Gmail message " + message.id() + "\n" + said(words(message, known))
                + (files.isEmpty() ? "" : "\nFiles, by name only: " + clip(files, 1000));
    }

    /**
     * What an email says. Most answers repeat at their end what the emails before them say, and that is left out. What none of those says stays, and so does
     * the whole quote when somebody wrote under one of its lines, since that line may be what they answer.
     */
    private static String words(GoogleMessage message, Set<String> known)
    {
        String quoted = message.quoted();
        Matcher quote = QUOTE.matcher(quoted);
        if (quote.find() && quoted.substring(quote.start()).lines().allMatch(line -> line.isBlank() || line.startsWith(">"))) {
            String news = EMPTY_LINES.splitAsStream(quoted.substring(quote.start())).filter(paragraph -> !known.contains(plain(paragraph))).collect(joining("\n>\n"));
            quoted = news.isEmpty() ? "" : quoted.substring(0, quote.start()) + news;
        }
        return Stream.of(message.text(), quoted).filter(text -> !text.isBlank()).collect(joining("\n\n"));
    }

    /** A paragraph as its words alone, however a mail program broke or marked its lines. */
    private static String plain(String paragraph)
    {
        return oneLine(QUOTE_MARKS.matcher(paragraph).replaceAll(""));
    }

    private static String people(List<GoogleMailAddress> all)
    {
        return all.stream().map(Mails::person).collect(joining(", "));
    }

    private static String person(GoogleMailAddress address)
    {
        String person = address.name().isBlank() ? address.email() : address.email().isBlank() ? address.name() : address.name() + " <" + address.email() + ">";
        return person.isBlank() ? "somebody" : clip(person, PERSON);
    }
}
