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
package io.github.shiftinglabs.shifting.app.assistant;

import com.fasterxml.jackson.annotation.JsonInclude;
import com.google.common.collect.ImmutableList;
import com.google.common.collect.ImmutableMap;
import io.github.shiftinglabs.shifting.app.agenda.AgendaPages;
import io.github.shiftinglabs.shifting.app.agenda.AgendaRefs;
import io.github.shiftinglabs.shifting.app.items.Discussion;
import io.github.shiftinglabs.shifting.app.service.pr.PullRequestService;
import io.github.shiftinglabs.shifting.core.domain.AgendaTarget;
import io.github.shiftinglabs.shifting.core.domain.PullRequest;
import io.github.shiftinglabs.shifting.core.domain.StoredPrDetail;
import io.github.shiftinglabs.shifting.core.domain.Workspace;
import io.github.shiftinglabs.shifting.core.store.PrDetailStore;
import io.github.shiftinglabs.shifting.core.store.PullRequestStore;
import io.github.shiftinglabs.shifting.core.store.WorkspaceStore;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.stereotype.Component;

import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;

import static com.google.common.base.Preconditions.checkArgument;
import static io.github.shiftinglabs.shifting.app.config.AsyncConfig.IO_EXECUTOR;
import static io.github.shiftinglabs.shifting.app.utils.ContextText.clip;
import static java.util.Objects.requireNonNull;

/**
 * What people said on a pull request, for the assistant's {@code discussion} read: reviews with their verdict and text, inline comments
 * with where they are and their replies, and conversation comments, newest first, from the detail Shifting stored. It never waits on the
 * host: a stored copy older than the pull request's latest activity says so, and is refreshed in the background for a later read.
 */
@Component
class AssistantDiscussion
{
    private static final Logger log = LoggerFactory.getLogger(AssistantDiscussion.class);
    private static final int TEXT = 800;
    // As fresh as the background refresh asks for: activity newer than the stored copy is worth a read a minute after the last one.
    private static final Duration REFRESH = Duration.ofMinutes(1);

    private final PullRequestStore pullRequests;
    private final PrDetailStore details;
    private final WorkspaceStore workspaces;
    private final PullRequestService service;
    private final ExecutorService executor;
    private final Set<Long> refreshing = ConcurrentHashMap.newKeySet();

    AssistantDiscussion(PullRequestStore pullRequests, PrDetailStore details, WorkspaceStore workspaces, PullRequestService service,
            @Qualifier(IO_EXECUTOR) ExecutorService executor)
    {
        this.pullRequests = requireNonNull(pullRequests, "pullRequests is null");
        this.details = requireNonNull(details, "details is null");
        this.workspaces = requireNonNull(workspaces, "workspaces is null");
        this.service = requireNonNull(service, "service is null");
        this.executor = requireNonNull(executor, "executor is null");
    }

    /** One page of what was said, newest first; an empty page for a pull request Shifting does not hold. */
    AssistantReader.Page read(String ref, int page)
    {
        checkArgument(AgendaRefs.kind(ref) == AgendaRefs.Kind.PR, "discussion reads a pr: ref");
        Optional<PullRequest> found = AgendaRefs.numbered(ref).flatMap(numbered -> pullRequests.findIdByRepoAndNumber(numbered.repo(), numbered.number()))
                .flatMap(pullRequests::findById);
        if (found.isEmpty()) {
            return new AssistantReader.Page(new Read("discussion", ref, Optional.empty(), Optional.empty(), ImmutableList.of(), Optional.empty()), ImmutableMap.of());
        }
        PullRequest pr = found.orElseThrow();
        String canonical = AgendaRefs.pull(pr.repo(), pr.number());
        Optional<StoredPrDetail> detail = details.find(pr.id());
        Optional<Instant> asOf = details.findFreshness(pr.id()).discussionAt();
        Optional<Instant> activity = Optional.ofNullable(pr.activityAt()).or(() -> Optional.ofNullable(pr.updatedAt()));
        Optional<String> note = Optional.empty();
        if (detail.isEmpty() || asOf.isEmpty() || activity.filter(at -> at.isAfter(asOf.orElseThrow())).isPresent()) {
            refresh(pr);
            note = Optional.of(detail.isEmpty() ? "Shifting has not read this pull request's discussion yet; it is reading it now"
                    : "Newer activity is not in this copy yet; Shifting is reading it again");
        }
        List<Discussion.Entry> said = detail.map(stored -> Discussion.entries(stored.timeline(), body -> clip(body, TEXT))).orElse(ImmutableList.of());
        int from = Math.min(said.size(), page * AgendaPages.PAGE);
        int to = Math.min(said.size(), from + AgendaPages.PAGE);
        Optional<String> workspace = pullRequests.findHostingIdentity(pr.id()).flatMap(identity -> workspaces.findByHostingRepositoryId(identity.repositoryId()))
                .map(Workspace::id);
        return new AssistantReader.Page(new Read("discussion", canonical, asOf, note, said.subList(from, to), to < said.size() ? Optional.of(page + 1) : Optional.empty()),
                ImmutableMap.of(canonical, Optional.of(AgendaTarget.pull(pr.id(), pr.repo(), pr.number(), workspace))));
    }

    /** Reads the pull request from its host on the IO pool, once at a time; the turn that asked has already answered from the stored copy. */
    void refresh(PullRequest pr)
    {
        if (!refreshing.add(pr.id())) {
            return;
        }
        try {
            executor.execute(() -> {
                try {
                    service.warmDetail(pr.repo(), pr.number(), REFRESH);
                }
                catch (RuntimeException failure) {
                    log.info("Could not refresh the discussion of {}#{}: {}", pr.repo(), pr.number(), failure.toString());
                }
                finally {
                    refreshing.remove(pr.id());
                }
            });
        }
        catch (RuntimeException rejected) {
            refreshing.remove(pr.id());
            log.info("Could not queue a refresh of {}#{}: {}", pr.repo(), pr.number(), rejected.toString());
        }
    }

    /**
     * A pull request's discussion as the assistant reads it.
     *
     * @param asOf when Shifting last read the discussion from the host; empty before it ever did
     * @param note why the copy may miss what was said lately, when it may
     */
    @JsonInclude(JsonInclude.Include.NON_EMPTY)
    record Read(String kind, String ref, Optional<Instant> asOf, Optional<String> note, List<Discussion.Entry> entries, Optional<Integer> nextPage) {}
}
