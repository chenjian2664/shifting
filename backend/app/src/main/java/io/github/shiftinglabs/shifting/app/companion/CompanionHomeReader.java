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
package io.github.shiftinglabs.shifting.app.companion;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.google.common.collect.ImmutableList;
import com.google.common.collect.ImmutableMap;
import com.google.common.collect.ImmutableSet;
import io.github.shiftinglabs.shifting.agent.core.SentWords;
import io.github.shiftinglabs.shifting.app.agenda.AgendaRecaps;
import io.github.shiftinglabs.shifting.app.agenda.AgendaRefs;
import io.github.shiftinglabs.shifting.app.agenda.AgendaService;
import io.github.shiftinglabs.shifting.app.agenda.AgendaView;
import io.github.shiftinglabs.shifting.app.agent.RunningTask;
import io.github.shiftinglabs.shifting.app.agent.RunningTaskReader;
import io.github.shiftinglabs.shifting.app.companion.CompanionHomeContract.Ask;
import io.github.shiftinglabs.shifting.app.companion.CompanionHomeContract.AskFinding;
import io.github.shiftinglabs.shifting.app.companion.CompanionHomeContract.Card;
import io.github.shiftinglabs.shifting.app.companion.CompanionHomeContract.DayLine;
import io.github.shiftinglabs.shifting.app.companion.CompanionHomeContract.Decided;
import io.github.shiftinglabs.shifting.app.companion.CompanionHomeContract.Handled;
import io.github.shiftinglabs.shifting.app.companion.CompanionHomeContract.Home;
import io.github.shiftinglabs.shifting.app.companion.CompanionHomeContract.Later;
import io.github.shiftinglabs.shifting.app.companion.CompanionHomeContract.Mark;
import io.github.shiftinglabs.shifting.app.companion.CompanionHomeContract.Option;
import io.github.shiftinglabs.shifting.app.companion.CompanionHomeContract.Pick;
import io.github.shiftinglabs.shifting.app.companion.CompanionHomeContract.Rate;
import io.github.shiftinglabs.shifting.app.companion.CompanionHomeContract.ResolveFinding;
import io.github.shiftinglabs.shifting.app.companion.CompanionHomeContract.Row;
import io.github.shiftinglabs.shifting.app.companion.CompanionHomeContract.Stuck;
import io.github.shiftinglabs.shifting.app.companion.CompanionHomeContract.Subject;
import io.github.shiftinglabs.shifting.app.companion.CompanionHomeContract.YourDay;
import io.github.shiftinglabs.shifting.app.home.CardThreads;
import io.github.shiftinglabs.shifting.app.home.HomeDecisions;
import io.github.shiftinglabs.shifting.app.home.PullDecisions;
import io.github.shiftinglabs.shifting.app.notices.AppNotice;
import io.github.shiftinglabs.shifting.app.notices.AppNoticeService;
import io.github.shiftinglabs.shifting.app.notices.HomeNotices;
import io.github.shiftinglabs.shifting.core.domain.AgendaDay;
import io.github.shiftinglabs.shifting.core.domain.EventRead;
import io.github.shiftinglabs.shifting.core.domain.HomeDecision;
import io.github.shiftinglabs.shifting.core.domain.PullRequestRef;
import org.springframework.stereotype.Service;

import java.time.Clock;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.function.Predicate;
import java.util.stream.Stream;

import static com.google.common.collect.ImmutableList.toImmutableList;
import static com.google.common.collect.ImmutableSet.toImmutableSet;
import static io.github.shiftinglabs.shifting.app.companion.CompanionHomeTaskCards.plural;
import static io.github.shiftinglabs.shifting.app.companion.CompanionReadBounds.fits;
import static io.github.shiftinglabs.shifting.app.companion.CompanionReadBounds.text;
import static java.util.Objects.requireNonNull;

/**
 * The phone's Assistant Home, composed from what the Mac's own surfaces read: today's picks and their event reads, the task notices, the
 * waiting cards, the running tasks and the day's finished work. A pure projection of stored data: it calls no model and no host.
 */
@Service
public class CompanionHomeReader
{
    /** The option that asks the Assistant about a card in the phone user's words. */
    static final String ASK = "ask";
    // Every item of the waiting queue comes; the byte budget trims the tail first.
    private static final int CARDS = 100;
    private static final int ROWS = 20;
    private static final int PICKS = 12;
    private static final int WORK = 20;
    private static final int DECISIONS = 40;
    private static final int DAY_LINES = 6;
    private static final Map<String, String> LEADS = ImmutableMap.of("shipped", "Merged", "unblocked", "Review merged", "learned", "Learned", "closed", "Closed");

