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

import io.github.shiftinglabs.shifting.app.companion.CompanionRequestContract.AddRepository;
import io.github.shiftinglabs.shifting.app.companion.CompanionRequestContract.AnswerWorkItemClose;
import io.github.shiftinglabs.shifting.app.companion.CompanionRequestContract.AssistantMessage;
import io.github.shiftinglabs.shifting.app.companion.CompanionRequestContract.ChangeIssue;
import io.github.shiftinglabs.shifting.app.companion.CompanionRequestContract.ChangePullRequest;
import io.github.shiftinglabs.shifting.app.companion.CompanionRequestContract.ChooseFlow;
import io.github.shiftinglabs.shifting.app.companion.CompanionRequestContract.ContinueTask;
import io.github.shiftinglabs.shifting.app.companion.CompanionRequestContract.CreateWork;
import io.github.shiftinglabs.shifting.app.companion.CompanionRequestContract.DraftWork;
import io.github.shiftinglabs.shifting.app.companion.CompanionRequestContract.FindingAction;
import io.github.shiftinglabs.shifting.app.companion.CompanionRequestContract.FixComments;
import io.github.shiftinglabs.shifting.app.companion.CompanionRequestContract.HomeAction;
import io.github.shiftinglabs.shifting.app.companion.CompanionRequestContract.LinkWorkItem;
import io.github.shiftinglabs.shifting.app.companion.CompanionRequestContract.OpenTask;
import io.github.shiftinglabs.shifting.app.companion.CompanionRequestContract.QueueTask;
import io.github.shiftinglabs.shifting.app.companion.CompanionRequestContract.RemoveQueued;
import io.github.shiftinglabs.shifting.app.companion.CompanionRequestContract.RemoveRepository;
import io.github.shiftinglabs.shifting.app.companion.CompanionRequestContract.ReplyTarget;
import io.github.shiftinglabs.shifting.app.companion.CompanionRequestContract.ReplyToDecision;
import io.github.shiftinglabs.shifting.app.companion.CompanionRequestContract.Request;
import io.github.shiftinglabs.shifting.app.companion.CompanionRequestContract.SendQueuedNow;
import io.github.shiftinglabs.shifting.app.companion.CompanionRequestContract.SetWorkItemCloseRule;
import io.github.shiftinglabs.shifting.app.companion.CompanionRequestContract.ShareSignIn;
import io.github.shiftinglabs.shifting.app.companion.CompanionRequestContract.StartReview;
import io.github.shiftinglabs.shifting.app.companion.CompanionRequestContract.StartTask;
import io.github.shiftinglabs.shifting.app.companion.CompanionRequestContract.StartWorkItem;
import io.github.shiftinglabs.shifting.app.companion.CompanionRequestContract.Steer;
import io.github.shiftinglabs.shifting.app.companion.CompanionRequestContract.Stop;
import io.github.shiftinglabs.shifting.app.companion.CompanionRequestContract.SubmitReview;
import io.github.shiftinglabs.shifting.app.companion.CompanionRequestContract.TaskTarget;
import io.github.shiftinglabs.shifting.core.domain.CompanionRequest;
import io.github.shiftinglabs.shifting.core.store.CompanionSourceStore;
import org.springframework.stereotype.Component;

import java.time.Clock;
import java.util.Optional;

import static io.github.shiftinglabs.shifting.app.companion.CompanionOutcome.done;
import static io.github.shiftinglabs.shifting.app.companion.CompanionRefused.require;
import static java.util.Objects.requireNonNull;

/** Invokes the desktop's real services after durable admission; it never calls a provider from cloud input directly. */
@Component
public class CompanionCommandExecutor
{
    private final CompanionAssistantCommands assistant;
    private final CompanionStartCommands starts;
    private final CompanionTaskCommands tasks;
    private final CompanionReviewCommands reviews;
    private final CompanionFixCommands fixes;
    private final CompanionWorkCommands work;
    private final CompanionHostingCommands hosting;
    private final CompanionHomeActions home;
    private final CompanionPairingService pairing;
    private final CompanionSignIns signIns;
    private final CompanionSourceStore sources;
    private final Clock clock;

