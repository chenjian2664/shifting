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
package io.github.shiftinglabs.shifting.app.backport;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.google.common.collect.ImmutableList;
import io.github.shiftinglabs.shifting.agent.core.AgentTask;
import io.github.shiftinglabs.shifting.agent.core.AgentTurn;
import io.github.shiftinglabs.shifting.app.backport.EarlyBackportService.Destination;
import io.github.shiftinglabs.shifting.app.service.settings.JsonSettings;
import io.github.shiftinglabs.shifting.app.workspace.TaskPullRequestOwnership;
import io.github.shiftinglabs.shifting.core.domain.PullRequest;
import io.github.shiftinglabs.shifting.core.store.AppSettingsStore;
import org.springframework.stereotype.Service;

import java.util.List;
import java.util.Optional;
import java.util.stream.Stream;

import static com.google.common.base.Preconditions.checkArgument;
import static com.google.common.collect.ImmutableList.toImmutableList;
import static java.util.Objects.requireNonNull;

/** The forms that a pull request's task put in its conversation. Each starts a backport only by the user's click, as the one on the pull request's page does. */
@Service
public class EarlyBackportOffers
{
    private static final String PREFIX = "early-backport.offers.";
    private final AppSettingsStore settings;
    private final ObjectMapper mapper;
    private final EarlyBackportService service;
    private final TaskPullRequestOwnership ownership;

    public EarlyBackportOffers(AppSettingsStore settings, ObjectMapper mapper, EarlyBackportService service, TaskPullRequestOwnership ownership)
    {
        this.settings = requireNonNull(settings, "settings is null");
        this.mapper = requireNonNull(mapper, "mapper is null");
        this.service = requireNonNull(service, "service is null");
        this.ownership = requireNonNull(ownership, "ownership is null");
    }

    /** {@code destination} is the repository the user named, when it is one the pull request can go to. */
    public record Offer(String turnId, int number, Optional<String> destination) {}

    String offer(AgentTask task, AgentTurn turn, Optional<String> repository)
    {
        String workspaceId = task.workspaceId().orElseThrow();
        PullRequest pr = ownership.linkedPullRequest(task).filter(TaskPullRequestOwnership::isOpen)
                .orElseThrow(() -> new IllegalArgumentException("This task has no open pull request yet; open one first"));
        List<Destination> all = service.destinations(workspaceId);
        checkArgument(!all.isEmpty(), "No repository is linked as a Fork of this one");
        Optional<String> named = repository.flatMap(name -> all.stream()
                .filter(each -> each.repository().equalsIgnoreCase(name) || each.repository().substring(each.repository().indexOf('/') + 1).equalsIgnoreCase(name)).findFirst())
                .map(Destination::workspaceId);
        Offer offer = new Offer(turn.id().toString(), pr.number(), named.or(() -> all.size() == 1 ? Optional.of(all.getFirst().workspaceId()) : Optional.empty()));
        List<Offer> kept = Stream.concat(list(task.id().toString()).stream().filter(each -> !each.turnId().equals(offer.turnId())), Stream.of(offer)).collect(toImmutableList());
        JsonSettings.write(settings, mapper, PREFIX + task.id(), kept);
        // Which repositories there are is the user's to see: some of them may be private.
        return "The form is in the conversation. Nothing has started; the user chooses the repository and presses Start.";
    }

    public List<Offer> list(String taskId)
    {
        return settings.get(PREFIX + taskId).map(json -> {
            try {
                return ImmutableList.copyOf(mapper.readValue(json, new TypeReference<List<Offer>>() {}));
            }
            catch (JsonProcessingException failure) {
                throw new IllegalStateException("Could not read the backport forms", failure);
            }
        }).orElse(ImmutableList.of());
    }
}
