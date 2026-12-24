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

import io.github.shiftinglabs.shifting.app.companion.CompanionRequestContract.InConversation;
import io.github.shiftinglabs.shifting.app.companion.CompanionRequestContract.InTask;
import io.github.shiftinglabs.shifting.app.companion.CompanionRequestContract.InWorkspace;
import io.github.shiftinglabs.shifting.app.companion.CompanionRequestContract.OnExecution;
import io.github.shiftinglabs.shifting.app.companion.CompanionRequestContract.Request;
import io.github.shiftinglabs.shifting.core.domain.CompanionRequest;
import io.github.shiftinglabs.shifting.core.domain.CompanionSourceDeletion;
import io.github.shiftinglabs.shifting.core.store.CompanionSourceStore;

import java.time.Clock;

import static io.github.shiftinglabs.shifting.app.companion.CompanionRefused.checked;
import static io.github.shiftinglabs.shifting.app.companion.CompanionRefused.require;
import static io.github.shiftinglabs.shifting.app.companion.CompanionRequestContract.MESSAGE_PREFIX;
import static java.util.Objects.requireNonNull;

/**
 * One accepted phone request while it runs, with the checks its authority rests on. Reading what a request names takes time, so a command
 * asks again right before it changes anything.
 */
final class CompanionCall
{
    private final Request request;
    private final CompanionRequest accepted;
    private final CompanionPairingService pairing;
    private final CompanionSourceStore sources;
    private final Clock clock;

    CompanionCall(Request request, CompanionRequest accepted, CompanionPairingService pairing, CompanionSourceStore sources, Clock clock)
    {
        this.request = requireNonNull(request, "request is null");
        this.accepted = requireNonNull(accepted, "accepted is null");
        this.pairing = requireNonNull(pairing, "pairing is null");
        this.sources = requireNonNull(sources, "sources is null");
        this.clock = requireNonNull(clock, "clock is null");
    }

    /** What the change is saved under, so it is made once. */
    String key()
    {
        return MESSAGE_PREFIX + request.requestId();
    }

    /** Refuses the request unless its phone is still paired, what it names is still here and its time has not run out. */
    void authorize()
    {
        authorizePairing();
        require(clock.millis() < request.expiresAt(), "This action expired; refresh and send it again");
    }

    /** As {@link #authorize}, for a request that waits out the Mac's sleep. */
    void authorizePairing()
    {
        requireSources();
        checked(() -> pairing.authorized(accepted.grantId(), grant -> {
            require(grant.phoneId().equals(accepted.phoneId()) && grant.accountScope().equals(accepted.accountScope()) && grant.macId().equals(accepted.macId()),
                    "The phone pairing changed");
            return grant;
        }), "This phone is no longer paired");
    }

    /** Runs {@code persist} once {@code check} passes, while the pairing cannot change. */
    void admit(Runnable check, Runnable persist)
    {
        // Keep pairing -> SQLite lock order. Preparation and provider calls never run under this monitor.
        pairing.authorized(accepted.grantId(), _ -> {
            check.run();
            persist.run();
            return true;
        });
    }

    private void requireSources()
    {
        // A Home answer names none of these: its card is read again from the Mac's current data, so a deleted source has no card to act on.
        Object named = request.operation() instanceof OnExecution execution ? execution.target() : request.operation();
        if (named instanceof InWorkspace workspace) {
            requireSource(CompanionSourceDeletion.Kind.WORKSPACE, workspace.workspaceId());
        }
        if (named instanceof InTask task) {
            requireSource(CompanionSourceDeletion.Kind.TASK, CompanionRequestContract.uuid(task.taskId()));
        }
        if (named instanceof InConversation conversation) {
            requireSource(CompanionSourceDeletion.Kind.CONVERSATION, CompanionRequestContract.uuid(conversation.conversationId()));
        }
    }

    private void requireSource(CompanionSourceDeletion.Kind kind, String id)
    {
        // The phone clock may be ahead within the accepted skew; it cannot place an old request after a local deletion.
        long observedAt = Math.min(accepted.acceptedAt(), request.createdAt() - Math.min(request.createdAt(), 30_000));
        require(!sources.deletedAfter(kind, id, observedAt), "This source was deleted; refresh the Mac's current work before sending a new request");
    }
}
