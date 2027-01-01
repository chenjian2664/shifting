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
package io.github.shiftinglabs.shifting.app.guide;

import com.fasterxml.jackson.annotation.JsonInclude;
import com.google.common.collect.ImmutableList;
import com.google.common.hash.Hashing;
import io.github.shiftinglabs.codej.Turn;
import io.github.shiftinglabs.shifting.agent.spi.AgentUnavailableException;
import io.github.shiftinglabs.shifting.app.context.QuestionFile;
import io.github.shiftinglabs.shifting.app.guide.GuideLesson.Note;
import io.github.shiftinglabs.shifting.app.guide.GuideSources.Snapshot;
import io.github.shiftinglabs.shifting.app.service.pr.PullRequestRead;
import io.github.shiftinglabs.shifting.app.service.pr.PullRequestService;
import io.github.shiftinglabs.shifting.app.workspace.WorkspaceHostingRead;
import io.github.shiftinglabs.shifting.app.workspace.WorkspaceHostingService;
import io.github.shiftinglabs.shifting.core.domain.PrRawDetail;
import io.github.shiftinglabs.shifting.core.domain.StoredPrDetail;
import io.github.shiftinglabs.shifting.core.guide.GuideStore;
import io.github.shiftinglabs.shifting.core.guide.GuideStore.Entry;
import io.github.shiftinglabs.shifting.core.review.ReviewConflictException;
import lombok.Builder;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.stream.Stream;

import static com.google.common.base.Preconditions.checkArgument;
import static com.google.common.collect.ImmutableList.toImmutableList;
import static io.github.shiftinglabs.shifting.app.config.AsyncConfig.IO_EXECUTOR;
import static io.github.shiftinglabs.shifting.app.guide.GuideJson.decode;
import static io.github.shiftinglabs.shifting.app.guide.GuideJson.encode;
import static io.github.shiftinglabs.shifting.core.domain.Checks.checkOptionalSha;
import static io.github.shiftinglabs.shifting.core.domain.Checks.checkOptionalText;
import static io.github.shiftinglabs.shifting.core.domain.Checks.checkSha;
import static io.github.shiftinglabs.shifting.core.domain.Checks.checkText;
import static java.nio.charset.StandardCharsets.UTF_8;
import static java.util.Objects.requireNonNull;

/** Private, source-bound lessons. Submitted questions survive cancellation or restart independently of the reply. */
@Service
public class GuideService
{
    private final PullRequestService pulls;
    private final GuideSources sources;
    private final GuideLocalSources local;
    private final WorkspaceHostingService workspaces;
    private final GuideTeacher teacher;
    private final GuideStore store;
    private final ExecutorService executor;
    private final Map<String, Job> running = new ConcurrentHashMap<>();
    private final Map<String, String> failures = new ConcurrentHashMap<>();

    GuideService(PullRequestService pulls, GuideSources sources, GuideLocalSources local, WorkspaceHostingService workspaces, GuideTeacher teacher,
            GuideStore store, @Qualifier(IO_EXECUTOR) ExecutorService executor)
    {
        this.pulls = requireNonNull(pulls, "pulls is null");
        this.sources = requireNonNull(sources, "sources is null");
        this.local = requireNonNull(local, "local is null");
        this.workspaces = requireNonNull(workspaces, "workspaces is null");
        this.teacher = requireNonNull(teacher, "teacher is null");
        this.store = requireNonNull(store, "store is null");
        this.executor = requireNonNull(executor, "executor is null");
    }

    public GuideView view(Subject subject)
    {
        return view(resolve(subject));
    }

