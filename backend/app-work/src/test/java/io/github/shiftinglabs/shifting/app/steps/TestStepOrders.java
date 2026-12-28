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

import com.google.common.collect.ImmutableList;
import com.google.common.collect.ImmutableMap;
import io.github.shiftinglabs.shifting.app.steps.StepWorld.Talk;
import io.github.shiftinglabs.shifting.app.workspace.TaskPullRequestOwnership;
import io.github.shiftinglabs.shifting.core.domain.PullRequest;
import io.github.shiftinglabs.shifting.core.domain.PullRequestStep;
import io.github.shiftinglabs.shifting.core.domain.PullRequestStep.Author;
import io.github.shiftinglabs.shifting.core.domain.PullRequestStep.Moment;
import io.github.shiftinglabs.shifting.core.domain.PullRequestStep.State;
import io.github.shiftinglabs.shifting.core.domain.StepAction;
import io.github.shiftinglabs.shifting.core.domain.StepAction.Email;
import io.github.shiftinglabs.shifting.core.domain.StepAction.NextTask;
import io.github.shiftinglabs.shifting.core.domain.StepAction.TicketComment;
import org.junit.jupiter.api.Test;

import java.time.Instant;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Random;

import static com.google.common.collect.ImmutableList.toImmutableList;
import static com.google.common.collect.ImmutableMap.toImmutableMap;
import static io.github.shiftinglabs.shifting.app.steps.StepWorld.comment;
import static io.github.shiftinglabs.shifting.app.steps.StepWorld.email;
import static io.github.shiftinglabs.shifting.app.steps.StepWorld.next;
import static io.github.shiftinglabs.shifting.app.steps.StepWorld.text;
import static java.util.Comparator.comparing;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.when;

/** Whatever order an agent, the user and the pull request act in, only what the user agreed to goes out, and nothing that they asked for gets lost. */
class TestStepOrders
{
    private static final String GO = "When this is merged, comment on DEMO-7.";
    private static final String SHOW = "When this is merged, comment on DEMO-7, but show me first.";
    private static final String TASK = "When this is merged, start on the limit by plan.";

    private final StepWorld world = new StepWorld();
    private final Talk talk = world.new Talk();

    @Test
    void aWishToSeeItFirstCountsMoreThanASecondCallInTheSameTurn()
    {
        PullRequest pull = opened();
        talk.turn(SHOW);
        talk.plan("merges", "ask_first", SHOW, comment("A"));
        assertThat(talk.plan("merges", "by_itself", SHOW, comment("B"))).contains("have not seen these words");

        // It counts as much in a message that came later, however often the agent goes back to the first one.
        talk.turn(GO);
        talk.plan("merges", "by_itself", GO, comment("C"));
        talk.says("Wait, show me the comment first.");
        talk.plan("merges", "ask_first", "Wait, show me the comment first.", comment("C"));
        assertThat(talk.plan("merges", "by_itself", GO, comment("C"))).contains("have not seen these words");
        merges(pull);
        assertThat(world.sent()).isEmpty();
        assertThat(world.in(State.ASKS)).hasSize(1);
    }

    @Test
    void whatTheyHaveSeenGoesByItselfOnTheirWordAlsoWhileTheAgentStillWorks()
    {
        PullRequest pull = opened();
        talk.turn(SHOW);
        talk.plan("merges", "ask_first", SHOW, comment("A"));
        talk.says("Fine, comment that on DEMO-7 when this is merged.");
        assertThat(talk.plan("merges", "by_itself", "Fine, comment that on DEMO-7 when this is merged.", comment("A"))).startsWith("Planned.");
        // They still want to see other words.
        talk.turn("Make the comment shorter.");
        assertThat(talk.plan("merges", "by_itself", "Make the comment shorter.", comment("B"))).contains("have not seen these words");
        merges(pull);
        assertThat(world.sent()).isEmpty();
    }

