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

import com.google.common.base.CharMatcher;
import com.google.common.collect.ImmutableList;
import io.github.shiftinglabs.shifting.app.items.WorkOrigins;
import io.github.shiftinglabs.shifting.app.slack.SlackAddress;
import io.github.shiftinglabs.shifting.app.slack.SlackGroup;
import io.github.shiftinglabs.shifting.app.slack.SlackGroup.Workspace;
import io.github.shiftinglabs.shifting.app.slack.SlackPrompt;
import io.github.shiftinglabs.shifting.app.slack.SlackThread;
import io.github.shiftinglabs.shifting.app.slack.SlackThreads;
import io.github.shiftinglabs.shifting.app.slack.SlackWindow;
import io.github.shiftinglabs.shifting.app.utils.BackgroundWorker;
import io.github.shiftinglabs.shifting.app.workspace.TaskPullRequestOwnership;
import io.github.shiftinglabs.shifting.core.domain.AssistantConversation;
import io.github.shiftinglabs.shifting.core.domain.PullRequestStep;
import io.github.shiftinglabs.shifting.core.domain.PullRequestStep.State;
import io.github.shiftinglabs.shifting.core.domain.StepAction.Email;
import io.github.shiftinglabs.shifting.core.domain.StepAction.SlackMessage;
import io.github.shiftinglabs.shifting.core.domain.WorkLink;
import io.github.shiftinglabs.shifting.core.domain.WorkRef;
import io.github.shiftinglabs.shifting.core.store.AssistantStore;
import io.github.shiftinglabs.shifting.core.store.WorkLinkStore;
import io.github.shiftinglabs.shifting.integration.google.GoogleAccount;
import io.github.shiftinglabs.shifting.integration.google.GoogleMailbox;
import io.github.shiftinglabs.shifting.integration.google.GoogleMessage;
import io.github.shiftinglabs.shifting.integration.google.GoogleWorkspace;
import jakarta.annotation.PreDestroy;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.ConcurrentHashMap;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Stream;

import static com.google.common.collect.ImmutableList.toImmutableList;
import static io.github.shiftinglabs.shifting.app.utils.ContextText.clip;
import static io.github.shiftinglabs.shifting.core.domain.WorkLink.Kind.READ;
import static java.util.Comparator.comparing;
import static java.util.Comparator.naturalOrder;
import static java.util.Objects.requireNonNull;

/**
 * The conversations that belong to a pull request's work: where it was asked, what its tasks read on the way, and what went out from here. The
 * answer comes from what is kept. What is older than a few minutes is read again behind it, so a page that asks again has what is new.
 */
@Service
public class PullRequestMessages
{
    private static final Logger log = LoggerFactory.getLogger(PullRequestMessages.class);
    private static final Duration FRESH = Duration.ofMinutes(5);
    private static final Pattern MAIL = Pattern.compile("MAIL:([\\w-]+):([\\w-]+)");
    private static final Pattern THREAD = Pattern.compile("#all/([\\w-]+)$");
    private static final String TALK = "talk";
    private static final int WORDS = 200;

    public enum How
    {
        /** It went out from here, as the user. */
        SENT,
        /** The work came from it. */
        ASKED,
        /** A task read it. */
        READ,
    }

    /** Where to answer in Slack, as a step has it. */
    public record Place(String team, String channel, Optional<String> thread, String to) {}

    /**
     * @param title its first words, or an email's subject
     * @param who who wrote it and where, such as "ana in #uploads"
     * @param at when it was written or, while that is not known, when the work met it
     * @param answers when others wrote after the user's own last word there or, without one, after the work met it
     */
    public record Message(String key, String kind, String title, String who, How how, Instant at, Optional<String> address, Optional<Place> place, List<Instant> answers) {}

    /** An email with its answers as it was last read, without a word of what is in it. */
    private record Mail(String from, Optional<Instant> at, List<Said> said) {}

    /** When something was said in a conversation, and whether the user said it. */
    private record Said(boolean own, Instant at) {}

    private final TaskPullRequestOwnership ownership;
    private final WorkOrigins origins;
    private final WorkLinkStore links;
    private final PullRequestSteps steps;
    private final SlackGroup group;
    private final SlackThreads threads;
    private final SlackWindow window;
    private final GoogleWorkspace google;
    private final GoogleMailbox mailbox;
    private final AssistantStore talks;
    private final Clock clock;
    private final BackgroundWorker worker;
    private final Map<String, Mail> mails = new ConcurrentHashMap<>();
    private final Map<String, Instant> asked = new ConcurrentHashMap<>();
    /** The talk that started a task, which never changes once the task is there. */
    private final Map<String, Optional<AssistantConversation>> started = new ConcurrentHashMap<>();

