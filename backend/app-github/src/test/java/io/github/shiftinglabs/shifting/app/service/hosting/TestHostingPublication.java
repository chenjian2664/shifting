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
import io.github.shiftinglabs.shifting.app.access.RepositoryAccess;
import io.github.shiftinglabs.shifting.app.access.RepositoryDisclosure;
import io.github.shiftinglabs.shifting.core.domain.InlineReviewComment;
import io.github.shiftinglabs.shifting.core.domain.RepoRef;
import io.github.shiftinglabs.shifting.core.hosting.CommentTarget;
import io.github.shiftinglabs.shifting.core.hosting.HostingAccess;
import io.github.shiftinglabs.shifting.core.hosting.HostingInstance;
import io.github.shiftinglabs.shifting.core.hosting.HostingIntegration;
import io.github.shiftinglabs.shifting.core.hosting.HostingRepository;
import io.github.shiftinglabs.shifting.core.hosting.HostingTarget;
import io.github.shiftinglabs.shifting.core.hosting.IssueClient;
import io.github.shiftinglabs.shifting.core.hosting.MergeStrategy;
import io.github.shiftinglabs.shifting.core.hosting.PostedPicture;
import io.github.shiftinglabs.shifting.core.hosting.PullRequestWriter;
import io.github.shiftinglabs.shifting.core.hosting.RemoteHostingRepository;
import io.github.shiftinglabs.shifting.core.hosting.RepositoryVisibility;
import io.github.shiftinglabs.shifting.core.hosting.ReviewVerdict;
import io.github.shiftinglabs.shifting.core.store.HostingIdentityStore;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.support.StaticListableBeanFactory;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

import java.net.URI;
import java.util.Optional;
import java.util.OptionalLong;

import static io.github.shiftinglabs.shifting.app.service.hosting.HostingIntegrationFixtures.integrations;
import static io.github.shiftinglabs.shifting.app.service.hosting.HostingIntegrationFixtures.issues;
import static io.github.shiftinglabs.shifting.core.hosting.HostingProvider.GITHUB;
import static io.github.shiftinglabs.shifting.core.hosting.RepositoryVisibility.PRIVATE;
import static io.github.shiftinglabs.shifting.core.hosting.RepositoryVisibility.PUBLIC;
import static io.github.shiftinglabs.shifting.core.hosting.RepositoryVisibility.UNKNOWN;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.argThat;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

class TestHostingPublication
{
    private static final String PRIVATE_KEY = "DEMO-7";
    private static final HostingInstance SERVER = new HostingInstance(1, GITHUB, URI.create("https://github.com"), URI.create("https://api.github.com"));
    private static final HostingTarget TARGET = new HostingTarget(new HostingAccess(SERVER, "token"), repository(2, "owner/repo"));
    private final HostingIntegration provider = issues(GITHUB, mock(IssueClient.class));
    private final HostingIdentityStore identities = mock(HostingIdentityStore.class);
    private final RepositoryDisclosure disclosure = mock(RepositoryDisclosure.class);
    private final HostingIntegration guarded;

    TestHostingPublication()
    {
        StaticListableBeanFactory beans = new StaticListableBeanFactory();
        beans.addBean("disclosure", disclosure);
        guarded = new HostingPublication(integrations(provider), identities, beans.getBeanProvider(RepositoryDisclosure.class)).guard(provider);
    }

    @BeforeEach
    void setUp()
    {
        when(provider.repositories().findByPath(TARGET.access(), "owner/repo")).thenReturn(remote(TARGET.repository(), PUBLIC));
        doThrow(new IllegalArgumentException("Private content")).when(disclosure).checkPublish(eq(TARGET.repository()), eq(PUBLIC), argThat(words -> words.contains(PRIVATE_KEY)));
    }

    @Test
    void checksAllPublicWordsBeforeAnyProviderMutation()
    {
        PullRequestWriter writer = guarded.writer();
        RepoRef repo = RepoRef.of("owner", "repo");
        InlineReviewComment first = comment("Ready");
        InlineReviewComment last = comment(PRIVATE_KEY);
        assertThatThrownBy(() -> writer.create(TARGET, repo, "branch", "main", PRIVATE_KEY, "text", true)).hasMessageContaining("Private content");
        assertThatThrownBy(() -> writer.create(TARGET, repo, "branch", "main", "Title", PRIVATE_KEY, false)).hasMessageContaining("Private content");
        assertThatThrownBy(() -> writer.createBranch(TARGET, repo, PRIVATE_KEY, "sha")).hasMessageContaining("Private content");
        assertThatThrownBy(() -> writer.updateTitle(TARGET, 3, PRIVATE_KEY)).hasMessageContaining("Private content");
        assertThatThrownBy(() -> writer.updateDescription(TARGET, 3, PRIVATE_KEY)).hasMessageContaining("Private content");
        assertThatThrownBy(() -> writer.comment(TARGET, 3, PRIVATE_KEY)).hasMessageContaining("Private content");
        assertThatThrownBy(() -> writer.createReviewComment(TARGET, 3, last)).hasMessageContaining("Private content");
        assertThatThrownBy(() -> writer.replyToReviewComment(TARGET, 3, 4, PRIVATE_KEY)).hasMessageContaining("Private content");
        assertThatThrownBy(() -> writer.editComment(TARGET, 3, CommentTarget.REVIEW, 4, PRIVATE_KEY)).hasMessageContaining("Private content");
        assertThatThrownBy(() -> writer.submitReview(TARGET, 3, ReviewVerdict.COMMENT, "Review", ImmutableList.of(first, last), "sha")).hasMessageContaining("Private content");
        assertThatThrownBy(() -> writer.submitReview(TARGET, 3, ReviewVerdict.APPROVE, PRIVATE_KEY, ImmutableList.of(), "sha")).hasMessageContaining("Private content");
        assertThatThrownBy(() -> writer.addPicture(TARGET, new PostedPicture(PRIVATE_KEY, "image/png", new byte[] {1}))).hasMessageContaining("Private content");
        assertThatThrownBy(() -> guarded.issues().create(TARGET, "Title", PRIVATE_KEY))
                .isInstanceOfSatisfying(ResponseStatusException.class, denied -> {
                    assertThat(denied.getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);
                    assertThat(denied.getReason()).isEqualTo("Private content");
                });
        assertThatThrownBy(() -> guarded.issues().comment(TARGET, 3, PRIVATE_KEY)).hasMessageContaining("Private content");
        verifyNoInteractions(provider.writer(), provider.issues());
    }