    private final AgendaService agenda;
    private final AgendaRecaps recaps;
    private final HomeDecisions log;
    private final CardThreads threads;
    private final HomeNotices notices;
    private final RunningTaskReader running;
    private final PullDecisions pullDecisions;
    private final CompanionHomeSubjects subjects;
    private final CompanionHomeTaskCards taskCards;
    private final CompanionHomeQueueCards queueCards;
    private final ObjectMapper mapper;
    private final Clock clock;

    public CompanionHomeReader(AgendaService agenda, AgendaRecaps recaps, HomeDecisions log, CardThreads threads, HomeNotices notices, RunningTaskReader running,
            PullDecisions pullDecisions, CompanionHomeSubjects subjects, CompanionHomeTaskCards taskCards, CompanionHomeQueueCards queueCards, ObjectMapper mapper, Clock clock)
    {
        this.agenda = requireNonNull(agenda, "agenda is null");
        this.recaps = requireNonNull(recaps, "recaps is null");
        this.log = requireNonNull(log, "log is null");
        this.threads = requireNonNull(threads, "threads is null");
        this.notices = requireNonNull(notices, "notices is null");
        this.running = requireNonNull(running, "running is null");
        this.pullDecisions = requireNonNull(pullDecisions, "pullDecisions is null");
        this.subjects = requireNonNull(subjects, "subjects is null");
        this.taskCards = requireNonNull(taskCards, "taskCards is null");
        this.queueCards = requireNonNull(queueCards, "queueCards is null");
        this.mapper = requireNonNull(mapper, "mapper is null");
        this.clock = requireNonNull(clock, "clock is null");
    }

    public Home home()
    {
        Derived derived = derive();
        List<Card> cards = new ArrayList<>(derived.cards().stream().limit(CARDS).toList());
        List<Pick> picks = new ArrayList<>(derived.picks().stream().limit(PICKS).toList());
        List<Row> rows = new ArrayList<>(derived.rows().stream().limit(ROWS).toList());
        List<Handled> work = new ArrayList<>(derived.work().stream().limit(WORK).toList());
        List<Decided> decisions = new ArrayList<>(derived.decisions().stream().limit(DECISIONS).toList());
        while (true) {
            Home home = new Home(2, derived.now().toEpochMilli(), derived.view().day(), cards, picks, derived.done(), derived.tomorrow(), derived.yourDay(), rows, work,
                    decisions);
            if (fits(mapper, home)) {
                return home;
            }
            // Finished history goes first, then the queues' tails, and the Decide queue's last.
            if (!decisions.isEmpty()) {
                decisions.removeLast();
            }
            else if (!work.isEmpty()) {
                work.removeLast();
            }
            else if (!picks.isEmpty()) {
                picks.removeLast();
            }
            else if (!rows.isEmpty()) {
                rows.removeLast();
            }
            else if (!cards.isEmpty()) {
                cards.removeLast();
            }
            else {
                throw new IllegalStateException("Assistant Home exceeded its display budget");
            }
        }
    }

    /** What the card, pick, row or day with this id offers now, its Dismiss included; empty once it is gone. */
    Optional<List<Option>> offered(String id)
    {
        Optional<List<Option>> shown = Optional.ofNullable(derive().offered().get(id));
        if (shown.isEmpty() && id.startsWith("decision:")) {
            // The phone may answer a decision it knows only from its snapshot, which lists every waiting card, so it is found by itself.
            return taskCards.decision(id.substring("decision:".length())).filter(card -> !clearedApproval(card.id())).map(CompanionHomeReader::offered);
        }
        return shown;
    }

    /** Whether this card's question is being read again, since its pull request moved after it was asked. */
    boolean checking(String id)
    {
        return notices.listed().stream().anyMatch(notice -> id.equals("notice:" + notice.id()) && notice.check().filter(AppNotice.Check::running).isPresent());
    }