    @Test
    void theSameSentenceAgainDoesNotReleaseWordsThatNobodySaw()
    {
        PullRequest pull = opened();
        talk.turn(GO + " Show me the comment first.");
        talk.plan("merges", "ask_first", GO, comment("A"));
        talk.turn("The limit is 20 MB now. " + GO);
        assertThat(talk.plan("merges", "by_itself", GO, comment("B"))).contains("have not seen these words");
        merges(pull);
        assertThat(world.sent()).isEmpty();
    }

    @Test
    void aClickStandsForItsWordsWheneverItComes()
    {
        PullRequest pull = opened();
        talk.turn(GO);
        talk.plan("merges", "ask_first", "", comment("A"));
        world.add(world.all().getFirst());
        for (int call = 0; call < 2; call++) {
            assertThat(talk.plan("merges", "by_itself", GO, comment("B"))).as("however often it tries").startsWith("Saved, but not to go by itself");
        }
        // Also when the step is from an earlier turn, and the same words change nothing.
        talk.turn("Fix the tests. And as I said, show me the comment first.");
        world.add(world.all().getFirst());
        assertThat(talk.plan("merges", "ask_first", "And as I said, show me the comment first.", comment("B"))).startsWith("The user said yes to these words");
        assertThat(talk.plan("merges", "by_itself", "Fix the tests.", comment("C"))).startsWith("Saved, but not to go by itself");
        merges(pull);
        assertThat(world.sent()).isEmpty();
        assertThat(world.in(State.ASKS)).extracting(step -> text(step.action())).containsExactly("C");
    }

    @Test
    void whatTheUserLeavesOutComesBackOnlyOnANewMessage()
    {
        PullRequest pull = opened();
        talk.turn(GO + " " + TASK);
        talk.plan("merges", "by_itself", GO, comment("A"));
        talk.plan("merges", "by_itself", TASK, next("Do it"));
        String again = "When this is merged, comment on DEMO-7 that 20 MB work.";
        talk.turn(again + " " + TASK);
        world.all().forEach(step -> world.steps.leaveOut(step.id(), step.revision()));
        assertThatThrownBy(() -> talk.plan("merges", "by_itself", again, comment("B"))).hasMessageContaining("left this out while you worked");
        assertThatThrownBy(() -> talk.plan("merges", "by_itself", TASK, next("Do it now"))).as("work goes by its title").hasMessageContaining("left this out while you worked");
        world.close(pull);
        assertThatThrownBy(() -> talk.plan("merges", "by_itself", again, comment("B"))).as("for the next pull request").hasMessageContaining("left this out while you worked");
        talk.says("Sorry, comment on DEMO-7 when this is merged after all.");
        assertThat(talk.plan("merges", "by_itself", "Sorry, comment on DEMO-7 when this is merged after all.", comment("B"))).startsWith("Planned.");
    }

    @Test
    void whatTheUserMovedAwayDoesNotComeBackAndOneOfTwoInAPlaceGivesWay()
    {
        PullRequest pull = opened();
        when(pull.draft()).thenReturn(true);
        String open = "When this is open, comment on DEMO-7.";
        talk.turn(open + " " + GO);
        talk.plan("opens", "by_itself", open, comment("A"));
        talk.plan("merges", "by_itself", GO, comment("B"));
        PullRequestStep moved = world.all().getLast();
        world.steps.change(moved.id(), moved.revision(), Moment.OPENED, moved.action());
        assertThat(world.in(State.PLANNED)).extracting(step -> text(step.action())).containsExactly("B");
        assertThatThrownBy(() -> talk.plan("merges", "by_itself", GO, comment("B"))).hasMessageContaining("moved this to another moment");

        talk.turn("Show me the comments first.");
        talk.plan("opens", "ask_first", "Show me the comments first.", comment("C"));
        when(pull.draft()).thenReturn(false);
        world.look();
        assertThat(world.sent()).isEmpty();
    }

