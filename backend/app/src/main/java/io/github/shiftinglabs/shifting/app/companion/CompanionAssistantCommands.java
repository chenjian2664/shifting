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

import io.github.shiftinglabs.shifting.agent.core.AgentConflictException;
import io.github.shiftinglabs.shifting.app.assistant.AssistantService;
import io.github.shiftinglabs.shifting.app.companion.CompanionRequestContract.AssistantMessage;
import io.github.shiftinglabs.shifting.app.companion.CompanionRequestContract.ReplyTarget;
import io.github.shiftinglabs.shifting.app.service.settings.SetupSettingsService;
import org.springframework.stereotype.Component;

import java.util.Optional;

import static io.github.shiftinglabs.shifting.app.companion.CompanionOutcome.done;
import static io.github.shiftinglabs.shifting.app.companion.CompanionRefused.checked;
import static io.github.shiftinglabs.shifting.app.companion.CompanionRefused.require;
import static java.util.Objects.requireNonNull;

/** A phone's messages to the Assistant, and its hold on the reply that is running. */
@Component
class CompanionAssistantCommands
{
    private final AssistantService assistant;
    private final SetupSettingsService setup;

    CompanionAssistantCommands(AssistantService assistant, SetupSettingsService setup)
    {
        this.assistant = requireNonNull(assistant, "assistant is null");
        this.setup = requireNonNull(setup, "setup is null");
    }

    CompanionOutcome send(CompanionCall call, AssistantMessage message)
    {
        String conversation = checked(() -> CompanionRequestContract.uuid(message.conversationId()), "Choose a valid Assistant conversation");
        require(message.text().length() <= AssistantService.MAXIMUM_TEXT, "The Assistant message is too long");
        require(setup.preferences().assistantEnabled(), "Enable Assistant on the Mac before sending a message");
        call.authorizePairing();
        String id = assistant.send(conversation, message.text(), message.context().visibleReferences(), message.context().onScreenReference(), call.key(),
                call::authorizePairing);
        return done("Message accepted by Assistant", "assistantMessage", id, Optional.empty());
    }

    CompanionOutcome stop(CompanionCall call, ReplyTarget reply)
    {
        call.authorize();
        try {
            assistant.stopReply(CompanionRequestContract.uuid(reply.conversationId()), reply.replyId());
        }
        catch (AgentConflictException stale) {
            throw new CompanionRefused("That Assistant reply is no longer running");
        }
        return done("Stopped the observed Assistant reply", "assistantReply", reply.replyId(), Optional.empty());
    }

    CompanionOutcome steer(CompanionCall call, ReplyTarget reply, String text)
    {
        call.authorize();
        try {
            assistant.steerReply(CompanionRequestContract.uuid(reply.conversationId()), reply.replyId(), text);
        }
        catch (AgentConflictException stale) {
            throw new CompanionRefused("That Assistant reply is no longer running or ready for guidance");
        }
        return done("Steering accepted by the observed Assistant reply", "assistantReply", reply.replyId(), Optional.empty());
    }
}
