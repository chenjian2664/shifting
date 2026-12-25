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

import io.github.shiftinglabs.shifting.app.service.settings.SourceAccess;
import io.github.shiftinglabs.shifting.app.slack.SlackAddress;
import io.github.shiftinglabs.shifting.app.slack.SlackFailure;
import io.github.shiftinglabs.shifting.app.slack.SlackGroup;
import io.github.shiftinglabs.shifting.app.slack.SlackGroup.Workspace;
import io.github.shiftinglabs.shifting.app.slack.SlackThread;
import io.github.shiftinglabs.shifting.app.slack.SlackThreads;
import io.github.shiftinglabs.shifting.app.slack.SlackWindow;
import org.springframework.stereotype.Component;

import java.util.ArrayList;
import java.util.List;
import java.util.Optional;

import static com.google.common.collect.ImmutableList.toImmutableList;
import static io.github.shiftinglabs.shifting.app.service.settings.SourceAccess.NOT_ALLOWED;
import static java.util.Objects.requireNonNull;
import static java.util.stream.Collectors.joining;

/** Where in Slack a name leads that the user or an agent gives: to a channel by its own name, to a thread by the link to one of its messages. */
@Component
public class SlackPlaces
{
    private final SlackWindow window;
    private final SlackThreads threads;
    private final SlackGroup group;
    private final SourceAccess access;

    public SlackPlaces(SlackWindow window, SlackThreads threads, SlackGroup group, SourceAccess access)
    {
        this.window = requireNonNull(window, "window is null");
        this.threads = requireNonNull(threads, "threads is null");
        this.group = requireNonNull(group, "group is null");
        this.access = requireNonNull(access, "access is null");
    }

    /**
     * @param thread the first message of the thread; empty for the channel itself
     * @param name what people call it, such as "ana in #uploads"
     */
    public record Place(Workspace workspace, String channel, Optional<String> thread, String name) {}

    public Place thread(String workspaceId, SlackAddress address)
    {
        Workspace workspace = window.workspace(address.host());
        if (access.pageRefusal(workspaceId, address.link()).isPresent()) {
            ItemUnavailableException.refuse(NOT_ALLOWED);
        }
        SlackThread thread = threads.kept(workspace.team(), address.channel(), address.ts()).map(SlackThreads.Read::thread).filter(kept -> !kept.posts().isEmpty())
                .orElseGet(() -> window.thread(workspace.team(), address.channel(), address.ts()));
        return new Place(workspace, address.channel(), Optional.of(address.ts()), SlackMessages.called(thread));
    }

    public Place channel(String workspaceId, String name)
    {
        return channel(name, open(workspaceId));
    }

    /** What a workspace calls itself, by its id. */
    public String workspace(String team)
    {
        return group.workspaces().stream().filter(workspace -> workspace.team().equals(team)).findFirst().map(Workspace::name).orElse("Slack");
    }

    /** The signed-in workspaces that the user does not keep out of the repository. */
    List<Workspace> open(String workspaceId)
    {
        List<Workspace> signedIn = group.workspaces();
        if (signedIn.isEmpty()) {
            ItemUnavailableException.refuse(SlackWindow.NO_PAGE);
        }
        List<Workspace> open = signedIn.stream().filter(workspace -> access.pageRefusal(workspaceId, workspace.url()).isEmpty()).collect(toImmutableList());
        if (open.isEmpty()) {
            ItemUnavailableException.refuse(NOT_ALLOWED);
        }
        return open;
    }

    /** The one channel with this name that the user is in. */
    Place channel(String name, List<Workspace> workspaces)
    {
        List<Place> found = new ArrayList<>();
        Optional<SlackFailure> silent = Optional.empty();
        for (Workspace workspace : workspaces) {
            try {
                window.channels(workspace.team()).stream().filter(channel -> name.equals("#" + channel.name())).findFirst()
                        .ifPresent(channel -> found.add(new Place(workspace, channel.id(), Optional.empty(), name)));
            }
            catch (SlackFailure failure) {
                silent = Optional.of(failure);
            }
        }
        if (found.size() > 1) {
            ItemUnavailableException.refuse("more than one Slack workspace has it: " + found.stream().map(place -> place.workspace().name()).collect(joining(", "))
                    + ". The link to one of its messages tells which one is meant");
        }
        if (found.isEmpty()) {
            silent.ifPresent(failure -> {
                throw failure;
            });
            ItemUnavailableException.refuse("the user is in no Slack channel with this name");
        }
        return found.getFirst();
    }
}