    private GuideView view(Target target)
    {
        Optional<UUID> job = Optional.ofNullable(running.get(target.key())).map(value -> value.id);
        Optional<PrRawDetail> current = target.route().flatMap(pulls::findStoredDetail).map(StoredPrDetail::raw)
                .filter(detail -> target.subject().head().orElseThrow().equals(detail.headSha()));
        Optional<String> base = current.map(PrRawDetail::baseSha);
        Optional<String> selected = target.subject().revision().or(() -> base).filter(value -> !value.equals("none"));
        String revision = target.revision(selected);
        Optional<Entry> exact = store.read(target.workspace(), revision);
        boolean stale = target.route().isPresent() && (current.isEmpty() || !revision.equals(target.revision(base)));
        // A library selection must never silently open a different revision.
        Optional<Entry> displayed = exact.or(() -> target.index().filter(_ -> target.subject().revision().isEmpty())
                .flatMap(index -> store.read(target.workspace(), index))
                .filter(pointer -> !pointer.document().equals(revision))
                .flatMap(pointer -> store.read(target.workspace(), pointer.document())));
        Optional<GuideLesson> lesson = displayed.map(entry -> decode(entry.document(), GuideLesson.class));
        if (target.subject().revision().isPresent() && stale) {
            return new GuideView(0, lesson, Optional.empty(), Optional.empty());
        }
        return new GuideView(exact.filter(_ -> !stale).map(Entry::version).orElse(0L), lesson, job, Optional.ofNullable(failures.get(target.key())));
    }

    public GuideView start(Subject subject, GuideRequest request, List<QuestionFile> files)
    {
        Target target = resolve(subject);
        GuideView view = view(target);
        if (view.running().filter(request.requestId()::equals).isPresent()) {
            return view;
        }
        checkVersion(view, request.version());
        if (request.action().equals("open") && view.version() > 0) {
            return view;
        }
        Optional<GuideLesson> prior = view.lesson().filter(_ -> view.version() > 0);
        // The guide this one follows, whose Recall and notes the user may want again.
        Optional<GuideLesson> previous = view.lesson().filter(_ -> view.version() == 0);
        checkArgument(request.action().equals("open") || prior.isPresent(), "Open the guide for this revision first");
        checkArgument(subject.revision().isEmpty() || prior.isPresent(), "This lesson is read-only. Open the current pull request to learn its latest revision.");
        if (request.action().equals("open") && (subject.topicId().isPresent() || subject.lessonId().isPresent())) {
            checkArgument(request.question().isPresent(), "Enter a topic to learn");
        }
        Job job = new Job(request.requestId());
        if (running.putIfAbsent(target.key(), job) != null) {
            throw new ReviewConflictException("Another step is already being prepared");
        }
        failures.remove(target.key());
        try {
            if (request.action().equals("ask")) {
                GuideLesson lesson = prior.orElseThrow();
                GuideLesson asked = lesson.asked(request);
                if (asked != lesson) {
                    save(target, request.version(), asked);
                }
            }
            executor.execute(() -> generate(target, job, request, files, prior, previous));
        }
        catch (RuntimeException failure) {
            running.remove(target.key(), job);
            throw failure;
        }
        return view(target);
    }

    private void generate(Target target, Job job, GuideRequest request, List<QuestionFile> files, Optional<GuideLesson> prior, Optional<GuideLesson> previous)
    {
        try {
            if (job.stopped) {
                return;
            }
            Snapshot snapshot = snapshot(target, request, prior);
            if (job.stopped) {
                return;
            }
            GuideLesson step = teacher.generate(target.workspace(), new GuideTurn(request, snapshot, prior, files), job::started);
            GuideLesson next = previous.map(step::after).orElse(step);
            if (job.stopped) {
                return;
            }
            Target current = resolve(target.subject());
            if (!current.key().equals(target.key())) {
                throw new ReviewConflictException("The workspace account changed. Reopen this lesson.");
            }
            current.route().ifPresent(route -> sources.checkHead(route, next.head(), next.base()));
            synchronized (job) {
                if (!job.stopped) {
                    accept(target, request, next, prior);
                }
            }
        }
        catch (RuntimeException failure) {
            synchronized (job) {
                if (!job.stopped) {
                    failures.put(target.key(), switch (failure) {
                        case ResponseStatusException rejected -> Optional.ofNullable(rejected.getReason()).orElse("Refresh this PR and retry.");
                        case ReviewConflictException _, AgentUnavailableException _, IllegalArgumentException _, IllegalStateException _ ->
                                Optional.ofNullable(failure.getMessage()).orElse("Retry this step.");
                        default -> "Could not prepare this step. Retry the guide.";
                    });
                }
            }
        }
        finally {
            running.remove(target.key(), job);
        }
    }

