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
package io.github.shiftinglabs.shifting.core.backport;

import com.google.common.collect.ImmutableList;
import lombok.AccessLevel;
import lombok.Builder;

import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.function.Consumer;
import java.util.regex.Pattern;

import static com.google.common.base.Preconditions.checkArgument;
import static io.github.shiftinglabs.shifting.core.domain.Checks.checkOptionalText;
import static io.github.shiftinglabs.shifting.core.domain.Checks.checkSha;
import static io.github.shiftinglabs.shifting.core.domain.Checks.checkText;
import static java.util.Objects.requireNonNull;

/**
 * A pull request that is copied into a fork before it merges, so that the fork's CI runs beside its own. An ordinary task of the fork makes the
 * copy; this row is what Shifting follows. Nothing in it is ever told to the pull request's own side.
 *
 * @param sourceTaskId the task that develops the pull request, when there was one at the start
 * @param copiedHead the head of the pull request whose commits the task copied last
 * @param merged whether the task was given what landed, in place of the commits as they were
 * @param check what the pull request breaks in the fork, as the task last found it
 * @param asked what the user last sent to the pull request's own task
 */
@Builder(builderClassName = "Draft", builderMethodName = "", toBuilder = true, access = AccessLevel.PRIVATE)
public record EarlyBackport(
        String id, String sourceWorkspaceId, String sourceRepository, int number, Optional<String> sourceTaskId, String targetWorkspaceId, String targetTaskId,
        String copiedHead, boolean merged, Optional<Check> check, Optional<Asked> asked, State state, Optional<String> reason, long version, Instant createdAt, Instant updatedAt)
{
    public EarlyBackport
    {
        checkText(id, "id", 100);
        checkText(sourceWorkspaceId, "sourceWorkspaceId", 100);
        checkText(sourceRepository, "sourceRepository");
        checkArgument(number > 0, "number is not positive");
        checkOptionalText(sourceTaskId, "sourceTaskId", 100);
        checkText(targetWorkspaceId, "targetWorkspaceId", 100);
        checkText(targetTaskId, "targetTaskId", 100);
        checkArgument(!sourceWorkspaceId.equals(targetWorkspaceId), "A pull request is copied into another repository");
        checkSha(copiedHead, "copiedHead");
        requireNonNull(check, "check is null");
        requireNonNull(asked, "asked is null");
        requireNonNull(state, "state is null");
        requireNonNull(reason, "reason is null");
        checkArgument(version >= 0, "version is negative");
        requireNonNull(createdAt, "createdAt is null");
        requireNonNull(updatedAt, "updatedAt is null");
    }

    public enum State { ACTIVE, STOPPED }

    /** What can be asked of the pull request. Each is a fixed sentence about a public name, so nothing else can travel with it. */
    public enum Ask
    {
        KEEP_BESIDE("Keep the old %s beside the new one"),
        KEEP_BEHAVIOR("Keep the old behavior of %s by default"),
        MAKE_PUBLIC("Make %s public again"),
        OPEN_TO_SUBCLASSES("Let a subclass change %s");

        private final String sentence;

        Ask(String sentence)
        {
            this.sentence = sentence;
        }

        public String about(String name)
        {
            return sentence.formatted(name);
        }
    }

    /**
     * One public change that breaks something in the fork.
     *
     * @param name what changed, as the public code has it
     * @param what how it changed, in the words of the fork's own task; never sent
     * @param files where the fork uses it; never sent
     * @param ask what would help, as the task sees it
     */
    public record Cause(String id, String name, String what, List<String> files, Ask ask)
    {
        public Cause
        {
            checkText(id, "id", 100);
            checkText(name, "name", 200);
            checkText(what, "what", 300);
            files = ImmutableList.copyOf(files);
            requireNonNull(ask, "ask is null");
        }
    }

    /**
     * What one look at the fork found.
     *
     * @param head the pull request's head that was checked
     * @param own how many other fixes touch only what the public code does not have
     */
    public record Check(String head, List<Cause> causes, int own, Instant at)
    {
        public Check
        {
            checkSha(head, "head");
            causes = ImmutableList.copyOf(causes);
            checkArgument(own >= 0, "own is negative");
            requireNonNull(at, "at is null");
        }
    }

    /** {@code head} is the pull request's head when it was asked; a later one brings the answer. No line means that the user asks for nothing. */
    public record Asked(String head, List<String> lines, Instant at)
    {
        public Asked
        {
            checkSha(head, "head");
            lines = ImmutableList.copyOf(lines);
            requireNonNull(at, "at is null");
        }
    }

    /**
     * Whether its own pull request must stay a draft: what it copies has not landed, or the task was not given what landed. A stopped one
     * stays one too, since a pull request that was turned down or is no longer followed may not go in by itself.
     */
    public boolean holdsDraft()
    {
        return !merged;
    }

    /** The text without a link to the copied pull request's repository, since a host may show one on the other side: each becomes code that says the same. */
    public String withoutLinks(String text)
    {
        String repository = "(?i)" + Pattern.quote(sourceRepository);
        return text.replaceAll("https?://[\\w.-]+/" + repository + "/(?:-/)?(?:pull|pulls|issues|merge_requests)/(\\d+)[\\w/#?=&.-]*", "`" + sourceRepository + "#$1`")
                .replaceAll("(?<![`\\w/.-])" + repository + "[#!](\\d+)\\b(?!`)", "`" + sourceRepository + "#$1`");
    }

    public boolean involves(String workspaceId)
    {
        return sourceWorkspaceId.equals(workspaceId) || targetWorkspaceId.equals(workspaceId);
    }

    public EarlyBackport withSourceTask(String taskId, Instant now)
    {
        return edit(now, draft -> draft.sourceTaskId = Optional.of(taskId));
    }

    public EarlyBackport copied(String head, boolean landed, Instant now)
    {
        return edit(now, draft -> {
            draft.copiedHead = head;
            draft.merged = landed;
            draft.reason = Optional.empty();
        });
    }

    public EarlyBackport checked(Check found, Instant now)
    {
        return edit(now, draft -> draft.check = Optional.of(found));
    }

    public EarlyBackport decided(Asked nothing, Instant now)
    {
        return edit(now, draft -> draft.asked = Optional.of(nothing));
    }

    public EarlyBackport asked(Asked sent, String taskId, Instant now)
    {
        return edit(now, draft -> {
            draft.asked = Optional.of(sent);
            draft.sourceTaskId = Optional.of(taskId);
        });
    }

    /** Why the pull request could not be followed the last time; it is tried again. */
    public EarlyBackport withReason(Optional<String> why, Instant now)
    {
        return edit(now, draft -> draft.reason = why);
    }

    public EarlyBackport stopped(Optional<String> why, Instant now)
    {
        return edit(now, draft -> {
            draft.state = State.STOPPED;
            draft.reason = why;
        });
    }

    public EarlyBackport withVersion(long next)
    {
        Draft draft = toBuilder();
        draft.version = next;
        return draft.build();
    }

    private EarlyBackport edit(Instant now, Consumer<Draft> edits)
    {
        Draft draft = toBuilder();
        draft.updatedAt = now;
        edits.accept(draft);
        return draft.build();
    }
}
