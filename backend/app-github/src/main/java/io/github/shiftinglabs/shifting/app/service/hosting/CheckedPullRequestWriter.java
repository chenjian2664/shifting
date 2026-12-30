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
package io.github.shiftinglabs.shifting.app.service.hosting;

import com.google.common.collect.ImmutableList;
import io.github.shiftinglabs.shifting.core.domain.CreatedPullRequest;
import io.github.shiftinglabs.shifting.core.domain.InlineReviewComment;
import io.github.shiftinglabs.shifting.core.domain.MergeResult;
import io.github.shiftinglabs.shifting.core.domain.PrTimelineComment;
import io.github.shiftinglabs.shifting.core.domain.PrTimelineEvent;
import io.github.shiftinglabs.shifting.core.domain.RepoRef;
import io.github.shiftinglabs.shifting.core.hosting.CommentTarget;
import io.github.shiftinglabs.shifting.core.hosting.HostingTarget;
import io.github.shiftinglabs.shifting.core.hosting.MergeStrategy;
import io.github.shiftinglabs.shifting.core.hosting.PostedPicture;
import io.github.shiftinglabs.shifting.core.hosting.PullRequestWriter;
import io.github.shiftinglabs.shifting.core.hosting.Reaction;
import io.github.shiftinglabs.shifting.core.hosting.ReviewVerdict;
import io.github.shiftinglabs.shifting.core.hosting.SubmittedReview;
import io.github.shiftinglabs.shifting.core.hosting.WriteAuthorization;

import java.util.List;
import java.util.Optional;

import static com.google.common.base.Preconditions.checkArgument;
import static io.github.shiftinglabs.shifting.app.access.RepositoryAccess.caller;

record CheckedPullRequestWriter(PullRequestWriter delegate, HostingPublication publication)
        implements PullRequestWriter
{
    @Override
    public PrTimelineEvent comment(HostingTarget target, int number, String body)
    {
        publication.check(target, body);
        return delegate.comment(target, number, body);
    }

    @Override
    public PrTimelineEvent createReviewComment(HostingTarget target, int number, InlineReviewComment comment)
    {
        publication.check(target, comment.path(), comment.body());
        return delegate.createReviewComment(target, number, comment);
    }

    @Override
    public Optional<PrTimelineComment> replyToReviewComment(HostingTarget target, int number, long commentId, String body)
    {
        publication.check(target, body);
        return delegate.replyToReviewComment(target, number, commentId, body);
    }

    @Override
    public void editComment(HostingTarget target, int number, CommentTarget comment, long commentId, String body)
    {
        publication.check(target, body);
        delegate.editComment(target, number, comment, commentId, body);
    }

    @Override
    public String addPicture(HostingTarget target, PostedPicture picture)
    {
        checkArgument(caller().role().isEmpty(), "Only a direct user action may upload an image.");
        publication.check(target, picture.name());
        return delegate.addPicture(target, picture);
    }

    @Override
    public boolean toggleReaction(HostingTarget target, int number, CommentTarget comment, Long commentId, Reaction reaction, Boolean viewerHasReacted)
    {
        publication.check(target);
        return delegate.toggleReaction(target, number, comment, commentId, reaction, viewerHasReacted);
    }

    @Override
    public void updateTitle(HostingTarget target, int number, String title)
    {
        publication.check(target, title);
        delegate.updateTitle(target, number, title);
    }

    @Override
    public void updateDescription(HostingTarget target, int number, String description)
    {
        publication.check(target, description);
        delegate.updateDescription(target, number, description);
    }

    @Override
    public void close(HostingTarget target, int number)
    {
        publication.check(target);
        delegate.close(target, number);
    }

    @Override
    public void close(HostingTarget target, int number, WriteAuthorization authorization)
    {
        publication.check(target);
        delegate.close(target, number, authorization);
    }

    @Override
    public SubmittedReview approve(HostingTarget target, int number, String commitId, WriteAuthorization authorization)
    {
        publication.check(target);
        return delegate.approve(target, number, commitId, authorization);
    }

    @Override
    public void reopen(HostingTarget target, int number)
    {
        publication.check(target);
        delegate.reopen(target, number);
    }

    @Override
    public void markReady(HostingTarget target, int number)
    {
        publication.check(target);
        delegate.markReady(target, number);
    }

    @Override
    public void markDraft(HostingTarget target, int number)
    {
        publication.check(target);
        delegate.markDraft(target, number);
    }

    @Override
    public void updateBranch(HostingTarget target, int number, String headSha, boolean rebase)
    {
        publication.check(target);
        delegate.updateBranch(target, number, headSha, rebase);
    }

    @Override
    public void updateMetadata(HostingTarget target, int number, Optional<List<String>> assignees, Optional<List<String>> labels)
    {
        publication.check(target, ImmutableList.<String>builder().addAll(assignees.orElse(ImmutableList.of())).addAll(labels.orElse(ImmutableList.of())).build());
        delegate.updateMetadata(target, number, assignees, labels);
    }

    @Override
    public void updateReviewer(HostingTarget target, int number, String login, boolean requested)
    {
        publication.check(target, login);
        delegate.updateReviewer(target, number, login, requested);
    }

    @Override
    public void resolveThread(HostingTarget target, int number, long commentId, boolean resolved)
    {
        publication.check(target);
        delegate.resolveThread(target, number, commentId, resolved);
    }

    @Override
    public SubmittedReview submitReview(HostingTarget target, int number, ReviewVerdict verdict, String body, List<InlineReviewComment> comments, String commitId)
    {
        // GitLab sends these separately. Check the whole review before its first comment goes out.
        ImmutableList.Builder<String> content = ImmutableList.builder();
        Optional.ofNullable(body).ifPresent(content::add);
        comments.forEach(comment -> content.add(comment.path(), comment.body()));
        publication.check(target, content.build());
        return delegate.submitReview(target, number, verdict, body, comments, commitId);
    }

    @Override
    public String defaultMergeStrategy(HostingTarget target, int number)
    {
        return delegate.defaultMergeStrategy(target, number);
    }

    @Override
    public MergeResult merge(HostingTarget target, int number, MergeStrategy strategy, String headSha)
    {
        publication.check(target);
        return delegate.merge(target, number, strategy, headSha);
    }

    @Override
    public MergeResult merge(HostingTarget target, int number, MergeStrategy strategy, String headSha, WriteAuthorization authorization)
    {
        publication.check(target);
        return delegate.merge(target, number, strategy, headSha, authorization);
    }

    @Override
    public void rerunFailedChecks(HostingTarget target, int number)
    {
        publication.check(target);
        delegate.rerunFailedChecks(target, number);
    }

    @Override
    public void removeFromMergeQueue(HostingTarget target, int number, boolean autoMerge)
    {
        publication.check(target);
        delegate.removeFromMergeQueue(target, number, autoMerge);
    }

    @Override
    public boolean hasMergeQueue(HostingTarget target, String baseRef)
    {
        return delegate.hasMergeQueue(target, baseRef);
    }

    @Override
    public void createBranch(HostingTarget target, RepoRef repository, String branch, String sha)
    {
        publication.checkBranch(target, repository, branch);
        delegate.createBranch(target, repository, branch, sha);
    }

    @Override
    public CreatedPullRequest create(HostingTarget target, RepoRef headRepository, String branch, String base, String title, String body, boolean draft)
    {
        publication.check(target, headRepository.fullName(), branch, base, title, body);
        return delegate.create(target, headRepository, branch, base, title, body, draft);
    }
}