    private Snapshot snapshot(Target target, GuideRequest request, Optional<GuideLesson> prior)
    {
        Subject subject = target.subject();
        if (target.route().isPresent()) {
            Snapshot patch = sources.read(target.route().orElseThrow(), subject.head().orElseThrow());
            return prior.map(patch::continuing).orElse(patch);
        }
        return prior.map(lesson -> new Snapshot(lesson.question(), lesson.head(), lesson.base(), lesson.evidence(), lesson.gaps()))
                .orElseGet(() -> local.read(target.workspace(), subject.taskId(), subject.artifactId(), subject.pageId(), request.question()));
    }

    // Only one model turn may run per target. Navigation, notes and Recall can change while it runs.
    private synchronized void accept(Target target, GuideRequest request, GuideLesson prepared, Optional<GuideLesson> prior)
    {
        boolean opening = request.action().equals("open");
        String revision = target.revision(prepared.base());
        Optional<Entry> latest = opening ? Optional.empty() : store.read(target.workspace(), revision);
        GuideLesson lesson = prepared;
        if (!opening) {
            GuideLesson current = decode(latest.orElseThrow().document(), GuideLesson.class);
            GuideLesson initial = prior.orElseThrow();
            if (!current.scenes().equals(initial.scenes()) || !current.exchanges().equals(initial.exchanges())) {
                throw new ReviewConflictException("The lesson changed. Reload before continuing.");
            }
            lesson = prepared.toBuilder().recall(current.recall()).notes(current.notes()).moment(current.moment()).activity(current.activity()).build();
        }
        if (request.action().equals("ask")) {
            lesson = lesson.answered(request);
        }
        else {
            GuideScene scene = lesson.scenes().getLast();
            GuideMoment start = new GuideMoment(scene.key(), scene.cues().getFirst().id(), 0, Optional.empty(), Optional.empty(), Optional.empty(), Optional.empty());
            lesson = lesson.log(opening ? "opened" : "taught", request.question().orElse(scene.title()), Optional.of(start), Optional.of(request));
        }
        save(target, latest.map(Entry::version).orElse(0L), lesson);
        if (opening) {
            target.index().ifPresent(index -> {
                long version = store.read(target.workspace(), index).map(Entry::version).orElse(0L);
                store.save(target.workspace(), index, version, revision);
            });
        }
    }

    public GuideView stop(Subject subject, UUID id)
    {
        Target target = resolve(subject);
        Job job = running.get(target.key());
        if (job != null && job.id.equals(id)) {
            job.cancel();
            running.remove(target.key(), job);
        }
        return view(target);
    }

    public GuideView remember(Subject subject, long version, String recall, Optional<GuideMoment> moment, Optional<List<Note>> notes, Optional<String> interaction)
    {
        Target target = resolve(subject);
        GuideView view = view(target);
        checkVersion(view, version);
        GuideLesson current = view.lesson().filter(_ -> version > 0)
                .orElseThrow(() -> new ReviewConflictException("Open this revision before saving Recall"));
        save(target, version, current.remember(recall, moment, notes, interaction));
        return view(target);
    }

    private static void checkVersion(GuideView view, long expected)
    {
        if (view.version() != expected) {
            throw new ReviewConflictException("The guide changed. Reload before continuing.");
        }
    }

    private Target resolve(Subject subject)
    {
        if (subject.number().isEmpty()) {
            String scope = workspaceScope(subject.workspaceId());
            return new Target(subject, Optional.empty(), scope, Optional.empty(), digest(scope + ":" + encode(subject)));
        }
        int number = subject.number().orElseThrow();
        PullRequestRead route = pulls.prepareRead(subject.workspaceId(), subject.repo().orElseThrow(), number);
        // A focused lesson has its own revision history. Opening one leaves the default PR guide's saved place and history untouched.
        String identity = subject.workspaceId() + ":" + route.scope() + ":" + number + subject.lessonId().map(id -> ":lesson:" + id).orElse("");
        return new Target(subject, Optional.of(route), route.scope(), Optional.of(digest(identity)), digest(identity + ":" + subject.head().orElseThrow()));
    }

