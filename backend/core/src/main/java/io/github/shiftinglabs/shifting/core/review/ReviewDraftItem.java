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
package io.github.shiftinglabs.shifting.core.review;

import com.google.common.collect.ImmutableList;
import lombok.AccessLevel;
import lombok.Builder;

import java.util.List;
import java.util.Optional;
import java.util.OptionalInt;
import java.util.OptionalLong;

import static com.google.common.base.Preconditions.checkArgument;
import static io.github.shiftinglabs.shifting.core.domain.Checks.checkOptionalText;
import static java.util.Objects.requireNonNull;

/**
 * One outgoing inline comment in the user's local pending review. A promoted finding keeps the
 * finding identity and revision its text comes from; its body is the user's to edit and never
 * writes back to the finding.
 *
 * @param follows whether the text is still the finding's own. Such a comment changes with its finding and leaves the
 *        review when the finding is withdrawn; once the user changed the text, nothing but the user changes it
 */
@Builder(builderClassName = "Draft", builderMethodName = "", toBuilder = true, access = AccessLevel.PRIVATE)
public record ReviewDraftItem(
        String id,
        Source source,
        Optional<String> findingId,
        OptionalInt findingRevision,
        String path,
        String side,
        int line,
        OptionalInt startLine,
        String body,
        boolean included,
        Optional<ReviewPublication> publication,
        Optional<String> commitId,
        OptionalLong replyToCommentId,
        List<CodeLine> codeLines,
        boolean follows)
{
    public ReviewDraftItem
    {
        requireNonNull(id, "id is null");
        requireNonNull(source, "source is null");
        requireNonNull(findingId, "findingId is null");
        requireNonNull(findingRevision, "findingRevision is null");
        requireNonNull(path, "path is null");
        requireNonNull(side, "side is null");
        checkArgument(line > 0, "line is not positive");
        requireNonNull(startLine, "startLine is null");
        startLine.ifPresent(value -> checkArgument(value > 0 && value <= line, "invalid line range"));
        requireNonNull(body, "body is null");
        requireNonNull(publication, "publication is null");
        requireNonNull(replyToCommentId, "replyToCommentId is null");
        replyToCommentId.ifPresent(value -> checkArgument(value > 0, "replyToCommentId is not positive"));
        checkOptionalText(commitId, "commitId");
        checkArgument((source == Source.AGENT_FINDING) == findingId.isPresent(), "findingId and source disagree");
        // Retained items predate saved excerpts.
        codeLines = codeLines == null ? ImmutableList.of() : ImmutableList.copyOf(codeLines);
        checkArgument(!follows || findingId.isPresent(), "only a finding's comment follows it");
    }

    public ReviewDraftItem(String id, Source source, Optional<String> findingId, OptionalInt findingRevision, String path, String side, int line, OptionalInt startLine,
            String body, boolean included, Optional<ReviewPublication> publication, Optional<String> commitId, OptionalLong replyToCommentId, List<CodeLine> codeLines)
    {
        this(id, source, findingId, findingRevision, path, side, line, startLine, body, included, publication, commitId, replyToCommentId, codeLines, false);
    }

    public ReviewDraftItem(String id, Source source, Optional<String> findingId, OptionalInt findingRevision, String path, String side, int line, OptionalInt startLine,
            String body, boolean included, Optional<ReviewPublication> publication, Optional<String> commitId, OptionalLong replyToCommentId)
    {
        this(id, source, findingId, findingRevision, path, side, line, startLine, body, included, publication, commitId, replyToCommentId, ImmutableList.of());
    }

    public boolean published()
    {
        return publication.filter(value -> value.state() == ReviewPublication.State.PUBLISHED).isPresent();
    }

    /** The user's text for the comment. Other words than the finding's are theirs to keep. */
    public ReviewDraftItem withBody(String updatedBody)
    {
        return toBuilder().body(updatedBody).follows(follows && updatedBody.equals(body)).build();
    }

    /** The comment in its finding's own words, which follow the finding from here on. */
    public ReviewDraftItem following()
    {
        return toBuilder().follows(true).build();
    }

    public ReviewDraftItem withIncluded(boolean updatedIncluded)
    {
        return toBuilder().included(updatedIncluded).build();
    }

    public ReviewDraftItem withPublication(Optional<ReviewPublication> updatedPublication)
    {
        return toBuilder().publication(updatedPublication).build();
    }

    public ReviewDraftItem withCommitId(String updatedCommitId)
    {
        return toBuilder().commitId(Optional.of(updatedCommitId)).build();
    }

    public record CodeLine(int lineNumber, String prefix, String text) {}

    public enum Source
    {
        MANUAL,
        AGENT_FINDING
    }
}
