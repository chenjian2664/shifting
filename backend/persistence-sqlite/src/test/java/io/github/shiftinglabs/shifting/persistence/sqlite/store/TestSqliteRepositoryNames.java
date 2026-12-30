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
package io.github.shiftinglabs.shifting.persistence.sqlite.store;

import com.google.common.collect.ImmutableList;
import com.google.common.collect.ImmutableMap;
import io.github.shiftinglabs.shifting.agent.core.AgentConflictException;
import io.github.shiftinglabs.shifting.agent.core.AgentTask;
import io.github.shiftinglabs.shifting.agent.core.AgentTaskDefaults;
import io.github.shiftinglabs.shifting.agent.core.RepositoryIdentity;
import io.github.shiftinglabs.shifting.agent.core.TaskId;
import io.github.shiftinglabs.shifting.agent.core.TaskWorktree;
import io.github.shiftinglabs.shifting.agent.core.TitleSource;
import io.github.shiftinglabs.shifting.agent.spi.AgentLaneId;
import io.github.shiftinglabs.shifting.agent.spi.AgentPermissionPolicy;
import io.github.shiftinglabs.shifting.core.cherrypick.CherryPickExecution;
import io.github.shiftinglabs.shifting.core.cherrypick.CherryPickExecutionId;
import io.github.shiftinglabs.shifting.core.cherrypick.CherryPickItem;
import io.github.shiftinglabs.shifting.core.cherrypick.CherryPickLifecycle.Stage;
import io.github.shiftinglabs.shifting.core.ci.CiAutofixRun;
import io.github.shiftinglabs.shifting.core.ci.CiAutofixRunId;
import io.github.shiftinglabs.shifting.core.discussion.DiscussionMessage;
import io.github.shiftinglabs.shifting.core.discussion.ReviewCommentAnchor;
import io.github.shiftinglabs.shifting.core.discussion.ReviewFixApproval;
import io.github.shiftinglabs.shifting.core.discussion.ReviewFixReply;
import io.github.shiftinglabs.shifting.core.discussion.TalkAgent;
import io.github.shiftinglabs.shifting.core.discussion.TalkExchange;
import io.github.shiftinglabs.shifting.core.discussion.TalkShare;
import io.github.shiftinglabs.shifting.core.discussion.TaskDiscussion;
import io.github.shiftinglabs.shifting.core.domain.FetchedPullRequest;
import io.github.shiftinglabs.shifting.core.domain.HostedIssueSource;
import io.github.shiftinglabs.shifting.core.domain.IssueTask;
import io.github.shiftinglabs.shifting.core.domain.PullRequest;
import io.github.shiftinglabs.shifting.core.domain.PullRequestRef;
import io.github.shiftinglabs.shifting.core.domain.PullRequestSize;
import io.github.shiftinglabs.shifting.core.domain.PullRequestTask;
import io.github.shiftinglabs.shifting.core.domain.RepoRef;
import io.github.shiftinglabs.shifting.core.domain.RepositoryIssue;
import io.github.shiftinglabs.shifting.core.domain.TaskPullRequestLink;
import io.github.shiftinglabs.shifting.core.domain.Workspace;
import io.github.shiftinglabs.shifting.core.hosting.HostingInstance;
import io.github.shiftinglabs.shifting.core.hosting.HostingProvider;
import io.github.shiftinglabs.shifting.core.hosting.HostingRepository;
import io.github.shiftinglabs.shifting.core.hosting.HostingServer;
import io.github.shiftinglabs.shifting.core.hosting.RemoteHostingAccount;
import io.github.shiftinglabs.shifting.core.hosting.RemoteHostingRepository;
import io.github.shiftinglabs.shifting.core.hosting.RepositoryVisibility;
import io.github.shiftinglabs.shifting.core.localreview.LocalReviewThread;
import io.github.shiftinglabs.shifting.core.rebase.BranchRebase;
import io.github.shiftinglabs.shifting.core.rebase.BranchRebaseId;
import io.github.shiftinglabs.shifting.core.review.AgentReview;
import io.github.shiftinglabs.shifting.persistence.sqlite.entity.WorkspaceEntity;
import jakarta.persistence.EntityManager;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;

import java.net.URI;
import java.nio.file.Path;
import java.time.Instant;
import java.util.Locale;
import java.util.Optional;
import java.util.OptionalInt;
import java.util.OptionalLong;