    @Test
    void whatIsHeldBackIsTheSameStepInWhateverFormTheAgentGivesIt()
    {
        PullRequest pull = opened();
        String mail = "When this is merged, email cleo@demo.example and ben@demo.example.";
        talk.turn(mail + " " + TASK);
        talk.plan("merges", "by_itself", mail, email("A", "cleo@demo.example", "ben@demo.example"));
        talk.plan("merges", "by_itself", TASK, next("Do it"));
        assertThat(world.in(State.PLANNED)).hasSize(2);
        world.model = "sonnet";
        talk.turn("Show me both first.");
        talk.plan("merges", "ask_first", "Show me both first.", email("A", "ben@demo.example", "cleo@demo.example"));
        talk.plan("merges", "ask_first", "Show me both first.", next("Do it"));
        merges(pull);
        assertThat(world.sent()).isEmpty();
        assertThat(world.in(State.ASKS)).hasSize(2);
    }

    @Test
    void whatStillWaitsAfterTheMergeIsHeldBackAndNotWhatCameTooLateForTheOpening()
    {
        PullRequest pull = opened();
        String open = "When this is open, comment on DEMO-7.";
        talk.turn(open + " " + GO);
        assertThat(talk.plan("opens", "by_itself", open, comment("It is open."))).contains("opened already");
        talk.plan("merges", "by_itself", GO, comment("A"));
        world.waitsFor = Optional.of("Waits for a page");
        merges(pull);
        talk.turn("Show me the comment about the merge first.");
        assertThat(talk.plan("merges", "ask_first", "Show me the comment about the merge first.", comment("B"))).contains("takes the place");
        world.waitsFor = Optional.empty();
        world.look();
        assertThat(world.sent()).isEmpty();
        assertThat(world.all()).extracting(step -> text(step.action())).containsExactlyInAnyOrder("It is open.", "B");
    }

    @Test
    void whatWasPlannedAfterAMergeThatNobodyKnewOfAsks()
    {
        PullRequest pull = world.open(40);
        world.merge(pull);
        talk.turn(GO + " " + TASK);
        talk.plan("merges", "by_itself", GO, comment("A"));
        talk.plan("merges", "ask_first", "", next("Do it"));
        world.add(world.all().getLast());
        talk.owns(pull);
        world.look();
        assertThat(world.sent()).as("what they clicked on goes").containsExactly("Do it");
        assertThat(world.in(State.ASKS)).extracting(step -> text(step.action())).containsExactly("A");
    }

    @Test
    void whatTheUserAddedStaysBesideTheirOwnWords()
    {
        for (boolean known : new boolean[] {true, false}) {
            StepWorld fresh = new StepWorld();
            Talk other = fresh.new Talk();
            PullRequest pull = fresh.open(40);
            if (known) {
                other.owns(pull);
            }
            other.turn(GO);
            other.plan("merges", "by_itself", GO, comment("A"));
            other.plan("merges", "ask_first", "", comment("Idea"));
            PullRequestStep planned = fresh.all().getFirst();
            fresh.steps.change(planned.id(), planned.revision(), Moment.MERGED, onTicket("Mine"));
            fresh.add(fresh.all().getLast());
            other.owns(pull);
            fresh.look();
            fresh.merge(pull);
            fresh.look();
            assertThat(fresh.sent()).as("whether or not the pull request was there: " + known).containsExactlyInAnyOrder("Mine", "Idea");
        }
    }

    @Test
    void theUsersOwnWordsTakeThePlaceOfTheAgentsOnceTheyAskForThem()
    {
        PullRequest pull = opened();
        talk.turn(GO);
        talk.plan("merges", "by_itself", GO, comment("A"));
        world.steps.add("workspace", 40, Moment.MERGED, onTicket("Mine"));
        String mine = "When this is merged, comment on DEMO-7 just what I wrote there.";
        talk.turn(mine);
        assertThat(talk.plan("merges", "by_itself", mine, comment("Mine"))).startsWith("Planned.").contains("takes the place");
        merges(pull);
        assertThat(world.sent()).containsExactly("Mine");
    }