    CompanionCommandExecutor(CompanionAssistantCommands assistant, CompanionStartCommands starts, CompanionTaskCommands tasks, CompanionReviewCommands reviews,
            CompanionFixCommands fixes, CompanionWorkCommands work, CompanionHostingCommands hosting, CompanionHomeActions home, CompanionPairingService pairing,
            CompanionSignIns signIns, CompanionSourceStore sources, Clock clock)
    {
        this.assistant = requireNonNull(assistant, "assistant is null");
        this.starts = requireNonNull(starts, "starts is null");
        this.tasks = requireNonNull(tasks, "tasks is null");
        this.reviews = requireNonNull(reviews, "reviews is null");
        this.fixes = requireNonNull(fixes, "fixes is null");
        this.work = requireNonNull(work, "work is null");
        this.hosting = requireNonNull(hosting, "hosting is null");
        this.home = requireNonNull(home, "home is null");
        this.pairing = requireNonNull(pairing, "pairing is null");
        this.signIns = requireNonNull(signIns, "signIns is null");
        this.sources = requireNonNull(sources, "sources is null");
        this.clock = requireNonNull(clock, "clock is null");
    }

    public CompanionOutcome execute(Request request, CompanionRequest accepted)
    {
        CompanionCall call = new CompanionCall(request, accepted, pairing, sources, clock);
        return switch (request.operation()) {
            case AssistantMessage message -> assistant.send(call, message);
            case Stop(ReplyTarget reply) -> assistant.stop(call, reply);
            case Steer(ReplyTarget reply, String text) -> assistant.steer(call, reply, text);

            case StartTask task -> starts.task(call, task);
            case StartWorkItem item -> starts.workItem(call, item);

            case OpenTask open -> tasks.open(call, open);
            case ContinueTask words -> tasks.followUp(call, words);
            case QueueTask queue -> tasks.queue(call, queue);
            case SendQueuedNow now -> tasks.sendQueuedNow(call, now);
            case RemoveQueued remove -> tasks.removeQueued(call, remove);
            case Stop(TaskTarget task) -> tasks.stop(call, task);
            case Steer(TaskTarget task, String text) -> tasks.steer(call, task, text);
            case ReplyToDecision reply -> tasks.answer(call, reply);

            case StartReview review -> reviews.start(call, review);
            case FixComments fix -> fixes.start(call, fix);
            case FindingAction action -> reviews.finding(call, action);
            case SubmitReview submit -> reviews.submit(call, submit);

            case AddRepository add -> work.addRepository(call, add);
            case RemoveRepository remove -> work.removeRepository(call, remove);
            case LinkWorkItem link -> work.link(call, link);
            case SetWorkItemCloseRule rule -> work.setCloseRule(call, rule);
            case AnswerWorkItemClose answer -> work.answerClose(call, answer);
            case DraftWork draft -> work.draft(call, draft);
            case CreateWork create -> work.create(call, create);

            case ChangePullRequest change -> hosting.pullRequest(call, change);
            case ChangeIssue change -> hosting.issue(call, change);

            case HomeAction action -> {
                call.authorizePairing();
                yield home.run(action, call.key(), call::authorize, words -> tasks.followUp(call, words));
            }
            case ChooseFlow choose -> {
                // Waits out the Mac's sleep, as a server that is down leaves only iCloud; the newest choice wins whenever it comes.
                call.authorizePairing();
                require(clock.millis() < request.expiresAt(), "This choice expired; choose again");
                pairing.chooseFlow(choose.flow());
                yield done(choose.flow().server() ? "Phones use the server" : "Phones read for themselves", "flow", choose.flow().server() ? "server" : "phone",
                        Optional.empty());
            }
            case ShareSignIn share -> {
                call.authorize();
                yield new CompanionOutcome("Sent this Mac's sign-in", new CompanionRequest.Result("signIn", "accounts", Optional.empty(),
                        Optional.of(signIns.seal(share.publicKey(), share.provider(), request.requestId()))), false);
            }
        };
    }
}