    /** Keeps a card off Home, or brings it back; a notice's card is cleared as its notice, so the Mac's window drops it too. */
    void setHidden(String id, boolean hidden)
    {
        if (hidden) {
            String key = derive().keys().getOrDefault(id, id);
            pullDecisions.dismissRest(key, id);
            notices.clear(key, Optional.of(id).filter(card -> !card.equals(key)));
        }
        else {
            notices.restore(id);
        }
    }

    /** Got it on a pick or a queue item, or its Undo, with what it stood for on its pull request. */
    AgendaView seen(String ref, boolean seen)
    {
        String key = PullDecisions.WAIT + ref;
        if (seen) {
            pullDecisions.dismissRest(key, key);
            return agenda.gotIt(ref);
        }
        notices.restore(key);
        return agenda.undoGotIt(ref);
    }

    /** What a fix says of the open question its task had. */
    Optional<SentWords> questionNote(String ref)
    {
        return pullDecisions.questionNote(ref, Optional.empty());
    }

    /** Whether the approval this decision card asks about was cleared, here or on the Mac. */
    private boolean clearedApproval(String cardId)
    {
        String notice = "approval:" + cardId.substring("decision:".length());
        return notices.cleared().stream().anyMatch(key -> key.equalsIgnoreCase(notice) || key.equalsIgnoreCase("passive:" + notice));
    }

    /** What the card, pick or day with this id is about, for the decision log; empty once it is gone. */
    Optional<Logged> logged(String id)
    {
        return Optional.ofNullable(derive().logged().get(id));
    }

    /**
     * @param keys the key the Mac's own Home gives an agent's card, which its asks name as the card the user saw; any other card's is its id
     * @param logged what each card, pick and day is, as the decision log keeps it
     */
    private record Derived(Instant now, AgendaView view, List<Card> cards, List<Pick> picks, int done, int tomorrow, Optional<YourDay> yourDay, List<Row> rows,
            List<Handled> work, List<Decided> decisions, Map<String, List<Option>> offered, Map<String, String> keys, Map<String, Logged> logged) {}

    /** What a decision on a card was about, for the log: the question or verdict, the item's key, and the options in order. */
    record Logged(String verdict, String key, List<String> options) {}

    private Derived derive()
    {
        Instant now = clock.instant();
        AgendaView view = agenda.today(Optional.empty());
        Queue queue = queue(view, now);
        Map<String, List<Option>> offered = new LinkedHashMap<>();
        Map<String, Logged> logged = new LinkedHashMap<>();
        List<Card> cards = new ArrayList<>();
        for (Card card : queue.cards()) {
            String key = queue.key(card);
            offered.put(card.id(), Stream.concat(offered(card).stream(), Stream.concat(Stream.of(ask(card, key)), findingOptions(card).stream())).collect(toImmutableList()));
            logged.put(card.id(), new Logged(card.verdict(), card.subject().ref(), card.options().stream().map(Option::label).collect(toImmutableList())));
            cards.add(card.toBuilder().thread(threads.find(about(card, key).orElse(key))).pull(subjects.pullSize(card.subject())).build());
        }

        List<Row> rows = taskCards.rows(queue.working(), queue.stuck());
        rows.forEach(row -> row.stuck().flatMap(Stuck::action).ifPresent(action -> offered.put(row.id(), ImmutableList.of(action))));

        // Today is the Mac's Today: its picks, an open one the queue holds answered there.
        Set<String> waiting = view.waiting().stream().map(entry -> entry.item().ref()).collect(toImmutableSet());
        List<AgendaView.Item> listed = view.items().stream()
                .filter(item -> !item.status().equals("fyi") && !item.status().equals("seen") && !(item.status().equals("open") && waiting.contains(item.ref())))
                .collect(toImmutableList());
        List<Pick> picks = listed.stream().filter(item -> item.status().equals("open") && displayable("pick:" + item.ref()))
                .map(item -> pick(item, view)).collect(toImmutableList());
        for (Pick pick : picks) {
            offered.put(pick.id(), offered(pick));
            logged.put(pick.id(), new Logged(pick.title(), pick.subject().ref(), ImmutableList.of(pick.primary().label(), "Tomorrow", "Less like this")));
        }

        int done = (int) listed.stream().filter(item -> item.status().equals("done")).count();
        int tomorrow = (int) listed.stream().filter(item -> item.status().equals("tomorrow") || item.status().equals("less")).count();
        Optional<YourDay> yourDay = picks.isEmpty() && done + tomorrow > 0 ? Optional.of(yourDay(view, listed)) : Optional.empty();
        yourDay.ifPresent(day -> offered.put(day.id(), ImmutableList.of(rate("worth.up", Optional.of(true)), rate("worth.down", Optional.of(false)),
                rate("worth.clear", Optional.empty()))));

        List<HomeDecision> recent = log.recent();
        List<Handled> work = listed.stream().filter(item -> !item.status().equals("open"))
                .sorted(Comparator.comparing((AgendaView.Item item) -> item.doneAt().orElse(Instant.EPOCH)).reversed())
                .map(item -> handled(item, recent)).collect(toImmutableList());
        List<Decided> decisions = recent.stream().filter(decision -> !decision.card().startsWith("pick:") && !decision.card().startsWith("day:"))
                .map(CompanionHomeReader::decided).collect(toImmutableList());
        return new Derived(now, view, cards, picks.stream().map(pick -> pick.withThread(threads.find(about(pick)))).collect(toImmutableList()), done, tomorrow,
                yourDay, rows, work, decisions, offered, queue.keys(), logged);
    }