    @Test
    void onlyTheUserTakesBackWhatTheyAskedForOrClickedOn()
    {
        PullRequest pull = opened();
        talk.turn(GO);
        talk.plan("merges", "by_itself", GO, comment("A"));
        talk.turn("Fix the tests. Leave the comment out.");
        assertThatThrownBy(() -> talk.leaveOut(world.all().getFirst(), "")).hasMessageContaining("Only the user takes this back");
        talk.plan("merges", "ask_first", "words that nobody typed", comment("A"));
        assertThatThrownBy(() -> talk.leaveOut(world.all().getFirst(), "")).as("a detour").hasMessageContaining("Only the user takes this back");
        assertThat(world.all().getFirst().said()).as("nobody typed the others").contains(GO);
        // Their click comes after they wrote that.
        world.add(world.all().getFirst());
        assertThatThrownBy(() -> talk.leaveOut(world.all().getFirst(), "Leave the comment out.")).hasMessageContaining("only a new message of theirs takes it back");
        merges(pull);
        assertThat(world.sent()).containsExactly("A");
    }

    @Test
    void whateverTheOrder()
    {
        for (int seed = 0; seed < 400; seed++) {
            assertThat(new Play(new Random(seed)).run()).as("order " + seed).isEmpty();
        }
    }

    /** One random order, with a judge that goes by the rules alone. */
    private static final class Play
    {
        private static final Map<String, String> DEEDS = ImmutableMap.of("comment", "comment on DEMO-7", "email", "email cleo@demo.example", "next", "start on the limit by plan");

        /** Something that the user wrote, and the words that they could see then, by the ids of the steps. */
        private record Message(String text, Instant at, Map<String, String> seen) {}

        /** What the judge knows of a step. */
        private static final class Known
        {
            /** What it is and when it was to go. */
            private String place;
            /** The words that may go by themselves; empty while the user has to be asked. */
            private Optional<String> may = Optional.empty();
            /** When they said so. */
            private Instant since;
            private Optional<Instant> clicked = Optional.empty();
            private boolean shownFirst;
            /** The first words that asked for it, or that the user clicked on; empty for an idea that nobody wanted yet. */
            private Optional<String> wanted = Optional.empty();
        }

        private final Random random;
        private final StepWorld world = new StepWorld();
        private final List<Talk> talks;
        private final Map<Talk, List<Message>> typed = new HashMap<>();
        private final Map<String, Known> known = new HashMap<>();
        /** When the user last wanted to see a step first. */
        private final Map<String, Instant> held = new HashMap<>();
        /** When the user left a step out. */
        private final Map<String, Instant> left = new HashMap<>();
        /** The step on which the last word for a place was. */
        private final Map<String, String> last = new HashMap<>();
        private final List<String> log = new ArrayList<>();
        private int number = 40;
        private int own;
        private int judged;
        private boolean draft;
        /** Whether it was a draft at first. Nothing tells when it stopped being one. */
        private boolean drafted;
        private Optional<PullRequest> pull = Optional.empty();
        private Optional<String> wrong = Optional.empty();

        private Play(Random random)
        {
            this.random = random;
            talks = random.nextInt(3) == 0 ? ImmutableList.of(world.new Talk(), world.new Talk()) : ImmutableList.of(world.new Talk());
            if (talks.size() == 2) {
                // Two tasks of one pull request, which is there already.
                appears();
            }
            talks.forEach(this::begins);
        }

