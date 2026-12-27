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

import com.google.common.cache.Cache;
import com.google.common.cache.CacheBuilder;
import com.google.common.collect.ImmutableList;
import io.github.shiftinglabs.shifting.app.items.SlackPlaces;
import io.github.shiftinglabs.shifting.app.items.WorkOrigins;
import io.github.shiftinglabs.shifting.app.service.settings.AppSettingsService;
import io.github.shiftinglabs.shifting.app.slack.SlackAddress;
import io.github.shiftinglabs.shifting.app.slack.SlackGroup;
import io.github.shiftinglabs.shifting.app.slack.SlackGroup.Workspace;
import io.github.shiftinglabs.shifting.app.slack.SlackPrompt;
import io.github.shiftinglabs.shifting.app.slack.SlackThread;
import io.github.shiftinglabs.shifting.app.slack.SlackThreads;
import io.github.shiftinglabs.shifting.app.slack.SlackWindow;
import io.github.shiftinglabs.shifting.app.utils.BackgroundWorker;
import io.github.shiftinglabs.shifting.app.workspace.TaskPullRequestOwnership;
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
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.function.UnaryOperator;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Stream;

import static com.google.common.collect.ImmutableList.toImmutableList;
import static com.google.common.collect.ImmutableSet.toImmutableSet;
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
    /** A copy older than this is read again when the user opens the page. */
    private static final Duration FRESH = Duration.ofMinutes(5);
    /** The same while the page only stays open. */
    private static final Duration IDLE = Duration.ofMinutes(30);
    /** Threads and emails of more pull requests than anybody looks at in a day. */
    private static final int KEPT = 500;
    private static final Pattern MAIL = Pattern.compile("MAIL:([\\w-]+):([\\w-]+)");
    private static final Pattern THREAD = Pattern.compile("#all/([\\w-]+)$");
    /** A message's own time in its link. */
    private static final Pattern POSTED = Pattern.compile("/p(\\d{10})(\\d{6})");
    private static final String TALK = "talk";
    private static final int WORDS = 200;
    private static final int MESSAGE = 2_000;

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
     * @param conversation what it is a part of. The question and an answer that went out from here are both one thread
     * @param title its first words, or an email's subject
     * @param who who wrote it and where, such as "ana in #uploads"
     * @param at when it was written or, while that is not known, when the work met it
     * @param answers when others wrote after the user's own last word there or, without one, after the work met it
     */
    public record Message(String key, String conversation, String kind, String title, String who, How how, Instant at, Optional<String> address, Optional<Place> place,
            List<Instant> answers) {}

    /** An email with its answers as it was last read, without a word of what is in it. */
    private record Mail(String from, Optional<Instant> at, List<Said> said) {}

    /** When something was said in a conversation, and whether the user said it. */
    private record Said(boolean own, Instant at) {}

    /** The talk that started a task. */
    private record Talk(String id, String title, Instant at) {}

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
    private final AppSettingsService settings;
    private final Clock clock;
    private final BackgroundWorker worker;
    private final Cache<String, Mail> mails = CacheBuilder.newBuilder().maximumSize(KEPT).build();
    private final Cache<String, Instant> asked = CacheBuilder.newBuilder().maximumSize(KEPT).build();
    /** It never changes once the task is there. */
    private final Cache<String, Optional<Talk>> started = CacheBuilder.newBuilder().maximumSize(KEPT).build();

    @Autowired
    public PullRequestMessages(TaskPullRequestOwnership ownership, WorkOrigins origins, WorkLinkStore links, PullRequestSteps steps, SlackGroup group, SlackThreads threads,
            SlackWindow window, GoogleWorkspace google, GoogleMailbox mailbox, AssistantStore talks, AppSettingsService settings, Clock clock)
    {
        this(ownership, origins, links, steps, group, threads, window, google, mailbox, talks, settings, clock, new BackgroundWorker("pull-request-messages", log));
    }

    PullRequestMessages(TaskPullRequestOwnership ownership, WorkOrigins origins, WorkLinkStore links, PullRequestSteps steps, SlackGroup group, SlackThreads threads,
            SlackWindow window, GoogleWorkspace google, GoogleMailbox mailbox, AssistantStore talks, AppSettingsService settings, Clock clock, BackgroundWorker worker)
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
        this.settings = requireNonNull(settings, "settings is null");
        this.clock = requireNonNull(clock, "clock is null");
        this.worker = requireNonNull(worker, "worker is null");
    }

    /**
     * What was sent first, the newest first, then what the work came from and what its tasks read.
     *
     * @param automatic whether an open page asks by itself, for which nothing is read in quiet hours
     */
    public List<Message> list(String workspaceId, int number, boolean automatic)
    {
        Optional<Duration> fresh = automatic ? Optional.of(IDLE).filter(_ -> !settings.inQuietHours()) : Optional.of(FRESH);
        Optional<String> pull = ownership.key(workspaceId, number);
        List<PullRequestStep> done = steps.list(workspaceId, number).stream().filter(step -> step.state() == State.DONE).collect(toImmutableList());
        // Nobody read the thread when these went out by themselves, so they answer nothing that was said there before.
        Set<Instant> unread = done.stream().filter(step -> step.action() instanceof SlackMessage).flatMap(step -> step.result().stream()).flatMap(link -> posted(link).stream())
                .collect(toImmutableSet());
        Read read = new Read(fresh, unread);
        Map<String, Message> met = new LinkedHashMap<>();
        for (How how : ImmutableList.of(How.ASKED, How.READ)) {
            for (String taskId : ownership.makers(workspaceId, number)) {
                String task = WorkLink.task(taskId);
                List<WorkLink> found = how == How.ASKED ? origins.of(task, pull) : links.from(task).stream().filter(link -> link.kind() == READ).collect(toImmutableList());
                found.stream().filter(link -> !met.containsKey(link.to())).flatMap(link -> met(link, how, read).stream()).forEach(message -> met.put(message.key(), message));
            }
        }
        ownership.makers(workspaceId, number).forEach(taskId -> startedBy(taskId).ifPresent(talk -> met.put(talk.id(), new Message(talk.id(), talk.id(), TALK, talk.title(),
                "you and the Assistant", How.ASKED, talk.at(), Optional.of("#/assistant/" + talk.id()), Optional.empty(), ImmutableList.of()))));
        Stream<Message> sent = done.stream().flatMap(step -> sent(step, read).stream()).sorted(comparing(Message::at).reversed());
        return Stream.concat(sent, met.values().stream()).collect(toImmutableList());
    }

    /**
     * How this list is read.
     *
     * @param fresh how old a copy may be before a newer one is read behind it; empty when none is read
     * @param unread when messages went out from here that the user did not write in answer to what was there
     */
    private record Read(Optional<Duration> fresh, Set<Instant> unread) {}

    private Optional<Talk> startedBy(String taskId)
    {
        Optional<Talk> known = started.getIfPresent(taskId);
        if (known == null) {
            known = talks.findStart(taskId).map(talk -> new Talk(talk.id(), talk.title(), talk.createdAt()));
            started.put(taskId, known);
        }
        return known;
    }

    private static Optional<Instant> posted(String link)
    {
        return Optional.of(POSTED.matcher(link)).filter(Matcher::find)
                .map(time -> Instant.ofEpochSecond(Long.parseLong(time.group(1)), Long.parseLong(time.group(2)) * 1000));
    }

    private Optional<Message> met(WorkLink link, How how, Read reading)
    {
        Matcher mail = MAIL.matcher(link.to());
        if (mail.matches()) {
            Optional<Mail> read = mail(mail.group(1), mail.group(2), link.title(), reading);
            return Optional.of(new Message(link.to(), link.to(), WorkRef.MAIL, link.title(), read.map(Mail::from).orElse("Email"), how, read.flatMap(Mail::at).orElse(link.at()),
                    link.address(), Optional.empty(), read.map(found -> news(found.said(), link.at())).orElse(ImmutableList.of())));
        }
        // A whole channel is no message.
        return link.address().filter(_ -> WorkLink.isSlack(link.to())).flatMap(SlackAddress::of).map(address -> {
            if (!link.to().equals(WorkLink.slack(address.card()))) {
                // A channel's day came as one card, and no thread belongs to it.
                return new Message(link.to(), link.to(), WorkRef.SLACK, link.title(), "Slack", how, link.at(), Optional.of(address.link()), Optional.empty(), ImmutableList.of());
            }
            Optional<SlackThread> thread = thread(address, reading);
            // A copy is kept for an hour. Until it is read again, what the thread was called when it was saved has to do.
            String called = link.title().startsWith(address.link()) ? link.title().substring(address.link().length()).strip() : link.title();
            String who = thread.map(found -> where(found.posts().getFirst().authorName(), found.channelName())).orElse("Slack");
            // An old name is not kept as the place of a new message.
            Optional<Place> place = thread.flatMap(_ -> group.at(address.host())).map(workspace -> new Place(workspace.team(), address.channel(),
                    Optional.of(address.ts()).filter(_ -> !SlackPlaces.direct(address.channel())), who));
            return new Message(link.to(), link.to(), WorkRef.SLACK, thread.map(PullRequestMessages::firstWords).orElse(called.isEmpty() ? "Slack" : called), who, how,
                    thread.map(found -> found.posts().getFirst().sentAt()).orElse(link.at()), Optional.of(address.link()), place,
                    thread.map(found -> answers(address, found, link.at(), reading)).orElse(ImmutableList.of()));
        });
    }

    private Optional<Message> sent(PullRequestStep step, Read reading)
    {
        // As it went out, with the address of the pull request in it.
        return switch (PullRequestSteps.addressed(step.action(), steps.pullRequest(step))) {
            case SlackMessage message -> {
                Optional<SlackAddress> address = step.result().flatMap(SlackAddress::of);
                Optional<SlackThread> thread = address.flatMap(found -> thread(found, reading));
                int channel = message.to().lastIndexOf('#');
                String who = channel < 0 ? "you to " + message.to() : "you in " + message.to().substring(channel);
                Place place = new Place(message.team(), message.channel(), message.thread(), message.to());
                String conversation = address.map(found -> WorkLink.slack(found.card())).orElse(step.id());
                Instant at = step.result().flatMap(PullRequestMessages::posted).orElse(step.updatedAt());
                yield Optional.of(new Message(step.id(), conversation, WorkRef.SLACK, clip(message.text(), WORDS), who, How.SENT, at, step.result(), Optional.of(place),
                        thread.map(found -> answers(address.orElseThrow(), found, at, reading)).orElse(ImmutableList.of())));
            }
            case Email mail -> {
                Optional<GoogleAccount> account = google.status().accounts().stream().filter(found -> found.email().equalsIgnoreCase(mail.from())).findFirst();
                Optional<String> thread = step.result().map(THREAD::matcher).filter(Matcher::find).map(found -> found.group(1));
                Optional<Mail> read = account.flatMap(from -> thread.flatMap(id -> mail(from.profile(), id, mail.subject(), reading)));
                String who = "you to " + Email.people(mail.to(), mail.cc(), UnaryOperator.identity());
                String conversation = account.flatMap(from -> thread.map(id -> WorkLink.mail(from.profile(), id))).orElse(step.id());
                yield Optional.of(new Message(step.id(), conversation, WorkRef.MAIL, mail.subject(), who, How.SENT, step.updatedAt(), step.result(), Optional.empty(),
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
        // The user reads this one, who has it in Slack as well.
        return clip(SlackPrompt.words(thread.posts().getFirst(), MESSAGE, _ -> true), WORDS);
    }

    private List<Instant> answers(SlackAddress address, SlackThread thread, Instant met, Read reading)
    {
        Optional<String> user = group.at(address.host()).map(Workspace::userId);
        return news(thread.posts().stream().filter(post -> !reading.unread().contains(post.sentAt()))
                .map(post -> new Said(user.equals(Optional.of(post.authorId())), post.sentAt())).collect(toImmutableList()), met);
    }

    private static List<Instant> news(List<Said> said, Instant met)
    {
        Instant since = said.stream().filter(Said::own).map(Said::at).max(naturalOrder()).orElse(met);
        return said.stream().filter(each -> !each.own() && each.at().isAfter(since)).map(Said::at).collect(toImmutableList());
    }

    /** The copy that is kept, with a newer one on its way when it is too old. */
    private Optional<SlackThread> thread(SlackAddress address, Read reading)
    {
        Optional<Workspace> workspace = group.at(address.host());
        if (workspace.isEmpty()) {
            return Optional.empty();
        }
        String team = workspace.orElseThrow().team();
        if (window.windowOpen() && due(address.link(), reading)) {
            worker.run("A Slack thread of a pull request could not be read again", () -> window.thread(team, address.channel(), address.ts()));
        }
        return threads.kept(team, address.channel(), address.ts()).map(SlackThreads.Read::thread).filter(thread -> !thread.posts().isEmpty());
    }

    private Optional<Mail> mail(String profile, String threadId, String subject, Read reading)
    {
        String key = profile + ":" + threadId;
        Optional<GoogleAccount> account = google.status().accounts().stream()
                .filter(found -> found.profile().equals(profile) && found.state() == GoogleAccount.State.READY).findFirst();
        if (account.isPresent() && due(key, reading)) {
            worker.run("An email of a pull request could not be read again", () -> read(account.orElseThrow(), threadId, subject).ifPresent(mail -> mails.put(key, mail)));
        }
        return Optional.ofNullable(mails.getIfPresent(key));
    }

    private Optional<Mail> read(GoogleAccount account, String threadId, String subject)
    {
        List<GoogleMessage> messages = mailbox.thread(account.profile(), threadId, subject).messages();
        if (messages.isEmpty()) {
            return Optional.empty();
        }
        GoogleMessage first = messages.getFirst();
        // The user may answer from another account of theirs.
        Set<String> own = google.status().accounts().stream().map(each -> each.email().toLowerCase(Locale.ROOT)).collect(toImmutableSet());
        return Optional.of(new Mail(clip(first.from().name().isBlank() ? first.from().email() : first.from().name(), WORDS), first.date(),
                messages.stream().flatMap(message -> message.date().stream().map(at -> new Said(own.contains(message.from().email().toLowerCase(Locale.ROOT)), at)))
                        .collect(toImmutableList())));
    }

    /** Whether it is time to read this again, which also counts as having done it: one that fails waits as long as one that works. */
    private boolean due(String key, Read reading)
    {
        Instant now = clock.instant();
        Instant before = asked.getIfPresent(key);
        // ponytail: two pages that ask in the same moment read it twice, which does no harm
        if (reading.fresh().isEmpty() || before != null && before.isAfter(now.minus(reading.fresh().orElseThrow()))) {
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
