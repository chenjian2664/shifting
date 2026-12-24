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
package io.github.shiftinglabs.shifting.app.service.pr;

import com.google.common.base.CharMatcher;
import com.google.common.base.Splitter;
import com.google.common.base.Throwables;
import com.google.common.collect.ImmutableList;
import com.google.common.collect.ImmutableMap;
import com.google.common.collect.ImmutableSet;
import io.github.shiftinglabs.shifting.app.git.command.GitCommandRunner;
import io.github.shiftinglabs.shifting.app.git.command.GitCommandRunner.Result;
import io.github.shiftinglabs.shifting.app.service.hosting.HostingIntegrations;
import io.github.shiftinglabs.shifting.app.service.hosting.HostingPullRequestService;
import io.github.shiftinglabs.shifting.core.domain.DiffCommit;
import io.github.shiftinglabs.shifting.core.domain.DiffFile;
import io.github.shiftinglabs.shifting.core.domain.DiffFileContent;
import io.github.shiftinglabs.shifting.core.domain.PrDetailFreshness;
import io.github.shiftinglabs.shifting.core.domain.PrDiffEtags;
import io.github.shiftinglabs.shifting.core.domain.PrRawDetail;
import io.github.shiftinglabs.shifting.core.domain.PullRequestCheckLog;
import io.github.shiftinglabs.shifting.core.domain.PullRequestDetail;
import io.github.shiftinglabs.shifting.core.domain.StoredPrDetail;
import io.github.shiftinglabs.shifting.core.domain.StoredPrDiff;
import io.github.shiftinglabs.shifting.core.hosting.HostingFailure;
import io.github.shiftinglabs.shifting.core.hosting.PullRequestContentReader;
import io.github.shiftinglabs.shifting.core.store.PrDetailStore;
import io.github.shiftinglabs.shifting.core.store.PrDiffStore;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.atomic.AtomicLong;
import java.util.function.Supplier;
import java.util.function.UnaryOperator;

import static io.github.shiftinglabs.shifting.core.domain.Checks.checkText;
import static io.github.shiftinglabs.shifting.core.domain.Failures.joined;
import static java.nio.charset.StandardCharsets.UTF_8;
import static java.util.Objects.requireNonNull;
import static java.util.concurrent.CompletableFuture.failedFuture;
import static java.util.concurrent.CompletableFuture.supplyAsync;

/** Owns persisted pull-request detail and diff snapshots. */
@Service
public class PullRequestSnapshotService
{
    private static final StoredPrDiff EMPTY_DIFF = new StoredPrDiff(ImmutableList.of(), ImmutableList.of());
    // The window draws every line and colored word of a diff: 20,000 lines, or 5 MB of minified code, take it gigabytes of memory.
    private static final int MAXIMUM_BUILT_LINES = 10_000;
    private static final int MAXIMUM_BUILT_CHARACTERS = 500_000;

    private final HostingIntegrations integrations;
    private final HostingPullRequestService requests;
    private final PrDetailStore details;
    private final PrDiffStore diffs;
    private final GitCommandRunner git;
    // Odd while a row is being cleared, so a read taken outside the snapshot lock can tell that a clear overlapped it.
    private final AtomicLong clears = new AtomicLong();

    public PullRequestSnapshotService(HostingIntegrations integrations, HostingPullRequestService requests,
            PrDetailStore details, PrDiffStore diffs, GitCommandRunner git)
    {
        this.integrations = requireNonNull(integrations, "integrations is null");
        this.requests = requireNonNull(requests, "requests is null");
        this.details = requireNonNull(details, "details is null");
        this.diffs = requireNonNull(diffs, "diffs is null");
        this.git = requireNonNull(git, "git is null");
    }

    Optional<PullRequestDetail> findDetail(String repo, int number, long prId, Optional<PullRequestDetail.CiStatus> ciStatus)
    {
        return details.find(prId)
                .map(stored -> PullRequestDetailMapper.toPullRequestDetail(prId, repo, number, stored, stored.viewerCanWrite(), ciStatus));
    }