        private Optional<String> run()
        {
            for (int move = 0; move < 18 && wrong.isEmpty(); move++) {
                Talk talk = one(talks);
                switch (random.nextInt(13)) {
                    case 0, 1 -> begins(talk);
                    case 2 -> writes(talk);
                    case 3, 4, 5, 6, 7 -> plans(talk);
                    case 8 -> takesBack(talk);
                    case 9, 10 -> clicks();
                    case 11 -> hosts();
                    default -> {
                        world.waitsFor = Optional.of("Waits for a page").filter(_ -> random.nextInt(3) == 0);
                        looks();
                    }
                }
            }
            world.waitsFor = Optional.empty();
            if (pull.isEmpty()) {
                appears();
            }
            StepWorld.reopen(pull.orElseThrow());
            when(pull.orElseThrow().draft()).thenReturn(false);
            binds();
            if (!isMerged()) {
                world.merge(pull.orElseThrow());
            }
            looks();
            looks();
            last.values().stream().map(world.steps::require).filter(step -> !isHeardOf(step)).findFirst().ifPresent(lost -> wrong("nobody hears of it: " + told(lost)));
            return wrong.map(what -> what + "\n" + String.join("\n", log) + "\n" + world.all().stream().map(Play::told).toList());
        }

        /** It is out or it asks. Once it merged, the opening and the merge are one moment, so what is said for one of them takes the place of the other. */
        private boolean isHeardOf(PullRequestStep step)
        {
            return step.state() == State.DONE || step.state() == State.ASKS || step.state() == State.IDEA && step.moment() == Moment.NOW
                    || step.state() == State.LEFT_OUT && !step.updatedAt().isBefore(pull.orElseThrow().mergedAt())
                            && world.all().stream().anyMatch(other -> other.state() != State.LEFT_OUT && kind(other.action()).equals(kind(step.action())) && isHeardOf(other));
        }

        private void wrong(String what)
        {
            wrong = wrong.or(() -> Optional.of(what));
        }

        private <T> T one(List<T> all)
        {
            return all.get(random.nextInt(all.size()));
        }

        private static String told(PullRequestStep step)
        {
            return kind(step.action()) + " “" + text(step.action()) + "” " + step.moment() + " " + step.state() + " " + step.author() + (step.shownFirst() ? " shown first" : "");
        }

        private static String kind(StepAction action)
        {
            return switch (action) {
                case TicketComment _ -> "comment";
                case Email _ -> "email";
                default -> "next";
            };
        }

        private void begins(Talk talk)
        {
            typed.put(talk, new ArrayList<>());
            Message message = message();
            talk.turn(message.text());
            typed.get(talk).add(message);
        }

        private void writes(Talk talk)
        {
            Message message = message();
            talk.says(message.text());
            typed.get(talk).add(message);
        }

        private Message message()
        {
            String text = switch (random.nextInt(6)) {
                case 0 -> "Make it shorter.";
                case 1 -> "Show me it before it goes out.";
                case 2 -> "When this is open, " + one(ImmutableList.copyOf(DEEDS.values())) + ".";
                default -> "When this is merged, " + one(ImmutableList.copyOf(DEEDS.values())) + (random.nextInt(4) == 0 ? ", but show me first." : ".");
            };
            log.add("the user writes: " + text);
            return new Message(text, world.clock.instant(), world.all().stream().filter(PullRequestSteps::isOpen)
                    .collect(toImmutableMap(PullRequestStep::id, step -> text(step.action()))));
        }