    private String workspaceScope(String workspaceId)
    {
        WorkspaceHostingRead read = workspaces.storedRead(workspaceId);
        return read.session().cacheScope() + ":" + read.repository().id();
    }

    public List<Summary> library(String workspaceId)
    {
        return library(store.read(workspaceId, digest("lessons:" + workspaceScope(workspaceId))));
    }

    private static List<Summary> library(Optional<Entry> entry)
    {
        return entry.map(value -> decode(value.document(), Library.class).items()).orElse(ImmutableList.of());
    }

    // The library contains references only. Its key, like a lesson's, includes the account and repository.
    private synchronized void save(Target target, long version, GuideLesson lesson)
    {
        store.save(target.workspace(), target.revision(lesson.base()), version, encode(lesson));
        String index = digest("lessons:" + target.scope());
        Optional<Entry> previous = store.read(target.workspace(), index);
        Subject subject = target.subject();
        if (target.route().isPresent()) {
            subject = subject.toBuilder().revision(Optional.of(lesson.base().orElse("none"))).build();
        }
        Summary summary = new Summary(subject, lesson.question(), lesson.head(), lesson.questionCount(), Instant.now().toString());
        List<Summary> items = Stream.concat(Stream.of(summary), library(previous).stream().filter(item -> !item.subject().equals(summary.subject()))).collect(toImmutableList());
        store.save(target.workspace(), index, previous.map(Entry::version).orElse(0L), encode(new Library(items)));
    }

    private static String digest(String value)
    {
        return Hashing.sha256().hashString(value, UTF_8).toString();
    }

    @JsonInclude(JsonInclude.Include.NON_ABSENT)
    @Builder(toBuilder = true)
    public record Subject(String workspaceId, Optional<String> repo, Optional<Integer> number, Optional<String> head, Optional<String> taskId,
            Optional<String> artifactId, Optional<String> pageId, Optional<UUID> topicId, Optional<String> revision, Optional<UUID> lessonId)
    {
        public Subject
        {
            checkText(workspaceId, "workspaceId");
            checkOptionalText(repo, "repo");
            checkOptionalSha(head, "head");
            checkOptionalText(taskId, "taskId", 256);
            checkOptionalText(artifactId, "artifactId", 256);
            checkOptionalText(pageId, "pageId", 256);
            checkArgument(Stream.of(number, taskId, artifactId, topicId).filter(Optional::isPresent).count() == 1, "Choose one lesson source");
            checkArgument(number.isPresent() == repo.isPresent() && number.isPresent() == head.isPresent(), "Specify the repository, number and head together");
            number.ifPresent(value -> checkArgument(value > 0, "Expected a positive PR number"));
            checkArgument(pageId.isPresent() == artifactId.isPresent(), "An artifact requires its page version");
            checkArgument(lessonId.isEmpty() || topicId.isEmpty(), "A topic already identifies its own lesson");
            checkArgument(revision.isEmpty() || number.isPresent(), "Only a pull request has a revision");
            revision.filter(value -> !value.equals("none")).ifPresent(value -> checkSha(value, "revision"));
        }
    }

    public record Summary(Subject subject, String title, String head, long questions, String updatedAt) {}

    private record Library(List<Summary> items)
    {
        private Library
        {
            items = ImmutableList.copyOf(items);
        }
    }

    private record Target(Subject subject, Optional<PullRequestRead> route, String scope, Optional<String> index, String key)
    {
        String revision(Optional<String> base)
        {
            return route.isPresent() ? digest(key + ":" + base.orElse("")) : key;
        }

        String workspace()
        {
            return subject.workspaceId();
        }
    }

    private static final class Job
    {
        private final UUID id;
        private volatile boolean stopped;
        private Optional<Turn> turn = Optional.empty();

        private Job(UUID id)
        {
            this.id = id;
        }

        private synchronized void started(Turn value)
        {
            turn = Optional.of(value);
            if (stopped) {
                value.interrupt();
            }
        }

        private synchronized void cancel()
        {
            stopped = true;
            turn.ifPresent(Turn::interrupt);
        }
    }
}