    /**
     * The Decide queue in the phone's order.
     *
     * @param keys the key the Mac's own Home gives an agent's card
     * @param stuck the tasks whose card already says they look stuck
     */
    private record Queue(List<Card> cards, Map<String, String> keys, List<RunningTask> working, Set<String> stuck)
    {
        String key(Card card)
        {
            return keys.getOrDefault(card.id(), card.id());
        }
    }

    private Queue queue(AgendaView view, Instant now)
    {
        Set<String> hidden = notices.cleared();
        Predicate<Card> visible = card -> !hidden.contains(card.id());
        Set<String> held = ImmutableSet.copyOf(view.heldNotices());
        // Answers to reviewers are sent from the Mac, which shows what they change. Here the comments wait as if no agent had answered them.
        List<AppNotice> current = notices.listed().stream().filter(notice -> !notice.id().startsWith(AppNoticeService.ANSWERS_NOTICE))
                .filter(notice -> !notice.id().startsWith(AppNoticeService.REVIEW_FIX_NOTICE))
                .filter(notice -> notice.expiresAt().filter(at -> !at.isAfter(now)).isEmpty() && !held.contains(notice.id()))
                .collect(toImmutableList());
        List<RunningTask> working = running.current();
        List<PullDecisions.PullDecision> pulls = pullDecisions.decide(view, current, working);
        Map<String, String> keys = new LinkedHashMap<>();
        Set<String> stuck = new HashSet<>();
        List<Card> agents = new ArrayList<>();
        for (AppNotice notice : current) {
            Optional<PullDecisions.PullDecision> leads = pulls.stream().filter(decision -> decision.lead().filter(notice.id()::equals).isPresent()).findFirst();
            taskCards.of(notice, leads.flatMap(PullDecisions.PullDecision::also)).filter(visible).ifPresent(card -> {
                keys.put(card.id(), notice.id());
                agents.add(card.toBuilder().links(subjects.links(Optional.of(notice.taskId()), notice.pullRequest(), notice.workItemId(), notice.workspace(), card.subject()))
                        .build());
                if (card.kind().equals("stuck")) {
                    stuck.add(notice.taskId());
                }
            });
        }
        // One card per pull request, as on the Mac. A request that shows no card here speaks for none of the others.
        Set<String> behind = pulls.stream()
                .filter(decision -> decision.lead().filter(lead -> !lead.startsWith(PullDecisions.WAIT) && !keys.containsValue(lead)).isEmpty())
                .flatMap(decision -> Stream.concat(decision.covered().stream(), decision.held().stream())).collect(toImmutableSet());
        agents.removeIf(card -> behind.contains(keys.get(card.id())));

        List<Card> waiting = queueCards.waiting(view, behind, working, now);
        // Where the branch stands waits behind what anyone asks of the pull request, and behind an agent at work on it. News asks nothing.
        Set<String> news = Stream.concat(agents.stream(), waiting.stream().filter(visible)).filter(card -> card.kind().equals("fyi"))
                .map(card -> keys.getOrDefault(card.id(), card.id())).collect(toImmutableSet());
        Set<String> asked = Stream.concat(
                pulls.stream().filter(decision -> decision.lead().filter(news::contains).isEmpty()).map(PullDecisions.PullDecision::pull),
                working.stream().filter(CompanionHomeQueueCards::busy).flatMap(task -> task.pullRequestNumber().stream()
                        .mapToObj(number -> task.repository().toLowerCase(Locale.ROOT) + "#" + number))).collect(toImmutableSet());
        Set<String> queued = waiting.stream().map(Card::id).collect(toImmutableSet());
        List<Card> needs = queueCards.needs(now).stream().filter(card -> {
            String ref = card.id().substring("needs:".length());
            // A conflict's card offers only the pull request; its queue card already leads with Fix, so a second card would only repeat it.
            return !asked.contains(ref.toLowerCase(Locale.ROOT)) && !(card.options().isEmpty()
                    && PullRequestRef.parse(ref).filter(pull -> queued.contains("pick:" + AgendaRefs.pull(pull.repoFullName(), pull.number()))).isPresent());
        }).toList();

        // The phone orders Decide itself. Here the agents' cards come first, then people, the user's own work and news, so the byte budget
        // trims news, then the user's work, before anything an agent waits on.
        List<Card> cards = Stream.of(agents, needs, queueCards.steps(), queueCards.closing(), waiting).flatMap(List::stream).filter(visible).filter(card -> displayable(card.id()))
                .sorted(Comparator.comparingInt(card -> (card.kind().equals("fyi") ? 2 : 0) + (queued.contains(card.id()) ? 1 : 0))).collect(toImmutableList());
        return new Queue(cards, keys, working, stuck);
    }