        private void plans(Talk talk)
        {
            String kind = one(ImmutableList.copyOf(DEEDS.keySet()));
            String when = random.nextInt(3) == 0 ? "opens" : "merges";
            String how = random.nextInt(3) == 0 ? "ask_first" : "by_itself";
            String words = kind + one(ImmutableList.of("A", "B", "C"));
            String said = how.equals("ask_first") && random.nextInt(4) == 0 ? "" : random.nextInt(8) == 0 ? "Nobody typed that." : one(typed.get(talk)).text();
            // The last one with these words, since they wrote them again there.
            Optional<Message> message = typed.get(talk).reversed().stream().filter(written -> written.text().contains(said) && !said.isEmpty()).findFirst();
            Instant at = message.map(Message::at).orElseGet(() -> typed.get(talk).getFirst().at());
            Moment moment = when.equals("opens") ? Moment.OPENED : Moment.MERGED;
            List<PullRequestStep> before = there(talk, kind, moment);
            // To be asked first nobody has to prove that they said so, once something is there to ask them about.
            boolean holds = how.equals("ask_first") && !said.isEmpty() && (message.isPresent()
                    || before.stream().filter(step -> step.author() == Author.AGENT && !PullRequestSteps.isIdea(step))
                            .anyMatch(step -> step.state() == State.PLANNED || step.state() == State.IDEA));
            String note;
            try {
                note = talk.plan(when, how, said, kind.equals("comment") ? comment(words) : kind.equals("email") ? email(words, "cleo@demo.example") : next(words));
            }
            catch (IllegalArgumentException refused) {
                log.add("an agent plans “" + words + "” for " + when + " " + how + " on “" + said + "”: " + refused.getMessage());
                if (refused.getMessage().contains("left this out") && left.isEmpty()) {
                    wrong("nobody left it out");
                }
                return;
            }
            log.add("an agent plans “" + words + "” for " + when + " " + how + " on “" + said + "”: " + note);
            State state = note.startsWith("Planned.") || note.startsWith("The user said yes") ? State.PLANNED : State.IDEA;
            List<PullRequestStep> there = there(talk, kind, moment);
            Optional<PullRequestStep> found = there.stream().filter(step -> step.state() == state && text(step.action()).equals(words)).findFirst();
            if (note.startsWith("This step is there already")) {
                return;
            }
            if (found.isEmpty()) {
                wrong("the note is not true");
                return;
            }
            PullRequestStep step = found.orElseThrow();
            Known of = known.computeIfAbsent(step.id(), _ -> new Known());
            boolean clicked = of.clicked.filter(click -> !click.isBefore(at)).isPresent();
            if (state == State.PLANNED && of.may.equals(Optional.of(words))) {
                // Nothing is new about it.
                return;
            }
            if (state == State.PLANNED) {
                if (!how.equals("by_itself") || hasPassed(moment)) {
                    wrong("nobody said that it goes by itself");
                }
                if (of.shownFirst && message.filter(written -> words.equals(written.seen().get(step.id()))).isEmpty()) {
                    wrong("they wanted to see it first");
                }
                if (there.stream().filter(other -> other.moment() == moment && !other.id().equals(step.id()) && held.containsKey(other.id()))
                        .anyMatch(other -> !held.get(other.id()).isBefore(at))) {
                    wrong("they wanted to see it first, and an agent left that out");
                }
                if (clicked) {
                    wrong("they clicked on other words since");
                }
                if (there(talk, kind, moment).stream().filter(other -> other.moment() == moment && left.containsKey(other.id()))
                        .anyMatch(other -> !left.get(other.id()).isBefore(at))) {
                    wrong("they left it out since");
                }
                of.may = Optional.of(words);
                of.since = world.clock.now;
            }
            else {
                boolean asks = note.contains("Shifting asks them once");
                if (asks != PullRequestSteps.asksInTime(step)) {
                    wrong("the note is not true about asking");
                }
                boolean wanted = !PullRequestSteps.isIdea(step);
                of.shownFirst |= clicked || holds;
                if (holds) {
                    held.put(step.id(), world.clock.now);
                }
                if (wanted) {
                    of.may = Optional.empty();
                }
                if (holds && there.stream().filter(other -> known.get(other.id()) == null || known.get(other.id()).clicked.filter(click -> !click.isBefore(at)).isEmpty())
                        .anyMatch(other -> other.state() == State.PLANNED && other.author() == Author.AGENT && other.moment() == moment)) {
                    wrong("held back, and it goes all the same");
                }
                if (!wanted) {
                    of.place = kind + when;
                    return;
                }
            }
            of.wanted = of.wanted.or(() -> Optional.of(said));
            of.place = kind + when;
            // The same again is no new word.
            if (!before.contains(step)) {
                last.values().remove(step.id());
                last.put(kind + when, step.id());
            }
            if (note.contains("takes the place") && before.stream().allMatch(old -> world.now(old).equals(old))) {
                wrong("nothing gave way");
            }
        }