    @Autowired
    public PullRequestMessages(TaskPullRequestOwnership ownership, WorkOrigins origins, WorkLinkStore links, PullRequestSteps steps, SlackGroup group, SlackThreads threads,
            SlackWindow window, GoogleWorkspace google, GoogleMailbox mailbox, AssistantStore talks, Clock clock)
    {
        this(ownership, origins, links, steps, group, threads, window, google, mailbox, talks, clock, new BackgroundWorker("pull-request-messages", log));
    }

    PullRequestMessages(TaskPullRequestOwnership ownership, WorkOrigins origins, WorkLinkStore links, PullRequestSteps steps, SlackGroup group, SlackThreads threads,
            SlackWindow window, GoogleWorkspace google, GoogleMailbox mailbox, AssistantStore talks, Clock clock, BackgroundWorker worker)
    {
        this.ownership = requireNonNull(ownership, "ownership is null");
        this.origins = requireNonNull(origins, "origins is null");
        this.links = requireNonNull(links, "links is null");
        this.steps = requireNonNull(steps, "steps is null");
        this.group = requireNonNull(group, "group is null");
        this.threads = requireNonNull(threads, "threads is null");
        this.window = requireNonNull(window, "window is null");
        this.google = requireNonNull(google, "google is null");
        this.mailbox = requireNonNull(mailbox, "mailbox is null");
        this.talks = requireNonNull(talks, "talks is null");
        this.clock = requireNonNull(clock, "clock is null");
        this.worker = requireNonNull(worker, "worker is null");
    }

    /** What was sent first, the newest first, then what the work came from and what its tasks read. */
    public List<Message> list(String workspaceId, int number)
    {
        Optional<String> pull = ownership.key(workspaceId, number);
        Map<String, Message> met = new LinkedHashMap<>();
        for (How how : ImmutableList.of(How.ASKED, How.READ)) {
            for (String taskId : ownership.makers(workspaceId, number)) {
                String task = WorkLink.task(taskId);
                List<WorkLink> found = how == How.ASKED ? origins.of(task, pull) : links.from(task).stream().filter(link -> link.kind() == READ).collect(toImmutableList());
                found.stream().filter(link -> !met.containsKey(link.to())).flatMap(link -> met(link, how).stream()).forEach(message -> met.put(message.key(), message));
            }
        }
        ownership.makers(workspaceId, number).forEach(taskId -> started.computeIfAbsent(taskId, talks::findStart).ifPresent(talk ->
                met.put(talk.id(), new Message(talk.id(), TALK, talk.title(), "you and the Assistant", How.ASKED, talk.createdAt(), Optional.of("#/assistant/" + talk.id()),
                        Optional.empty(), ImmutableList.of()))));
        Stream<Message> sent = steps.list(workspaceId, number).stream().filter(step -> step.state() == State.DONE).flatMap(step -> sent(step).stream())
                .sorted(comparing(Message::at).reversed());
        return Stream.concat(sent, met.values().stream()).collect(toImmutableList());
    }

    private Optional<Message> met(WorkLink link, How how)
    {
        Matcher mail = MAIL.matcher(link.to());
        if (mail.matches()) {
            Optional<Mail> read = mail(mail.group(1), mail.group(2), link.title());
            return Optional.of(new Message(link.to(), WorkRef.MAIL, link.title(), read.map(Mail::from).orElse("Email"), how, read.flatMap(Mail::at).orElse(link.at()),
                    link.address(), Optional.empty(), read.map(found -> news(found.said(), link.at())).orElse(ImmutableList.of())));
        }
        // A whole channel is no message.
        return link.address().filter(_ -> WorkLink.isSlack(link.to())).flatMap(SlackAddress::of).map(address -> {
            Optional<SlackThread> thread = thread(address);
            // A copy is kept for an hour. Until it is read again, what the thread was called when it was saved has to do.
            String called = link.title().startsWith(address.link()) ? link.title().substring(address.link().length()).strip() : link.title();
            String who = thread.map(found -> where(found.posts().getFirst().authorName(), found.channelName())).orElse("Slack");
            return new Message(link.to(), WorkRef.SLACK, thread.map(PullRequestMessages::firstWords).orElse(called.isEmpty() ? "Slack" : called), who, how,
                    thread.map(found -> found.posts().getFirst().sentAt()).orElse(link.at()), Optional.of(address.link()),
                    group.at(address.host()).map(workspace -> new Place(workspace.team(), address.channel(), Optional.of(address.ts()), thread.isPresent() ? who : called)),
                    thread.map(found -> answers(address, found, link.at())).orElse(ImmutableList.of()));
        });
    }

