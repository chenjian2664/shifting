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

import io.github.shiftinglabs.shifting.app.service.settings.SourceAccess;
import io.github.shiftinglabs.shifting.app.slack.SlackFailure;
import io.github.shiftinglabs.shifting.app.slack.SlackGroup;
import io.github.shiftinglabs.shifting.app.slack.SlackGroup.Workspace;
import io.github.shiftinglabs.shifting.app.slack.SlackWindow;
import io.github.shiftinglabs.shifting.app.slack.SlackWindow.SignedIn;
import io.github.shiftinglabs.shifting.core.domain.PullRequest;
import io.github.shiftinglabs.shifting.core.domain.PullRequestStep;
import io.github.shiftinglabs.shifting.core.domain.StepAction;
import io.github.shiftinglabs.shifting.core.domain.StepAction.SlackMessage;
import org.springframework.stereotype.Component;

import java.util.Optional;

import static io.github.shiftinglabs.shifting.app.slack.SlackFailure.Kind.NO_ANSWER;
import static java.util.Objects.requireNonNull;

/** Writes in Slack as the user, through the Slack page in Shifting's window. While that is closed, the message waits. */
@Component
class SlackStep
        implements StepWork
{
    private final SlackWindow window;
    private final SlackGroup group;
    private final SourceAccess access;

    SlackStep(SlackWindow window, SlackGroup group, SourceAccess access)
    {
        this.window = requireNonNull(window, "window is null");
        this.group = requireNonNull(group, "group is null");
        this.access = requireNonNull(access, "access is null");
    }

    @Override
    public Class<? extends StepAction> kind()
    {
        return SlackMessage.class;
    }

    @Override
    public StepAction check(String workspaceId, StepAction action)
    {
        requireAllowed(workspaceId, ((SlackMessage) action).team());
        return action;
    }

    private void requireAllowed(String workspaceId, String team)
    {
        Workspace workspace = group.workspaces().stream().filter(found -> found.team().equals(team)).findFirst()
                .orElseThrow(() -> new IllegalArgumentException(SlackWindow.NO_PAGE));
        access.pageRefusal(workspaceId, workspace.url()).ifPresent(refusal -> {
            throw new IllegalArgumentException(refusal);
        });
    }

    @Override
    public Optional<String> waitsFor(StepAction action)
    {
        SignedIn signedIn = window.workspaces();
        if (!signedIn.windowOpen()) {
            return Optional.of("Waits until Shifting’s window is open");
        }
        String team = ((SlackMessage) action).team();
        return signedIn.workspaces().stream().anyMatch(workspace -> workspace.team().equals(team)) ? Optional.empty() : Optional.of("Waits until you are signed in to Slack here");
    }

    @Override
    public Outcome run(PullRequestStep step, Optional<PullRequest> pullRequest)
    {
        SlackMessage message = (SlackMessage) step.action();
        try {
            requireAllowed(step.workspaceId(), message.team());
            return Outcome.done(Optional.of(window.post(message.team(), message.channel(), message.thread(), quiet(message.text())).permalink()));
        }
        catch (IllegalArgumentException refused) {
            return Outcome.failed(refused.getMessage());
        }
        catch (SlackFailure failure) {
            return failure.kind() == NO_ANSWER ? Outcome.unsure(failure.getMessage()) : Outcome.failed(failure.getMessage());
        }
    }

    /** Slack reads {@code <!channel>} as a call to everybody. Nobody writes that by hand, so it stands there from a title or from somebody else's text. */
    static String quiet(String text)
    {
        return text.replace("<!", "&lt;!");
    }
}