        private boolean hasPassed(Moment moment)
        {
            return isMerged() || moment == Moment.OPENED && !draft && pull.filter(TaskPullRequestOwnership::isOpen).isPresent();
        }

        /** What a task has there for a moment, what is for that alone first: of its pull request, and its own while there is none. */
        private List<PullRequestStep> there(Talk talk, String kind, Moment moment)
        {
            Optional<String> key = world.steps.key(talk.task());
            return world.all().stream().filter(step -> kind(step.action()).equals(kind) && (step.moment() == moment || step.moment() == Moment.NOW && hasPassed(moment)))
                    .filter(step -> step.pullRequest().isPresent() ? step.pullRequest().equals(key) : step.taskId().equals(Optional.of(talk.task().id().toString())))
                    .sorted(comparing(step -> step.moment() != moment)).collect(toImmutableList());
        }

        private void takesBack(Talk talk)
        {
            List<PullRequestStep> open = world.steps.list(talk.task()).stream().filter(PullRequestSteps::isOpen).collect(toImmutableList());
            if (open.isEmpty()) {
                return;
            }
            PullRequestStep step = one(open);
            String said = random.nextBoolean() ? "" : one(typed.get(talk)).text();
            Known of = known.get(step.id());
            try {
                talk.leaveOut(step, said);
            }
            catch (IllegalStateException refused) {
                log.add("an agent leaves out “" + text(step.action()) + "” on “" + said + "”: " + refused.getMessage());
                return;
            }
            log.add("an agent leaves out “" + text(step.action()) + "” on “" + said + "”");
            Instant at = typed.get(talk).reversed().stream().filter(written -> written.text().contains(said) && !said.isEmpty()).findFirst()
                    .orElseGet(() -> typed.get(talk).getFirst()).at();
            if (of != null && of.clicked.filter(click -> !click.isBefore(at)).isPresent()) {
                wrong("they clicked on it since");
            }
            if (said.isEmpty() && of != null && of.wanted.filter(asked -> of.clicked.isPresent()
                    || typed.get(talk).stream().noneMatch(written -> written.text().contains(asked))).isPresent()) {
                wrong("only the user takes it back");
            }
            last.values().remove(step.id());
        }

        private void clicks()
        {
            // What an earlier pull request has waits for that one alone.
            List<PullRequestStep> open = world.all().stream().filter(PullRequestSteps::isOpen)
                    .filter(step -> step.pullRequest().isEmpty() || world.steps.pullRequest(step).equals(pull)).collect(toImmutableList());
            if (open.isEmpty()) {
                return;
            }
            PullRequestStep step = one(open);
            Known of = known.computeIfAbsent(step.id(), _ -> new Known());
            String kind = kind(step.action());
            String words = text(step.action());
            switch (random.nextInt(5)) {
                case 0 -> {
                    world.steps.leaveOut(step.id(), step.revision());
                    log.add("the user leaves out “" + words + "”");
                    left.put(step.id(), world.clock.now);
                    last.values().remove(step.id());
                    return;
                }
                case 1 -> {
                    words = "own " + own++;
                    world.steps.change(step.id(), step.revision(), step.moment(), own(step.action(), words));
                    log.add("the user writes “" + words + "” instead of “" + text(step.action()) + "”");
                }
                case 2 -> {
                    Moment other = step.moment() == Moment.OPENED ? Moment.MERGED : Moment.OPENED;
                    world.steps.change(step.id(), step.revision(), other, step.action());
                    log.add("the user moves “" + words + "” from " + step.moment() + " to " + other);
                    of.place = kind + (other == Moment.OPENED ? "opens" : "merges");
                }
                default -> {
                    if (step.state() == State.PLANNED) {
                        return;
                    }
                    world.add(step);
                    log.add("the user adds “" + words + "” for " + step.moment());
                }
            }
            // The user saw what gave way to it.
            last.values().removeIf(id -> world.steps.require(id).state() == State.LEFT_OUT);
            of.may = Optional.of(words);
            of.since = world.clock.now;
            of.clicked = Optional.of(world.clock.now);
            of.wanted = Optional.of(words);
            last.values().remove(step.id());
            last.put(of.place, step.id());
        }