    @Test
    void anAgentCannotUploadAnUninspectableImage()
    {
        PostedPicture picture = new PostedPicture("photo.png", "image/png", new byte[] {1});
        assertThatThrownBy(() -> RepositoryAccess.as(RepositoryAccess.ASSISTANT_ACTOR).run(() -> guarded.writer().addPicture(TARGET, picture)))
                .hasMessageContaining("direct user action");
        verifyNoInteractions(provider.writer());
    }

    @Test
    void checksLiveVisibilityEvenWhenThePreviousWriteWasPrivate()
    {
        when(provider.repositories().findByPath(TARGET.access(), "owner/repo")).thenReturn(remote(TARGET.repository(), PRIVATE), remote(TARGET.repository(), PUBLIC));
        guarded.writer().comment(TARGET, 3, PRIVATE_KEY);
        assertThatThrownBy(() -> guarded.writer().comment(TARGET, 3, PRIVATE_KEY)).hasMessageContaining("Private content");
        verify(provider.writer()).comment(TARGET, 3, PRIVATE_KEY);
    }

    @Test
    void aTemporaryLocalIdDoesNotBypassTheWatchedWorkspacesPolicy()
    {
        HostingRepository watched = TARGET.repository();
        var temporary = new HostingRepository(Long.MAX_VALUE, watched.instanceId(), watched.remoteId(), watched.fullPath(),
                watched.webUrl(), watched.httpCloneUrl(), watched.sshCloneUrl(), watched.defaultBranch());
        when(identities.findRepository(TARGET.access().server(), watched.remoteId())).thenReturn(Optional.of(watched));
        var target = new HostingTarget(TARGET.access(), temporary);

        assertThatThrownBy(() -> guarded.writer().comment(target, 3, PRIVATE_KEY)).hasMessageContaining("Private content");
        verify(disclosure).checkPublish(watched, PUBLIC, ImmutableList.of(PRIVATE_KEY));
        verifyNoInteractions(provider.writer());
    }

    @Test
    void checksTheForkWhenCreatingABranch()
    {
        HostingRepository fork = repository(4, "other/repo");
        RemoteHostingRepository remote = remote(fork, PRIVATE);
        when(provider.repositories().findByPath(TARGET.access(), fork.fullPath())).thenReturn(remote);
        when(identities.upsertRepository(1, remote)).thenReturn(fork);
        guarded.writer().createBranch(TARGET, RepoRef.of("other", "repo"), "new", "sha");
        verify(disclosure).checkPublish(fork, PRIVATE, ImmutableList.of("new"));
        verify(provider.writer()).createBranch(TARGET, RepoRef.of("other", "repo"), "new", "sha");
    }

    @Test
    void refusesAReassignedPathAndChecksAnUnknownDestinationEvenForAnEmptyWrite()
    {
        when(provider.repositories().findByPath(TARGET.access(), "owner/repo")).thenReturn(remote(repository(4, "owner/repo"), PRIVATE), remote(TARGET.repository(), UNKNOWN));
        doThrow(new IllegalArgumentException("Unknown visibility")).when(disclosure).checkPublish(TARGET.repository(), UNKNOWN, ImmutableList.of());
        assertThatThrownBy(() -> guarded.issues().comment(TARGET, 3, PRIVATE_KEY)).hasMessageContaining("repository changed");
        assertThatThrownBy(() -> guarded.writer().merge(TARGET, 3, MergeStrategy.MERGE, "sha")).hasMessageContaining("Unknown visibility");
        verifyNoInteractions(provider.writer(), provider.issues());
    }

    @Test
    void readsDoNotCheckPublicationRights()
    {
        guarded.issues().preview(TARGET, 7);
        guarded.writer().hasMergeQueue(TARGET, "main");
        guarded.ci().inspect(TARGET, 7);
        verifyNoInteractions(provider.repositories(), disclosure);
    }

    private static InlineReviewComment comment(String body)
    {
        return new InlineReviewComment("a.txt", body, 1, "RIGHT", null, null, null, OptionalLong.empty());
    }

    private static HostingRepository repository(long id, String name)
    {
        URI url = URI.create("https://github.com/" + name);
        return new HostingRepository(id, SERVER.id(), Long.toString(id), name, url, URI.create(url + ".git"), Optional.empty(), Optional.of("main"));
    }

    private static RemoteHostingRepository remote(HostingRepository repo, RepositoryVisibility visibility)
    {
        return new RemoteHostingRepository(repo.remoteId(), repo.fullPath(), repo.webUrl(), repo.httpCloneUrl(), repo.sshCloneUrl(), repo.defaultBranch(), visibility);
    }
}