import static io.github.shiftinglabs.shifting.agent.core.AgentTaskFixtures.created;
import static io.github.shiftinglabs.shifting.core.hosting.HostingServer.GITHUB_COM;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.assertj.core.api.Assertions.tuple;

class TestSqliteRepositoryNames
        extends AbstractTestSqliteStore
{
    private static final Instant NOW = Instant.parse("2026-08-21T00:00:00Z");
    private static final String BASE = "b".repeat(40);
    private static final String HEAD = "a".repeat(40);
    private static final String COMMENT = "review_comment:1";
    private static final DiscussionMessage QUESTION = new DiscussionMessage("question", DiscussionMessage.Author.USER, "Why?", NOW, Optional.empty());
    private static final DiscussionMessage ANSWER = new DiscussionMessage("answer", DiscussionMessage.Author.AGENT, "Because.", NOW, Optional.empty());
    private static final String LINKS = "workspace.linked-work.asks-";
    private static final HostingServer GITLAB_COM = new HostingServer(HostingProvider.GITLAB, URI.create("https://gitlab.com"), URI.create("https://gitlab.com/api/v4"));

    @Autowired
    private SqliteWorkspaceStore workspaces;

    @Autowired
    private SqliteHostingIdentityStore identities;

    @Autowired
    private SqliteAgentTaskStore tasks;

    @Autowired
    private SqlitePullRequestTaskStore assignments;

    @Autowired
    private SqliteCiAutofixStore ciRuns;

    @Autowired
    private SqliteCherryPickExecutionStore cherryPicks;

    @Autowired
    private SqliteBranchRebaseStore rebases;

    @Autowired
    private SqliteAgentReviewStore reviews;

    @Autowired
    private SqliteLocalReviewStore comments;

    @Autowired
    private SqliteTaskDiscussionStore discussions;

    @Autowired
    private SqliteTalkShareStore shares;

    @Autowired
    private SqliteReviewFixStore answers;

    @Autowired
    private SqliteTaskPullRequestLinkStore linked;

    @Autowired
    private SqliteIssueDevelopmentStore issues;

    @Autowired
    private SqliteHostingPullRequestStore listedPullRequests;

    @Autowired
    private SqlitePullRequestStore pullRequests;

    @Autowired
    private SqliteRepositoryIssueStore openIssues;

    @Autowired
    private SqliteAppSettingsStore settings;

    @Autowired
    private EntityManager entities;

    @DynamicPropertySource
    static void configureDatabase(DynamicPropertyRegistry registry)
    {
        // Match production startup, which also makes the unique index on the branch a CI repair holds.
        registerSqliteProperties(registry, newDatabaseUrl("shifting-repository-names-") + "?foreign_keys=ON", "update");
    }

    @ParameterizedTest
    @CsvSource({
            "https://github.com, owner/project, new-owner/project",
            "https://github.com, owner/project, Owner/Project",
            // A project can move into a group that ends in its old path.
            "https://gitlab.com, group/project, parent/group/project",
            // Its groups can be nested deeply.
            "https://gitlab.com, group/project, a-group-with-a-long-name/a-group-with-a-long-name/a-group-with-a-long-name/a-group-with-a-long-name/a-group/project",
            // A server can live under a path, which its repositories' names can begin with.
            "https://example.com/gitlab, GitLab/GitLab, GitLab/renamed"})
    void aRenamedRepositoryTakesItsSavedWorkAlong(String host, String before, String after)
    {
        HostingServer server = host.equals("https://github.com") ? GITHUB_COM : new HostingServer(HostingProvider.GITLAB, URI.create(host), URI.create(host + "/api/v4"));
        Workspace workspace = direct("renamed", server, 100, repo(before));
        Work work = save(workspace, "feature");
        Work elsewhere = save(direct("elsewhere", server.equals(GITHUB_COM) ? GITLAB_COM : GITHUB_COM, 100, repo(before)), "feature");

        workspaces.save(renamed(workspace, after, Optional.empty()));

        assertNames(work, after, after);
        assertThat(cherryPicks.find(work.cherryPick()).orElseThrow().delivery().orElseThrow().pullRequestUrl()).contains(host + "/" + after + "/pull/7");
        assertThat(ciRuns.findByActiveBranch(workspace.id(), after, "feature")).map(CiAutofixRun::id).contains(work.ciRun());
        assertThat(tasks.require(work.task()).version()).as("work that runs now goes on with the copy it has").isEqualTo(0);
        assertNames(elsewhere, before, before);
        assertThat(ciRuns.findByActiveBranch("elsewhere", before, "feature")).map(CiAutofixRun::id).contains(elsewhere.ciRun());
    }

    @Test
    void aCopyReadBeforeTheRenameDoesNotBringTheOldNameBack()
    {
        Workspace workspace = direct("copies", GITHUB_COM, 100, repo("owner/project"));
        Work work = save(workspace, "feature");
        AgentTask task = tasks.require(work.task());
        CiAutofixRun ciRun = ciRuns.find(work.ciRun()).orElseThrow();
        CherryPickExecution cherryPick = cherryPicks.find(work.cherryPick()).orElseThrow();
        BranchRebase rebase = rebases.find(work.rebase()).orElseThrow();
        AgentReview review = reviews.findReview(work.review()).orElseThrow();
        LocalReviewThread comment = comments.find(work.comment()).orElseThrow();
        TaskDiscussion discussion = discussions.find(work.discussion()).orElseThrow();

        workspaces.save(renamed(workspace, "new-owner/project", Optional.empty()));
        assertThat(tasks.update(task.withTitle("Later", TitleSource.USER, NOW.plusSeconds(9))).repository()).hasToString("new-owner/project");
        ciRuns.update(ciRun.pause(CiAutofixRun.PauseReason.ERROR, "Later", NOW.plusSeconds(9)));
        cherryPicks.save(cherryPick.withLifecycle(lifecycle -> lifecycle.inStage(Stage.CI_FIX), NOW.plusSeconds(9)));
        rebases.save(rebase.finish(BranchRebase.FinishReason.CANCELLED, "Later", Optional.empty(), NOW.plusSeconds(9)));
        reviews.updateReview(review.withFollowUpPaused(true, NOW.plusSeconds(9)));
        // These two are written back whole.
        assertThatThrownBy(() -> comments.update(comment.update(true, comment.messages(), comment.operations(), NOW.plusSeconds(9))))
                .isInstanceOf(AgentConflictException.class);
        assertThatThrownBy(() -> discussions.update(discussion.update(true, discussion.messages(), Optional.empty(), NOW.plusSeconds(9))))
                .isInstanceOf(AgentConflictException.class);

        assertNames(work, "new-owner/project", "new-owner/project");
        assertThat(cherryPicks.find(work.cherryPick()).orElseThrow().delivery().orElseThrow().pullRequestUrl()).contains("https://github.com/new-owner/project/pull/7");
    }

    @Test
    void workFromBeforeARenameThatNothingFollowedTakesTheNameWithTheNextSave()
    {
        // The host and the workspace have the new names already, as they do after a sync of an earlier version.
        Workspace direct = direct("direct", GITHUB_COM, 100, repo("new-owner/project"));
        Work directWork = save(direct, repo("owner/project"), repo("owner/project"), "feature");
        Workspace fork = fork("fork", 200, repo("contributor/new-fork"), 300, repo("new-upstream/project"));
        Work forkWork = save(fork, repo("contributor/fork"), repo("Upstream/Project"), "feature");

        workspaces.save(direct.withMetadataSyncAt(Optional.of(NOW), NOW));
        workspaces.save(fork.withMetadataSyncAt(Optional.of(NOW), NOW));

        assertNames(directWork, "new-owner/project", "new-owner/project");
        assertNames(forkWork, "contributor/new-fork", "new-upstream/project");
        // Their messages still have the old names.
        ImmutableMap.of("owner/project", "new-owner/project", "contributor/fork", "contributor/new-fork", "upstream/project", "new-upstream/project").forEach((before, after) ->
                assertThat(identities.findFormerRepositories(GITHUB_COM, before).keySet()).extracting(HostingRepository::fullPath).containsExactly(after));
    }

    @Test
    void anUpstreamsEarlierNameIsFollowedWhereverItWasSaved()
    {
        RepoRef before = repo("upstream/project");
        RepoRef now = repo("new-upstream/project");
        Workspace commented = fork("commented", 201, repo("contributor/commented"), 301, now);
        String comment = comment(task(commented, commented.selectedRepository()), commented.id(), before);
        Workspace talked = fork("talked", 202, repo("contributor/talked"), 301, now);
        String discussion = discussion(task(talked, talked.selectedRepository()), before);
        Workspace started = fork("started", 203, repo("contributor/started"), 301, now);
        TaskId issue = task(started, started.selectedRepository()).taskId();
        issue(issue, started, before);
        Workspace asked = fork("asked", 204, repo("contributor/asked"), 301, now);
        settings.put(LINKS, links(asked.id(), before.fullName(), before.fullName()));
        Workspace answered = fork("answered", 205, repo("contributor/answered"), 301, now);
        String answers = task(answered, answered.selectedRepository()).taskId().toString();
        this.answers.insertIfAbsent(ReviewFixReply.requested(answers, before.fullName(), 7, 1, 2, "answers", NOW));
        Workspace waiting = fork("waiting", 206, repo("contributor/waiting"), 301, now);
        String waitingTask = task(waiting, waiting.selectedRepository()).taskId().toString();
        this.answers.replacePendingApprovals(waitingTask, ImmutableList.of(ReviewFixApproval.pending(waitingTask, before.fullName(), 7, 3, "reviewer", "text", NOW)));

        ImmutableList.of(commented, talked, started, asked, answered, waiting).forEach(workspace -> workspaces.save(workspace.withMetadataSyncAt(Optional.of(NOW), NOW)));

        assertThat(comments.find(comment).orElseThrow().repo()).isEqualTo(now.fullName());
        assertThat(discussions.find(discussion).orElseThrow().comment().orElseThrow().repo()).isEqualTo(now.fullName());
        assertThat(issues.findByTaskId(issue.toString()).orElseThrow().source().repo()).isEqualTo(now.fullName());
        assertThat(settings.get(LINKS)).contains(links(asked.id(), now.fullName(), before.fullName()));
        assertThat(this.answers.listByTask(answers)).extracting(ReviewFixReply::repo).containsExactly(now.fullName());
        ReviewFixApproval decision = ReviewFixApproval.pending(waitingTask, now.fullName(), 7, 3, "reviewer", "text", NOW).decide(true, NOW);
        this.answers.saveApprovals(ImmutableList.of(decision));
        assertThat(this.answers.approvals(waitingTask)).containsExactly(decision);
    }

    @Test
    void whatWasSavedOfAPullRequestFindsItByTheNameOfThen()
    {
        Workspace workspace = direct("found", GITHUB_COM, 100, repo("owner/project"));
        save(workspace, "feature");
        long id = pullRequests.findIdByRepoAndNumber("owner/project", 7).orElseThrow();
        entities.createQuery("UPDATE PullRequestEntity e SET e.mergedAt = :at, e.additions = 473, e.deletions = 58 WHERE e.id = :id").setParameter("at", NOW).setParameter("id", id)
                .executeUpdate();

        workspaces.save(renamed(workspace, "new-owner/project", Optional.empty()));

        assertThat(pullRequests.findIdByRepoAndNumber("Owner/Project", 7)).contains(id);
        assertThat(pullRequests.findIdByRepoAndNumber("owner/project", 8)).isEmpty();
        assertThat(pullRequests.findMergedSizes(NOW)).extracting(PullRequestSize::repo, PullRequestSize::number, PullRequestSize::additions, PullRequestSize::deletions)
                .containsExactly(tuple("new-owner/project", 7, 473, 58), tuple("owner/project", 7, 473, 58));
        // Its number 7 is another one.
        repository(GITHUB_COM, 400, repo("owner/project"));
        assertThat(pullRequests.findIdByRepoAndNumber("owner/project", 7)).isEmpty();
    }

    @ParameterizedTest
    @CsvSource({"upstream/project, upstream/legacy", "contributor/renamed, contributor/project"})
    void aForkAndItsUpstreamStayApartWhenOneTakesTheOthersOldName(String fork, String upstream)
    {
        Workspace workspace = fork("adopted", 200, repo("contributor/project"), 300, repo("upstream/project"));
        Work work = save(workspace, "feature");

        workspaces.save(renamed(workspace, fork, Optional.of(upstream)));

        assertNames(work, fork, upstream);
    }

    @Test
    void workForAnotherRepositoryKeepsItsNameWhenAWorkspaceMovesToIt()
    {
        Workspace own = direct("moved", GITHUB_COM, 200, repo("contributor/project"));
        Work work = save(own, "feature");
        repository(GITHUB_COM, 300, repo("upstream/project"));

        // The host has a new name for the fork, which the workspace has not taken over yet.
        repository(GITHUB_COM, 200, repo("contributor/renamed"));
        Workspace moved = workspaces.save(watching(own, 300, repo("upstream/project")));
        assertNames(work, "contributor/project", "contributor/project");

        // Even when the fork is renamed later, its pull requests are not its upstream's, which have the same numbers.
        moved = workspaces.save(renamed(moved, "contributor/renamed", Optional.of("upstream/project")));
        assertNames(work, "contributor/renamed", "contributor/renamed");
        workspaces.save(renamed(moved, "contributor/renamed", Optional.of("new-upstream/project")));
        assertNames(work, "contributor/renamed", "contributor/renamed");
    }

    @Test
    void workForAnUpstreamKeepsItsNameWhenTheWorkspaceLeavesIt()
    {
        Workspace fork = fork("left", 200, repo("contributor/project"), 300, repo("upstream/project"));
        Work work = save(fork, "feature");

        Workspace own = workspaces.save(routed(fork, repo("contributor/project"), Optional.empty(), Optional.empty()));
        assertNames(work, "contributor/project", "upstream/project");

        // Another workspace can hear of the upstream's new name, and then nothing has the old one any more.
        repository(GITHUB_COM, 300, repo("new-upstream/project"));
        workspaces.save(own.withMetadataSyncAt(Optional.of(NOW), NOW));
        assertNames(work, "contributor/project", "upstream/project");
    }

    @Test
    void aNameThatAnotherRepositoryHasNowIsFollowedOnlyWhenTheWorkspaceLeavesIt()
    {
        Workspace followed = direct("followed", GITHUB_COM, 100, repo("owner/project"));
        Work followedWork = save(followed, "feature");
        Workspace unfollowed = direct("unfollowed", GITHUB_COM, 101, repo("owner/older"));
        Work unfollowedWork = save(unfollowed, repo("owner/taken"), repo("owner/taken"), "feature");
        repository(GITHUB_COM, 100, repo("owner/legacy"));
        repository(GITHUB_COM, 400, repo("owner/project"));
        repository(GITHUB_COM, 401, repo("owner/taken"));

        workspaces.save(renamed(followed, "owner/legacy", Optional.empty()));
        workspaces.save(unfollowed.withMetadataSyncAt(Optional.of(NOW), NOW));

        assertNames(followedWork, "owner/legacy", "owner/legacy");
        assertNames(unfollowedWork, "owner/taken", "owner/taken");
    }

    @Test
    void aLaterCiRepairKeepsTheBranchItHoldsByTheNewName()
    {
        Workspace workspace = direct("two-runs", GITHUB_COM, 100, repo("new-owner/project"));
        Work before = save(workspace, repo("owner/project"), repo("owner/project"), "feature");
        CiAutofixRun later = ciRun(workspace.id(), "later", repo("new-owner/project"), repo("new-owner/project"), "feature");
        ciRuns.insert(later);

        workspaces.save(workspace.withMetadataSyncAt(Optional.of(NOW), NOW));

        assertNames(before, "new-owner/project", "new-owner/project");
        assertThat(ciRuns.findByActiveBranch(workspace.id(), "new-owner/project", "feature")).map(CiAutofixRun::id).contains(later.id());
    }

    private void assertNames(Work work, String clone, String watched)
    {
        entities.flush();
        entities.clear();
        AgentTask task = tasks.require(work.task());
        assertThat(task.repository()).hasToString(clone);
        assertThat(task.taskWorktree().orElseThrow().physicalRepository()).hasToString(clone);
        assertThat(assignments.findByTaskId(work.task().toString()).orElseThrow().repo()).isEqualToIgnoringCase(watched);
        CiAutofixRun.Scope scope = ciRuns.find(work.ciRun()).orElseThrow().scope();
        assertThat(scope.pullRequest().repoFullName()).isEqualTo(watched);
        assertThat(scope.headRepository().fullName()).isEqualTo(clone);
        assertThat(scope.physicalRepository().fullName()).isEqualTo(clone);
        CherryPickExecution.Workspace cherryPick = cherryPicks.find(work.cherryPick()).orElseThrow().workspace();
        assertThat(cherryPick.repository().fullName()).isEqualTo(watched);
        assertThat(cherryPick.physicalRepository().fullName()).isEqualTo(clone);
        assertThat(cherryPick.sourceRepository()).map(RepoRef::fullName).contains(watched);
        assertThat(rebases.find(work.rebase()).orElseThrow().repository().fullName()).isEqualTo(clone);
        assertThat(reviews.findReview(work.review()).orElseThrow().repo()).isEqualToIgnoringCase(watched);
        assertThat(settings.get("workspace.contextBuild." + task.workspaceId().orElseThrow())).contains(contextBuild(repo(clone)));
        assertThat(comments.listByPullRequest(watched.toLowerCase(Locale.ROOT), 7)).filteredOn(comment -> comment.id().equals(work.comment()))
                .extracting(LocalReviewThread::repo).containsExactly(watched.toLowerCase(Locale.ROOT));
        assertThat(discussions.find(work.discussion()).orElseThrow().comment().orElseThrow().repo()).isEqualTo(watched);
        assertThat(shares.find(work.share()).orElseThrow().talk()).isEqualTo(talk(task.workspaceId().orElseThrow(), watched));
        assertThat(answers.listByTask(work.task().toString())).extracting(ReviewFixReply::repo).containsExactly(watched);
        assertThat(linked.list(work.task().toString())).extracting(TaskPullRequestLink::repo).containsExactly(watched.toLowerCase(Locale.ROOT));
        HostedIssueSource issue = issues.findByTaskId(work.task().toString()).orElseThrow().source();
        assertThat(issue.repo()).isEqualTo(watched.toLowerCase(Locale.ROOT));
        assertThat(issue.url()).endsWithIgnoringCase("/" + watched + "/issues/7");
        assertThat(settings.get(work.links())).contains(links(task.workspaceId().orElseThrow(), watched, work.savedAs()));
        assertThat(pullRequests.findByHostingRepository(work.repositoryId(), 7).orElseThrow().repo()).isEqualTo(watched);
        assertThat(openIssues.find(work.repositoryId(), 7).orElseThrow().htmlUrl()).endsWithIgnoringCase("/" + watched + "/issues/7");
    }

    private Work save(Workspace workspace, String branch)
    {
        return save(workspace, workspace.selectedRepository(), workspace.monitoredRepository(), branch);
    }

    /**
     * A task with its pull request and issue, a CI repair that holds the branch, a published cherry-pick, a rebase, a review, a context build, a private comment,
     * a talk about a reviewer's comment, an answer to it, another pull request linked by hand and work that another workspace asked for, saved under these names,
     * and the pull request and issue as a sync stored them.
     */
    private Work save(Workspace workspace, RepoRef clone, RepoRef watched, String branch)
    {
        TaskWorktree worktree = task(workspace, clone);
        TaskId taskId = worktree.taskId();
        assignments.insert(new PullRequestTask(taskId.toString(), workspace.id(), watched.fullName(), 7, "context"));
        CiAutofixRun ciRun = ciRun(workspace.id(), "ci", watched, clone, branch);
        ciRuns.insert(ciRun);
        CherryPickExecution cherryPick = cherryPicks.createOrGet(CherryPickExecution.create(CherryPickExecutionId.random(), workspace.id() + "-pick",
                new CherryPickExecution.Workspace(workspace.id(), watched, clone, "origin", "origin", "release", "target", "work", Path.of("/tmp/pick"), "codex",
                        Optional.of(watched), Optional.empty(), Optional.empty()),
                Optional.of(new CherryPickExecution.PullRequestDraft("Title", "Body")), new CherryPickExecution.Range(BASE, HEAD, BASE, Optional.empty()),
                ImmutableList.of(CherryPickItem.planned(1, HEAD, BASE, "Commit", Optional.empty(), CherryPickItem.Disposition.TO_CHERRY_PICK)), true, NOW));
        cherryPicks.save(cherryPick.withLifecycle(lifecycle -> lifecycle.inStage(Stage.PUBLISH), NOW).recordPush("origin", "work", BASE, NOW)
                .recordPullRequest(7, workspace.server().webBaseUrl() + "/" + watched.fullName() + "/pull/7", NOW));
        BranchRebase rebase = rebases.createOrGet(BranchRebase.create(BranchRebaseId.random(), workspace.id() + "-rebase", taskId.toString(), clone,
                worktree.canonicalWorktree(), "work", "main", HEAD, BASE, NOW));
        AgentReview review = reviews.insertReview(new AgentReview("review-" + taskId, workspace.id(), watched.fullName().toLowerCase(Locale.ROOT), OptionalInt.of(7),
                OptionalLong.empty(), "reviewer-" + taskId, Optional.empty(), AgentReview.State.OPEN, false, Optional.empty(), Optional.empty(), Optional.empty(), 0, NOW, NOW,
                Optional.empty(), Optional.empty()));
        settings.put("workspace.contextBuild." + workspace.id(), contextBuild(clone));
        String comment = comment(worktree, workspace.id(), watched);
        String discussion = discussion(worktree, watched);
        TalkShare share = shares.insertOrGet(new TalkShare("share-" + taskId, talk(workspace.id(), watched.fullName()), taskId.toString(), TalkAgent.REVIEWER,
                ImmutableList.of(new TalkExchange(QUESTION, ANSWER)), NOW));
        answers.insertIfAbsent(ReviewFixReply.requested(taskId.toString(), watched.fullName(), 7, 1, 2, "answers", NOW));
        linked.add(new TaskPullRequestLink(taskId.toString(), watched.fullName(), 8, NOW));
        issue(taskId, workspace, watched);
        settings.put(LINKS + workspace.id(), links(workspace.id(), watched.fullName(), watched.fullName()));
        HostingRepository repository = identities.findRepository(workspace.server(), Long.toString(workspace.monitoredRepositoryId())).orElseThrow();
        String url = workspace.server().webBaseUrl() + "/" + watched.fullName();
        listedPullRequests.savePage(identities.upsertAccount(repository.instanceId(), new RemoteHostingAccount("1", "author")).id(), repository.id(), "scope",
                ImmutableList.of(new FetchedPullRequest(7L, watched.fullName(), 7, "Title", "author", url + "/pull/7", NOW, NOW, PullRequest.Origin.AUTHORED, ImmutableList.of(),
                        ImmutableMap.of(), false, "open", null, null, ImmutableList.of(), null, null, branch)));
        openIssues.saveSyncPage(repository.id(), ImmutableList.of(new RepositoryIssue(workspace.monitoredRepositoryId(), 7, "Title", "Body", "author", "", url + "/issues/7",
                ImmutableList.of(), ImmutableList.of(), 0, NOW, NOW, Optional.empty())));
        return new Work(taskId, ciRun.id(), cherryPick.id(), rebase.id(), review.id(), comment, discussion, share.id(), LINKS + workspace.id(), watched.fullName(),
                repository.id());
    }

    private TaskWorktree task(Workspace workspace, RepoRef clone)
    {
        TaskId taskId = TaskId.random();
        TaskWorktree worktree = new TaskWorktree(taskId, workspace.id(), new RepositoryIdentity(clone.owner(), clone.repo()), Path.of("/tmp/worktrees/" + taskId),
                "shifting/task/" + taskId, HEAD);
        tasks.insert(created(taskId, true, "Older task", TitleSource.USER, AgentLaneId.CODEX_CLI, worktree, AgentTaskDefaults.forPermission(AgentPermissionPolicy.AUTO), NOW));
        return worktree;
    }

    private String comment(TaskWorktree task, String workspaceId, RepoRef watched)
    {
        return comments.insert(new LocalReviewThread("comment-" + task.taskId(), task.taskId().toString(), workspaceId, watched.fullName().toLowerCase(Locale.ROOT), 7, "File.java",
                "RIGHT", 1, 1, Optional.empty(), Optional.empty(), "code", false, 0, NOW, NOW, ImmutableList.of(), ImmutableMap.of(), Optional.empty(), false)).id();
    }

    private String discussion(TaskWorktree task, RepoRef watched)
    {
        ReviewCommentAnchor anchor = new ReviewCommentAnchor(watched.fullName(), 7, COMMENT, "{\"body\":\"Why?\"}");
        return discussions.insertOrGet(new TaskDiscussion("discussion-" + task.taskId(), task.taskId().toString(), anchor.anchor(), Optional.of(anchor), Optional.empty(), "codex",
                Optional.empty(), Optional.empty(), ImmutableList.of(QUESTION, ANSWER), false, NOW, NOW, 0, Optional.empty(), Optional.empty())).id();
    }

    private void issue(TaskId taskId, Workspace workspace, RepoRef watched)
    {
        issues.insertTask(new IssueTask(taskId.toString(), workspace.id(), new HostedIssueSource(workspace.issueHost(), workspace.monitoredRepositoryId(), watched.fullName(), 7,
                workspace.server().webBaseUrl() + "/" + watched.fullName() + "/issues/7", "Title", "Body", NOW), Optional.empty(), NOW));
    }

    private static String talk(String workspaceId, String watched)
    {
        return "comment:%s:%s#7:%s".formatted(workspaceId, watched.toLowerCase(Locale.ROOT), COMMENT);
    }

    /** What another workspace's tasks started here, and one that they started in a workspace whose repository has the same name on another server. */
    private static String links(String workspaceId, String watched, String elsewhere)
    {
        return "[" + link(workspaceId, watched) + "," + link("elsewhere-of-" + workspaceId, elsewhere) + "]";
    }

    private static String link(String workspaceId, String repository)
    {
        return "{\"sourceTaskId\":\"asks\",\"request\":{\"workspaceId\":\"%s\",\"question\":\"Which limit?\"},\"repository\":\"%s\",\"waits\":false}"
                .formatted(workspaceId, repository);
    }

    private static String contextBuild(RepoRef clone)
    {
        return "{\"sequence\":1,\"physicalRepository\":{\"owner\":\"%s\",\"name\":\"%s\"},\"branch\":\"work\"}".formatted(clone.owner(), clone.repo());
    }

    private static CiAutofixRun ciRun(String workspaceId, String key, RepoRef watched, RepoRef clone, String branch)
    {
        CiAutofixRun.Scope scope = new CiAutofixRun.Scope(PullRequestRef.of(watched.owner(), watched.repo(), 7), clone, workspaceId, clone, "author", branch, "main", "codex",
                Optional.empty());
        return CiAutofixRun.create(CiAutofixRunId.random(), workspaceId + "-" + key, scope, HEAD, HEAD, BASE, new CiAutofixRun.Authorization(NOW), NOW);
    }

    private Workspace direct(String id, HostingServer server, long repositoryId, RepoRef repository)
    {
        repository(server, repositoryId, repository);
        String url = server.webBaseUrl() + "/" + repository.fullName() + ".git";
        Workspace workspace = new Workspace(id, id, repositoryId, repository, Optional.empty(), Optional.empty(), repositoryId, repository, Workspace.Topology.DIRECT, "main",
                url, Optional.empty(), Optional.empty(), "/tmp/" + id, Optional.empty(), Optional.empty(), 0, NOW, NOW, server);
        entities.persist(WorkspaceEntity.fromDomain(workspace));
        return workspace;
    }

    private Workspace fork(String id, long repositoryId, RepoRef repository, long upstreamId, RepoRef upstream)
    {
        Workspace own = direct(id, GITHUB_COM, repositoryId, repository);
        repository(GITHUB_COM, upstreamId, upstream);
        return workspaces.save(watching(own, upstreamId, upstream));
    }

    private static Workspace watching(Workspace own, long upstreamId, RepoRef upstream)
    {
        return routed(own, own.selectedRepository(), Optional.of(upstreamId), Optional.of(upstream));
    }

    /** The workspace as a sync saves it: its host reads each repository by its id, and says what it is called now. */
    private Workspace renamed(Workspace workspace, String repository, Optional<String> upstream)
    {
        repository(workspace.server(), workspace.selectedRepositoryId(), repo(repository));
        upstream.ifPresent(name -> repository(workspace.server(), workspace.upstreamRepositoryId().orElseThrow(), repo(name)));
        return routed(workspace, repo(repository), workspace.upstreamRepositoryId(), upstream.map(TestSqliteRepositoryNames::repo));
    }

    private static Workspace routed(Workspace workspace, RepoRef repository, Optional<Long> upstreamId, Optional<RepoRef> upstream)
    {
        String host = workspace.server().webBaseUrl() + "/";
        return workspace.withRepositoryRouting(repository, upstreamId, upstream, upstreamId.orElse(workspace.selectedRepositoryId()), upstream.orElse(repository), "main",
                host + repository.fullName() + ".git", upstream.map(_ -> "main"), upstream.map(name -> host + name.fullName() + ".git"), NOW);
    }

    private void repository(HostingServer server, long remoteId, RepoRef repository)
    {
        HostingInstance instance = identities.upsertInstance(server);
        URI url = URI.create(server.webBaseUrl() + "/" + repository.fullName());
        identities.upsertRepository(instance.id(), new RemoteHostingRepository(Long.toString(remoteId), repository.fullName(), url, URI.create(url + ".git"), Optional.empty(),
                Optional.of("main"), RepositoryVisibility.PUBLIC));
    }

    private static RepoRef repo(String path)
    {
        int slash = path.lastIndexOf('/');
        return RepoRef.of(path.substring(0, slash), path.substring(slash + 1));
    }

    /**
     * {@code links} is the setting with the linked work of another workspace, {@code savedAs} the watched repository's name in all of this, and {@code repositoryId}
     * the id that its pull requests and issues are stored under.
     */
    private record Work(TaskId task, CiAutofixRunId ciRun, CherryPickExecutionId cherryPick, BranchRebaseId rebase, String review, String comment, String discussion,
            String share, String links, String savedAs, long repositoryId) {}
}