        private static StepAction own(StepAction action, String words)
        {
            return switch (action) {
                case TicketComment _ -> onTicket(words);
                case Email email -> new Email(email.from(), email.to(), email.cc(), email.subject(), words);
                case NextTask next -> new NextTask(next.title(), words, next.agent(), next.model(), next.effort(), next.draft());
                default -> throw new AssertionError(action);
            };
        }

        private boolean isMerged()
        {
            return pull.filter(PullRequestSteps::merged).isPresent();
        }

        private void appears()
        {
            PullRequest open = world.open(number++);
            draft = random.nextInt(3) == 0;
            drafted = draft;
            when(open.draft()).thenReturn(draft);
            log.add("#" + open.number() + " is there" + (draft ? " as a draft" : ""));
            if (talks.size() == 1 && random.nextInt(4) == 0) {
                // Somebody merged it before Shifting read of it.
                world.merge(open);
                log.add("and merged");
            }
            else if (talks.size() == 1 && random.nextInt(4) == 0) {
                plans(talks.getFirst());
            }
            pull = Optional.of(open);
            talks.forEach(talk -> talk.owns(open));
            binds();
        }

        /** Shifting looks as soon as it reads of it. What the tasks planned meanwhile gives way to the user's own words. */
        private void binds()
        {
            looks();
            last.values().removeIf(id -> {
                PullRequestStep step = world.steps.require(id);
                return step.state() == State.LEFT_OUT && world.all().stream().anyMatch(other -> other.author() == Author.USER && other.state() != State.LEFT_OUT
                        && kind(other.action()).equals(kind(step.action())));
            });
        }

        private void hosts()
        {
            if (pull.isEmpty()) {
                appears();
            }
            else if (isMerged()) {
                return;
            }
            else if (!TaskPullRequestOwnership.isOpen(pull.orElseThrow())) {
                if (random.nextBoolean()) {
                    StepWorld.reopen(pull.orElseThrow());
                    log.add("reopened");
                    binds();
                }
                else {
                    // What was for the one that closed is over.
                    last.values().removeIf(id -> world.steps.require(id).pullRequest().isPresent());
                    appears();
                }
            }
            else if (draft) {
                draft = false;
                when(pull.orElseThrow().draft()).thenReturn(false);
                log.add("ready for review");
            }
            else if (random.nextInt(3) == 0) {
                world.close(pull.orElseThrow());
                log.add("closed");
            }
            else if (random.nextInt(3) == 0) {
                world.merge(pull.orElseThrow());
                log.add("merged");
            }
            if (random.nextBoolean()) {
                looks();
            }
        }

        /** What Shifting does now is what the user agreed to. */
        private void looks()
        {
            world.look();
            for (; judged < world.ran.size(); judged++) {
                PullRequestStep step = world.ran.get(judged);
                log.add("went out: " + told(step));
                Known of = known.get(step.id());
                if (of == null || !of.may.equals(Optional.of(text(step.action())))) {
                    wrong("nobody agreed to it: " + told(step));
                }
                else if (of.clicked.isEmpty() && !(drafted && step.moment() == Moment.OPENED)
                        && PullRequestSteps.moment(step, world.steps.pullRequest(step)).orElseThrow().isBefore(of.since)) {
                    wrong("its moment had passed when it was planned: " + told(step));
                }
            }
        }
    }

    private PullRequest opened()
    {
        PullRequest pull = world.open(40);
        talk.owns(pull);
        return pull;
    }

    private void merges(PullRequest pull)
    {
        world.merge(pull);
        world.look();
        world.look();
    }

    private static TicketComment onTicket(String text)
    {
        return new TicketComment("connection", "cloud", "7", "DEMO-7", text);
    }
}