    PullRequestCheckLog readCheckLog(PullRequestRead route, long jobId)
    {
        return integrations.of(route.target()).contents().readCheckLog(route.target(), route.number(), jobId);
    }

    void rerunFailedChecks(PullRequestRead route)
    {
        integrations.of(route.target()).writer().rerunFailedChecks(route.target(), route.number());
    }

    List<DiffFile> getDiffFiles(long prId, String baseSha, String headSha)
    {
        return storedDiff(prId, baseSha, headSha).files();
    }

    /** Freezing a review needs the bytes and their validation from the same cached artifact. */
    List<DiffFile> getValidatedDiffFiles(long prId, String headSha)
    {
        checkText(headSha, "head");
        // The provider's recorded base trails the base branch tip, so only it, not a freshly fetched tip, identifies the cached diff.
        Optional<String> baseSha = details.find(prId).map(StoredPrDetail::raw).map(PrRawDetail::baseSha);
        return diffs.find(prId, null, null)
                .filter(diff -> baseSha.isPresent() && diff.baseSha().equals(baseSha)
                        && diff.headSha().filter(headSha::equals).isPresent()
                        && diff.validatedAt().isPresent())
                .map(StoredPrDiff::files)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.CONFLICT,
                        "Pull request diff is not validated for the requested commits; refresh the pull request and try again"));
    }

    List<DiffCommit> getDiffCommits(long prId)
    {
        return storedDiff(prId, null, null).commits();
    }

    PullRequestFileContent getFileContent(long prId, String path, String baseSha, String headSha)
    {
        StoredPrDiff stored = storedDiff(prId, baseSha, headSha);
        DiffFile file = changedFile(stored, path);
        DiffFileContent content = Optional.ofNullable(stored.fileContents().get(path)).orElseThrow(() -> missing("Pull request file content"));
        return new PullRequestFileContent(content.oldContent(), content.newContent(), file.patch() == null ? buildPatch(file, content) : Optional.empty());
    }

    private static DiffFile changedFile(StoredPrDiff diff, String path)
    {
        checkText(path, "path");
        return diff.files().stream().filter(file -> file.filename().equals(path)).findFirst()
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.CONFLICT, "This file is no longer in the diff. Refresh the pull request."));
    }

    private Optional<String> buildPatch(DiffFile file, DiffFileContent content)
    {
        Result diff = git.compare(bytes(content.oldContent()), bytes(content.newContent()));
        if (diff.exitCode() != 1 && !diff.successful()) {
            throw new ResponseStatusException(HttpStatus.INTERNAL_SERVER_ERROR, "Git could not build this diff.");
        }
        if (diff.output().length() > MAXIMUM_BUILT_CHARACTERS || diff.output().lines().count() > MAXIMUM_BUILT_LINES) {
            throw tooLarge();
        }
        int hunks = diff.output().indexOf("\n@@ ");
        if (hunks < 0) {
            return Optional.empty();
        }
        String patch = CharMatcher.is('\n').trimTrailingFrom(diff.output().substring(hunks + 1));
        // From another start it would show changes that are not this pull request's.
        if (changes(patch, "+") != file.additions() || changes(patch, "-") != file.deletions()) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "This diff does not match the changes counted for the file. Refresh the pull request.");
        }
        return Optional.of(patch);
    }

    private static long changes(String patch, String kind)
    {
        return Splitter.on('\n').splitToStream(patch).filter(line -> line.startsWith(kind)).count();
    }

    private static byte[] bytes(String text)
    {
        return text == null ? new byte[0] : text.getBytes(UTF_8);
    }

    private static ResponseStatusException tooLarge()
    {
        return new ResponseStatusException(HttpStatus.PAYLOAD_TOO_LARGE, "This diff is too large to show here.");
    }

    private static boolean tooLong(String text)
    {
        return text != null && text.length() > GitCommandRunner.MAXIMUM_OUTPUT_BYTES;
    }

    PrDetailFreshness findFreshness(long prId)
    {
        return Optional.ofNullable(details.findFreshness(prId)).orElseGet(PrDetailFreshness::unknown);
    }

    void prepareScope(long prId, String scope)
    {
        if (!matchesScope(prId, scope)) {
            clearRemote(prId);
        }
    }

    boolean matchesScope(long prId, String scope)
    {
        return details.findCredentialScope(prId).filter(scope::equals).isPresent();
    }

    void clearRemote(long prId)
    {
        clears.incrementAndGet();
        try {
            details.clearRemote(prId);
            diffs.deleteByPrIds(ImmutableSet.of(prId));
        }
        finally {
            clears.incrementAndGet();
        }
    }

    long clears()
    {
        return clears.get();
    }

    static boolean inaccessible(RuntimeException failure)
    {
        return Throwables.getCausalChain(failure).stream().anyMatch(cause -> {
            if (cause instanceof HostingFailure hosting) {
                return switch (hosting.kind()) {
                    case AUTHENTICATION_REQUIRED, FORBIDDEN, MISSING_OR_INACCESSIBLE -> true;
                    default -> false;
                };
            }
            return cause instanceof ResponseStatusException response && switch (response.getStatusCode().value()) {
                case 401, 403, 404 -> true;
                default -> false;
            };
        });
    }

    private <T> T readRemote(long prId, Supplier<T> read)
    {
        try {
            return read.get();
        }
        catch (RuntimeException failure) {
            if (inaccessible(failure)) {
                clearRemote(prId);
            }
            throw failure;
        }
    }

    StoredPrDetail saveMetadata(long prId, PrRawDetail raw, boolean viewerCanWrite, PullRequestRead route)
    {
        Optional<StoredPrDetail> previous = details.find(prId);
        StoredPrDetail existing = previous.orElseGet(() -> new StoredPrDetail(raw, ImmutableList.of(), ImmutableList.of(), ImmutableList.of(),
                ImmutableList.of(StoredPrDetail.REVIEWS, StoredPrDetail.TIMELINE, StoredPrDetail.COMMENTS, StoredPrDetail.COMMITS,
                        StoredPrDetail.REVIEW_THREADS, StoredPrDetail.REACTIONS, StoredPrDetail.CHECKS), viewerCanWrite));
        boolean headChanged = !Objects.equals(existing.raw().headSha(), raw.headSha());
        List<String> unavailable = new ArrayList<>(existing.unavailableSections());
        boolean commitsChanged = headChanged || !Objects.equals(existing.raw().baseSha(), raw.baseSha());
        if (commitsChanged && !unavailable.contains(StoredPrDetail.COMMITS)) {
            unavailable.add(StoredPrDetail.COMMITS);
        }
        if (headChanged && !unavailable.contains(StoredPrDetail.CHECKS)) {
            unavailable.add(StoredPrDetail.CHECKS);
        }
        StoredPrDetail stored = new StoredPrDetail(raw, existing.reviews(), existing.timeline(), headChanged ? ImmutableList.of() : existing.checkRuns(),
                unavailable, viewerCanWrite);
        details.saveMetadata(prId, stored);
        details.setCredentialScope(prId, route.scope());
        return stored;
    }

    StoredPrDetail saveDiscussion(long prId, StoredPrDetail fetched, Instant sourceUpdatedAt, PullRequestRead route)
    {
        details.saveDiscussion(prId, fetched, sourceUpdatedAt);
        details.setCredentialScope(prId, route.scope());
        // Partial sources are merged by the store; use the retained successful data too.
        return fetched.reviewsComplete() && fetched.timelineComplete() ? fetched : details.find(prId).orElse(fetched);
    }

    /** Asks for the checks of the stored head on a thread of their own, so the discussion can be read meanwhile; {@link #saveChecks} takes the answer. */
    CompletableFuture<PullRequestContentReader.Checks> askForChecks(PullRequestRead route, long prId, StoredPrDetail existing)
    {
        prepareScope(prId, route.scope());
        String headSha = existing.raw().headSha();
        if (headSha == null || headSha.isBlank()) {
            return failedFuture(new ResponseStatusException(HttpStatus.BAD_GATEWAY, "Hosting provider returned no head commit for checks"));
        }
        Optional<String> checksEtag = existing.checkRunsComplete() ? details.findCheckRunsEtag(prId) : Optional.empty();
        Optional<String> statusesEtag = existing.checkRunsComplete() ? details.findCommitStatusesEtag(prId) : Optional.empty();
        PullRequestContentReader contents = integrations.of(route.target()).contents();
        return supplyAsync(() -> contents.checks(route.target(), route.number(), headSha, existing.checkRuns(), checksEtag, statusesEtag), Thread::startVirtualThread);
    }

    /** Waits for the checks and stores them beside whatever was saved while they were asked for. */
    StoredPrDetail saveChecks(PullRequestRead route, long prId, CompletableFuture<PullRequestContentReader.Checks> asked)
    {
        PullRequestContentReader.Checks checks = readRemote(prId, () -> joined(asked));
        StoredPrDetail existing = details.find(prId).orElseThrow(() -> missing("Pull request detail"));
        List<String> unavailable = new ArrayList<>(existing.unavailableSections());
        unavailable.removeIf(StoredPrDetail.CHECKS::equals);
        if (!checks.complete()) {
            unavailable.add(StoredPrDetail.CHECKS);
        }
        StoredPrDetail stored = new StoredPrDetail(
                existing.raw(),
                existing.reviews(),
                existing.timeline(),
                checks.checkRuns(),
                unavailable,
                existing.viewerCanWrite());
        details.saveStatus(prId, stored);
        details.setCredentialScope(prId, route.scope());
        // Only a full refresh validates the timeline; a status response must not undo a write's invalidation.
        details.updateStatusEtags(prId, checks.complete() ? checks.checkRunsEtag() : Optional.empty(), checks.complete() ? checks.commitStatusesEtag() : Optional.empty());
        return stored;
    }

    boolean defaultDiffMatches(long prId, PrRawDetail raw)
    {
        return raw.baseSha() != null && raw.headSha() != null && diffs.defaultDiffValidated(prId, raw.baseSha(), raw.headSha());
    }

    void refreshDefaultDiff(PullRequestRead route, long prId)
    {
        prepareScope(prId, route.scope());
        StoredPrDiff stored = diffs.find(prId, null, null).orElse(EMPTY_DIFF);
        Optional<StoredPrDetail> detail = details.find(prId);
        Optional<PrRawDetail> raw = detail.map(StoredPrDetail::raw);
        if (raw.filter(value -> value.baseSha() != null && value.headSha() != null).isEmpty()) {
            PrRawDetail fetched = readRemote(prId, () -> requests.refresh(route.session(), route.repository().id(), route.number(), true)).detail();
            if (fetched.baseSha() == null || fetched.headSha() == null) {
                throw new ResponseStatusException(HttpStatus.BAD_GATEWAY, "Hosting provider returned no diff commit coordinates");
            }
            raw = Optional.of(saveMetadata(prId, fetched, detail.map(StoredPrDetail::viewerCanWrite).orElse(false), route).raw());
        }
        Optional<String> baseSha = raw.map(PrRawDetail::baseSha);
        Optional<String> headSha = raw.map(PrRawDetail::headSha);
        boolean sameCoordinates = baseSha.isPresent() && headSha.isPresent() && stored.baseSha().equals(baseSha) && stored.headSha().equals(headSha);
        PrDiffEtags etags = sameCoordinates ? diffs.findDefaultEtags(prId) : PrDiffEtags.none();
        PullRequestContentReader.Diff fetched = readRemote(prId, () -> integrations.of(route.target()).contents().diff(
                route.target(), route.number(), Optional.empty(), Optional.empty(), stored, etags));
        if (baseSha.isPresent() && headSha.isPresent()) {
            // The default endpoints follow a moving PR. Do not label their bytes with coordinates that moved during retrieval.
            PrRawDetail verified = readRemote(prId, () -> requests.refresh(route.session(), route.repository().id(), route.number(), true)).detail();
            boolean unchanged = baseSha.orElseThrow().equals(verified.baseSha()) && headSha.orElseThrow().equals(verified.headSha());
            if (!unchanged) {
                throw new ResponseStatusException(HttpStatus.CONFLICT, "Pull request changed while fetching its diff; refresh again");
            }
        }
        diffs.saveDefault(prId, new StoredPrDiff(fetched.files(), fetched.commits(),
                        sameCoordinates ? stored.fileContents() : ImmutableMap.of(), baseSha, headSha, Optional.of(Instant.now())),
                fetched.etags());
    }

    void refreshDiff(PullRequestRead route, long prId, String baseSha, String headSha)
    {
        prepareScope(prId, route.scope());
        validateRange(baseSha, headSha);
        if (baseSha == null) {
            refreshDefaultDiff(route, prId);
            return;
        }
        if (details.find(prId).isEmpty()) {
            PrRawDetail fetched = readRemote(prId, () -> requests.refresh(route.session(), route.repository().id(), route.number(), false)).detail();
            saveMetadata(prId, fetched, false, route);
        }
        Map<String, DiffFileContent> fileContents = diffs.find(prId, baseSha, headSha)
                .filter(stored -> stored.baseSha().equals(Optional.of(baseSha)) && stored.headSha().equals(Optional.of(headSha)))
                .map(StoredPrDiff::fileContents)
                .orElseGet(ImmutableMap::of);
        List<DiffFile> files = readRemote(prId, () -> integrations.of(route.target()).contents().diff(route.target(), route.number(),
                Optional.of(baseSha), Optional.of(headSha), EMPTY_DIFF, PrDiffEtags.none()).files());
        StoredPrDiff fetched = new StoredPrDiff(files, ImmutableList.of(), fileContents,
                Optional.of(baseSha), Optional.of(headSha), Optional.of(Instant.now()));
        diffs.save(prId, baseSha, headSha, fetched);
    }

    void refreshFileContent(PullRequestRead route, long prId, String path, String baseSha, String headSha)
    {
        prepareScope(prId, route.scope());
        validateRange(baseSha, headSha);
        StoredPrDiff stored = storedDiff(prId, baseSha, headSha);
        DiffFile file = changedFile(stored, path);
        String contentBase = baseSha == null ? stored.baseSha().orElse(null) : baseSha;
        String contentHead = headSha == null ? stored.headSha().orElse(null) : headSha;
        if (contentBase == null || contentHead == null) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "Refresh the diff before opening file content");
        }
        if (stored.baseSha().equals(Optional.of(contentBase)) && stored.headSha().equals(Optional.of(contentHead)) && stored.fileContents().containsKey(path)) {
            return;
        }
        DiffFileContent content = readRemote(prId, () -> integrations.of(route.target()).contents().fileContent(
                route.target(), route.number(), file, contentBase, contentHead, baseSha == null));
        if (file.patch() == null && (tooLong(content.oldContent()) || tooLong(content.newContent()))) {
            throw tooLarge();
        }
        if (baseSha == null) {
            if (!diffs.saveDefaultFileContent(prId, contentBase, contentHead, path, content)) {
                throw new ResponseStatusException(HttpStatus.CONFLICT, "Pull request diff changed while fetching file content; refresh again");
            }
        }
        else {
            diffs.saveFileContent(prId, baseSha, headSha, path, content);
        }
    }

    Optional<StoredPrDetail> patchDetail(PullRequestRead route, long prId, UnaryOperator<StoredPrDetail> patcher)
    {
        requireNonNull(patcher, "patcher is null");
        return route.withSnapshot(() -> {
            Optional<StoredPrDetail> patched = matchesScope(prId, route.scope()) ? details.find(prId).map(patcher) : Optional.empty();
            patched.ifPresent(detail -> details.saveCached(prId, detail));
            return patched;
        });
    }

    private StoredPrDiff storedDiff(long prId, String baseSha, String headSha)
    {
        validateRange(baseSha, headSha);
        return diffs.find(prId, baseSha, headSha)
                .orElseThrow(() -> missing("Pull request diff"));
    }

    private static void validateRange(String baseSha, String headSha)
    {
        if ((baseSha == null) != (headSha == null)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "base and head must be provided together");
        }
        if (baseSha != null) {
            checkText(baseSha, "base");
            checkText(headSha, "head");
        }
    }

    static ResponseStatusException missing(String name)
    {
        return new ResponseStatusException(HttpStatus.NOT_FOUND, name + " has not been refreshed");
    }
}