    private Optional<Message> sent(PullRequestStep step)
    {
        return switch (step.action()) {
            case SlackMessage message -> {
                Optional<SlackAddress> address = step.result().flatMap(SlackAddress::of);
                Optional<SlackThread> thread = address.flatMap(this::thread);
                int channel = message.to().lastIndexOf('#');
                String who = channel < 0 ? "you to " + message.to() : "you in " + message.to().substring(channel);
                Place place = new Place(message.team(), message.channel(), address.map(SlackAddress::ts).or(message::thread), message.to());
                yield Optional.of(new Message(step.id(), WorkRef.SLACK, line(message.text()), who, How.SENT, step.updatedAt(), step.result(), Optional.of(place),
                        thread.map(found -> answers(address.orElseThrow(), found, step.updatedAt())).orElse(ImmutableList.of())));
            }
            case Email mail -> {
                Optional<Mail> read = step.result().map(THREAD::matcher).filter(Matcher::find).flatMap(thread -> google.status().accounts().stream()
                        .filter(account -> account.email().equalsIgnoreCase(mail.from())).findFirst()
                        .flatMap(account -> mail(account.profile(), thread.group(1), mail.subject())));
                String who = "you to " + mail.to().getFirst() + (mail.to().size() == 1 ? "" : " and " + (mail.to().size() - 1) + " more");
                yield Optional.of(new Message(step.id(), WorkRef.MAIL, mail.subject(), who, How.SENT, step.updatedAt(), step.result(), Optional.empty(),
                        read.map(found -> news(found.said(), step.updatedAt())).orElse(ImmutableList.of())));
            }
            default -> Optional.empty();
        };
    }

    private static String where(String author, Optional<String> channel)
    {
        return channel.filter(name -> name.startsWith("#")).map(name -> author + " in " + name).orElse(author);
    }

    private static String firstWords(SlackThread thread)
    {
        return line(SlackPrompt.words(thread.posts().getFirst(), WORDS));
    }

    private static String line(String words)
    {
        return clip(CharMatcher.whitespace().trimAndCollapseFrom(words, ' '), WORDS);
    }

    private List<Instant> answers(SlackAddress address, SlackThread thread, Instant met)
    {
        Optional<String> user = group.at(address.host()).map(Workspace::userId);
        return news(thread.posts().stream().map(post -> new Said(user.equals(Optional.of(post.authorId())), post.sentAt())).collect(toImmutableList()), met);
    }

    private static List<Instant> news(List<Said> said, Instant met)
    {
        Instant since = said.stream().filter(Said::own).map(Said::at).max(naturalOrder()).orElse(met);
        return said.stream().filter(each -> !each.own() && each.at().isAfter(since)).map(Said::at).collect(toImmutableList());
    }

    /** The copy that is kept, with a newer one on its way when it is older than a few minutes. */
    private Optional<SlackThread> thread(SlackAddress address)
    {
        Optional<Workspace> workspace = group.at(address.host());
        if (workspace.isEmpty()) {
            return Optional.empty();
        }
        String team = workspace.orElseThrow().team();
        if (window.workspaces().windowOpen() && due(address.link())) {
            worker.run("A Slack thread of a pull request could not be read again", () -> window.thread(team, address.channel(), address.ts()));
        }
        return threads.kept(team, address.channel(), address.ts()).map(SlackThreads.Read::thread).filter(thread -> !thread.posts().isEmpty());
    }

    private Optional<Mail> mail(String profile, String threadId, String subject)
    {
        String key = profile + ":" + threadId;
        Optional<GoogleAccount> account = google.status().accounts().stream()
                .filter(found -> found.profile().equals(profile) && found.state() == GoogleAccount.State.READY).findFirst();
        if (account.isPresent() && due(key)) {
            worker.run("An email of a pull request could not be read again", () -> read(account.orElseThrow(), threadId, subject).ifPresent(mail -> mails.put(key, mail)));
        }
        return Optional.ofNullable(mails.get(key));
    }

    private Optional<Mail> read(GoogleAccount account, String threadId, String subject)
    {
        List<GoogleMessage> messages = mailbox.thread(account.profile(), threadId, subject).messages();
        if (messages.isEmpty()) {
            return Optional.empty();
        }
        GoogleMessage first = messages.getFirst();
        return Optional.of(new Mail(clip(first.from().name().isBlank() ? first.from().email() : first.from().name(), WORDS), first.date(),
                messages.stream().flatMap(message -> message.date().stream().map(at -> new Said(message.from().email().equalsIgnoreCase(account.email()), at)))
                        .collect(toImmutableList())));
    }

    /** Whether it is time to read this again, which also counts as having done it: one that fails waits as long as one that works. */
    private boolean due(String key)
    {
        Instant now = clock.instant();
        Instant before = asked.get(key);
        // ponytail: two pages that ask in the same moment read it twice, which does no harm
        if (before != null && before.isAfter(now.minus(FRESH))) {
            return false;
        }
        asked.put(key, now);
        return true;
    }

    @PreDestroy
    public void close()
    {
        worker.close();
    }
}