    /**
     * Asking about a card: its words go to the Assistant conversation about the card's item, with that item as what is on screen and the
     * card itself among the cards, as the Mac's own card asks, so a short "fix it" means what the card asks. Every card about the same pull
     * request or task shares that conversation, so words sent from one are still there on the card the answer raises.
     */
    private static Option ask(Card card, String key)
    {
        Optional<String> onScreen = about(card, key);
        return Option.of(ASK, "Ask", "Asked", new Ask(onScreen.orElse(key), ImmutableList.of(key), onScreen));
    }

    /** The ref a card is about, as the Mac's card names it: the pick's item, the pull request, or else the task. */
    private static Optional<String> about(Card card, String key)
    {
        Subject subject = card.subject();
        return key.startsWith("pick:") ? Optional.of(key.substring("pick:".length()))
                : subject.kind().equals("pullRequest") ? Optional.of("pr:" + subject.ref().toLowerCase(Locale.ROOT)) : card.taskId().map(task -> "task:" + task);
    }

    private static String about(Pick pick)
    {
        return pick.id().substring("pick:".length());
    }

    /** A review card's findings: ask the reviewer about one, resolve it, or open it again, each named by the finding's label. */
    private static List<Option> findingOptions(Card card)
    {
        return card.review().stream().flatMap(review -> card.findings().stream().flatMap(finding -> Stream.of(
                Option.of("finding.ask:" + finding.label(), "Ask the reviewer", "Asked the reviewer", new AskFinding(review, finding.id(), finding.revision())),
                Option.of("finding.resolve:" + finding.label(), "Resolve", "Resolved", new ResolveFinding(review, finding.id(), finding.version(), true)),
                Option.of("finding.reopen:" + finding.label(), "Reopen", "Reopened", new ResolveFinding(review, finding.id(), finding.version(), false)))))
                .collect(toImmutableList());
    }

    private static List<Option> offered(Card card)
    {
        return Stream.of(card.options().stream(), card.dismiss().stream(), card.answer().stream(), card.later().stream().map(Later::option))
                .flatMap(each -> each).collect(toImmutableList());
    }

    /**
     * What a pick offers: its own step; Tomorrow and Less like this, which both set it aside for today, the second also asking for fewer like
     * it; and Ask.
     */
    private static List<Option> offered(Pick pick)
    {
        String ref = about(pick);
        return Stream.of(pick.primary(),
                Option.of("tomorrow", "Tomorrow", "Tomorrow", new Mark(ImmutableList.of(ref), Optional.of(AgendaDay.Mark.TOMORROW))),
                Option.of("less", "Less like this", "Fewer picks like this", new Mark(ImmutableList.of(ref), Optional.of(AgendaDay.Mark.LESS))),
                Option.of(ASK, "Ask", "Asked", new Ask(ref, ImmutableList.of(pick.id()), Optional.of(ref))))
                .filter(option -> option.act().isPresent()).collect(toImmutableList());
    }

    /**
     * One of today's open picks, with the step its button takes as the Mac's pick card takes it. Less like this is offered on every one, and
     * on a queued pull request it means Not interested.
     */
    private Pick pick(AgendaView.Item item, AgendaView view)
    {
        String why = Optional.ofNullable(view.reads().get(item.ref())).map(EventRead::why).orElse(item.why());
        return new Pick("pick:" + item.ref(), item.reason(), item.upNextOf().isPresent(), subjects.item(item), ImmutableList.of(), item.size(),
                item.at().map(Instant::toEpochMilli), text(item.title(), 2000), text(why, 600), CompanionHomeQueueCards.step(item, true), true, Optional.empty());
    }

    private static Option rate(String id, Optional<Boolean> worth)
    {
        return Option.of(id, worth.map(value -> value ? "Worth it" : "Not worth it").orElse("Clear"), "Rated", new Rate(worth));
    }

    /**
     * The day once nothing is left open: what finished, the hardest first, from the day's recap, or else today's done picks; what was set
     * aside; and the user's "Worth it?".
     */
    private YourDay yourDay(AgendaView view, List<AgendaView.Item> listed)
    {
        Optional<AgendaRecaps.Day> recap = recaps.recap(view).day();
        List<DayLine> finished = recap.map(day -> day.finished().stream().map(line -> new DayLine(line.kind(), text(LEADS.getOrDefault(line.kind(), "Finished") + " "
                + line.title(), 300), Optional.of(line.subject()).filter(subject -> !subject.isBlank()).map(subject -> text(subject, 512)))).toList())
                .orElseGet(() -> listed.stream().filter(item -> item.status().equals("done"))
                        .map(item -> new DayLine("closed", text(item.doneText().orElse("Done") + " " + item.title(), 300), Optional.of(subjects.item(item).ref()))).toList());
        List<DayLine> open = listed.stream().filter(item -> item.status().equals("tomorrow") || item.status().equals("less"))
                .map(item -> new DayLine("tomorrow", text(item.title(), 300), Optional.of(subjects.item(item).ref()))).limit(DAY_LINES).collect(toImmutableList());
        long learned = finished.stream().filter(line -> line.kind().equals("learned")).count();
        String verdict = finished.isEmpty() ? plural(open.size(), "pick") + " set aside for tomorrow."
                : finished.size() + " finished" + (finished.size() > 1 ? ", hardest first" : "") + "." + (learned > 0 ? " " + plural(learned, "lesson") + " kept." : "");
        return new YourDay("day:" + view.day(), view.day(), verdict, finished.stream().limit(DAY_LINES).collect(toImmutableList()), open,
                recap.flatMap(AgendaRecaps.Day::worth));
    }

    /** A pick handled today: what closed it, and where on Home the user did it, when the log says so. */
    private Handled handled(AgendaView.Item item, List<HomeDecision> recent)
    {
        String kind = item.status().equals("done") ? "done" : item.status().equals("less") ? "less" : "tomorrow";
        String outcome = switch (kind) {
            case "done" -> item.doneText().orElse("Done");
            case "less" -> "Fewer picks like this";
            default -> "Tomorrow";
        };
        Optional<HomeDecision> decided = recent.stream().filter(decision -> decision.card().equals("pick:" + item.ref())).findFirst();
        return new Handled("pick:" + item.ref(), kind, text(outcome, 200), subjects.item(item), text(item.title(), 2000),
                item.doneAt().or(() -> decided.map(HomeDecision::at)).map(Instant::toEpochMilli), decided.map(decision -> where(decision.source())));
    }

    private static Decided decided(HomeDecision decision)
    {
        return new Decided(decision.id(), text(decision.card(), 512), text(decision.outcome(), 400), decision.option(), decision.tone(), text(decision.verdict(), 600),
                text(decision.key(), 512), decision.options().stream().limit(Card.OPTIONS + 1).map(label -> text(label, 200)).collect(toImmutableList()),
                decision.chosen().filter(index -> index <= Card.OPTIONS), where(decision.source()), decision.at().toEpochMilli(), decision.failed().map(why -> text(why, 600)));
    }

    private static String where(HomeDecision.Source source)
    {
        return source == HomeDecision.Source.PHONE ? "phone" : "mac";
    }

    private static boolean displayable(String id)
    {
        return CompanionReadBounds.identity(id) && id.codePoints().noneMatch(Character::isWhitespace);
    }
}
