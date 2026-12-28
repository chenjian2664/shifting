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

import com.google.common.collect.ImmutableList;
import io.github.shiftinglabs.shifting.agent.core.AgentConflictException;
import io.github.shiftinglabs.shifting.agent.core.AgentTask;
import io.github.shiftinglabs.shifting.agent.core.AgentTaskDefaults;
import io.github.shiftinglabs.shifting.agent.core.AgentTaskService;
import io.github.shiftinglabs.shifting.agent.core.AgentTurn;
import io.github.shiftinglabs.shifting.agent.core.AgentTurnService;
import io.github.shiftinglabs.shifting.agent.core.AgentTurnSettings;
import io.github.shiftinglabs.shifting.agent.core.AutomationLevel;
import io.github.shiftinglabs.shifting.agent.core.DevelopmentAutomation;
import io.github.shiftinglabs.shifting.agent.core.RepositoryIdentity;
import io.github.shiftinglabs.shifting.agent.core.StartAgentTurnCommand;
import io.github.shiftinglabs.shifting.agent.core.TaskId;
import io.github.shiftinglabs.shifting.agent.core.TaskWorktree;
import io.github.shiftinglabs.shifting.agent.core.TitleSource;
import io.github.shiftinglabs.shifting.agent.core.TurnId;
import io.github.shiftinglabs.shifting.agent.core.store.AgentApprovalStore;
import io.github.shiftinglabs.shifting.agent.core.store.AgentTaskStore;
import io.github.shiftinglabs.shifting.agent.core.store.AgentTurnStore;
import io.github.shiftinglabs.shifting.agent.spi.AgentLaneId;
import io.github.shiftinglabs.shifting.agent.spi.AgentPermissionPolicy;
import io.github.shiftinglabs.shifting.app.agent.InteractiveAgentTaskCreator;
import io.github.shiftinglabs.shifting.app.agent.PullRequestTaskService;
import io.github.shiftinglabs.shifting.app.backport.EarlyBackportService.Pick;
import io.github.shiftinglabs.shifting.app.backport.EarlyBackportService.Question;
import io.github.shiftinglabs.shifting.app.cherrypick.MergedPullRequestResolver;
import io.github.shiftinglabs.shifting.app.git.command.GitCommandRunner;
import io.github.shiftinglabs.shifting.app.service.credentials.CredentialService;
import io.github.shiftinglabs.shifting.app.service.hosting.HostingReadSession;
import io.github.shiftinglabs.shifting.app.service.settings.AgentModelSetting;
import io.github.shiftinglabs.shifting.app.service.settings.AgentModelType;
import io.github.shiftinglabs.shifting.app.service.settings.AppSettingsService;
import io.github.shiftinglabs.shifting.app.service.settings.ModelSettingsService;
import io.github.shiftinglabs.shifting.app.workspace.TaskPullRequestOwnership;
import io.github.shiftinglabs.shifting.app.workspace.WorkspaceHostingRead;
import io.github.shiftinglabs.shifting.app.workspace.WorkspaceHostingService;
import io.github.shiftinglabs.shifting.app.workspace.WorkspaceRelationships;
import io.github.shiftinglabs.shifting.app.workspace.WorkspaceRepositoryContext;
import io.github.shiftinglabs.shifting.app.workspace.WorkspaceRepositoryService;
import io.github.shiftinglabs.shifting.core.backport.BackportChain;
import io.github.shiftinglabs.shifting.core.backport.BackportChainStore;
import io.github.shiftinglabs.shifting.core.backport.EarlyBackport;
import io.github.shiftinglabs.shifting.core.backport.EarlyBackport.Ask;
import io.github.shiftinglabs.shifting.core.backport.EarlyBackport.Cause;
import io.github.shiftinglabs.shifting.core.backport.EarlyBackportStore;
import io.github.shiftinglabs.shifting.core.cherrypick.MergedPullRequestRange;
import io.github.shiftinglabs.shifting.core.domain.PullRequestIdentity;
import io.github.shiftinglabs.shifting.core.domain.PullRequestRef;
import io.github.shiftinglabs.shifting.core.domain.RepoRef;
import io.github.shiftinglabs.shifting.core.domain.Workspace;
import io.github.shiftinglabs.shifting.core.hosting.HostingAccess;
import io.github.shiftinglabs.shifting.core.hosting.HostingInstance;
import io.github.shiftinglabs.shifting.core.hosting.HostingRepository;
import io.github.shiftinglabs.shifting.core.hosting.HostingServer;
import io.github.shiftinglabs.shifting.core.hosting.PullRequestContentReader;
import io.github.shiftinglabs.shifting.core.hosting.PullRequestWriter;
import io.github.shiftinglabs.shifting.core.store.PullRequestStore;
import io.github.shiftinglabs.shifting.core.store.WorkspaceStore;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.mockito.MockMakers;

import java.io.IOException;
import java.net.URI;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.OptionalLong;
import java.util.concurrent.ConcurrentHashMap;

import static io.github.shiftinglabs.shifting.agent.core.AgentTaskFixtures.created;
import static io.github.shiftinglabs.shifting.app.service.hosting.HostingIntegrationFixtures.integrations;
import static io.github.shiftinglabs.shifting.app.service.hosting.HostingIntegrationFixtures.pullRequests;
import static io.github.shiftinglabs.shifting.core.hosting.HostingProvider.GITHUB;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.RETURNS_DEEP_STUBS;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.reset;
import static org.mockito.Mockito.when;
import static org.mockito.Mockito.withSettings;

class TestEarlyBackportService
{
    private static final Instant NOW = Instant.parse("2026-10-01T10:00:00Z");
    /** What only the fork has. None of it may ever stand in anything the pull request's side gets. */
    private static final List<String> PLANTED = ImmutableList.of("Zanzibar", "TenantManifestReader", "ledger-cloud", "test/fork", "BillingLedger");
    private static final RepoRef PUBLIC = RepoRef.of("test", "project");
    private static final RepoRef FORK = RepoRef.of("test", "fork");

    @TempDir
    private Path folder;
    private final GitCommandRunner git = new GitCommandRunner();
    private final EarlyBackportStore store = mock(EarlyBackportStore.class);
    private final BackportChainStore chains = mock(BackportChainStore.class);
    private final Map<String, EarlyBackport> saved = new ConcurrentHashMap<>();
    private final MergedPullRequestResolver landed = mock(MergedPullRequestResolver.class);
    private final WorkspaceStore workspaces = mock(WorkspaceStore.class);
    private final WorkspaceRelationships relationships = mock(WorkspaceRelationships.class);
    private final WorkspaceRepositoryService repositories = mock(WorkspaceRepositoryService.class);
    private final WorkspaceHostingService hosting = mock(WorkspaceHostingService.class);
    private final PullRequestContentReader contents = mock(PullRequestContentReader.class);
    private final PullRequestStore pullRequests = mock(PullRequestStore.class);
    private final TaskPullRequestOwnership ownership = mock(TaskPullRequestOwnership.class);
    private final PullRequestTaskService pullRequestTasks = mock(PullRequestTaskService.class);
    private final InteractiveAgentTaskCreator creator = mock(InteractiveAgentTaskCreator.class, withSettings().mockMaker(MockMakers.INLINE));
    private final AgentTaskStore tasks = mock(AgentTaskStore.class);
    private final AgentTurnStore turns = mock(AgentTurnStore.class);
    private final AgentTaskService taskService = mock(AgentTaskService.class);
    private final AgentTurnService turnService = mock(AgentTurnService.class);
    private final ModelSettingsService models = mock(ModelSettingsService.class);
    private final AppSettingsService settings = mock(AppSettingsService.class);
    private final Clock clock = mock(Clock.class);
    private final List<StartAgentTurnCommand> sent = new ArrayList<>();
    private AgentTask development;
    private Path upstream;
    private Path fork;
    private PullRequestIdentity.State state = PullRequestIdentity.State.OPEN;
    private String author = "test";
    private EarlyBackportService service;

    @BeforeEach
    void setUp()
            throws IOException
    {
        upstream = Files.createDirectory(folder.resolve("upstream"));
        git(upstream, "init", "--quiet", "--initial-branch=main");
        commit(upstream, "ManifestReader.java", "class ManifestReader { ManifestReader(Path path) {} List<String> entries() {} }", "Read manifests");
        fork = folder.resolve("fork");
        git(folder, "clone", "--quiet", upstream.toString(), fork.toString());
        commit(fork, "TenantManifestReader.java", "class TenantManifestReader { ManifestReader reader; /* Zanzibar, ledger-cloud */ BillingLedger ledger; }", "Bill tenants");
        git(fork, "push", "--quiet", fork.toString(), "HEAD:refs/remotes/origin/main");
        change("class ManifestReader { ManifestReader(Path path, Cache cache) {} List<String> entries() {} }", "Pass the cache");

        when(clock.instant()).thenReturn(NOW);
        when(store.find(anyString())).thenAnswer(call -> Optional.ofNullable(saved.get(call.<String>getArgument(0))));
        when(store.list()).thenAnswer(_ -> ImmutableList.copyOf(saved.values()));
        when(store.createOrGet(any())).thenAnswer(call -> saved.computeIfAbsent(call.<EarlyBackport>getArgument(0).id(), _ -> call.getArgument(0)));
        when(store.save(any())).thenAnswer(call -> saved.compute(call.<EarlyBackport>getArgument(0).id(), (_, old) -> {
            assertThat(call.<EarlyBackport>getArgument(0).version()).isEqualTo(old.version());
            return call.<EarlyBackport>getArgument(0).withVersion(old.version() + 1);
        }));
        when(workspaces.findById("public")).thenReturn(Optional.of(workspace("public", PUBLIC, upstream)));
        when(workspaces.findById("fork")).thenReturn(Optional.of(workspace("fork", FORK, fork)));
        when(relationships.related("public")).thenReturn(ImmutableList.of(new WorkspaceRelationships.Related("fork", WorkspaceRelationships.Position.DOWNSTREAM, "")));
        WorkspaceRepositoryContext context = new WorkspaceRepositoryContext("fork", fork, 2, FORK, OptionalLong.empty(), FORK, "origin", "origin", "main", ImmutableList.of());
        when(repositories.requireReadyRepository("fork")).thenReturn(context);
        when(repositories.requireLocalRepository("fork")).thenReturn(context);
        HostingInstance instance = new HostingInstance(1, GITHUB, URI.create("https://github.com"), URI.create("https://api.github.com"));
        when(hosting.captureRead("public")).thenReturn(new WorkspaceHostingRead(new HostingReadSession(1, "source", new HostingAccess(instance, "token")),
                new HostingRepository(1, 1, "1", "test/project", URI.create("https://github.com/test/project"), URI.create("https://github.com/test/project.git"), Optional.empty(),
                        Optional.of("main")), "test"));
        when(hosting.viewerLogin("public")).thenReturn(Optional.of("test"));
        when(contents.headRef(7)).thenReturn("refs/pull/7/head");
        when(contents.identity(any(), anyInt())).thenAnswer(_ -> new PullRequestIdentity(PullRequestRef.of("test", "project", 7), "https://github.com/test/project/pull/7", PUBLIC,
                "cache", head(), PUBLIC, "main", git(upstream, "rev-parse", "main"), state, false, author));
        when(models.agentModel(eq(AgentModelType.DEVELOPMENT), any())).thenReturn(new AgentModelSetting(AgentModelType.DEVELOPMENT, true, "codex", "Codex", "model", "Model",
                Optional.of("high")));
        when(settings.developmentAutomation()).thenReturn(DevelopmentAutomation.LOCAL_ONLY);
        development = task(TaskId.random());
        when(pullRequestTasks.find("public", "test/project", 7)).thenReturn(Optional.of(development));
        when(pullRequestTasks.assign("public", "test/project", 7)).thenReturn(development);
        when(creator.createRelated(any(), any(), any(), any(), any(), any(), any())).thenAnswer(call -> {
            // The wall is up before the fork's task hears its first word.
            assertThat(saved.values()).anySatisfy(each -> assertThat(each.targetTaskId()).isEqualTo(call.getArgument(0).toString()));
            return task(call.getArgument(0));
        });
        when(taskService.get(any())).thenAnswer(call -> tasks.find(call.<TaskId>getArgument(0)).orElseThrow());
        when(turnService.start(any())).thenAnswer(call -> {
            sent.add(call.getArgument(0));
            return null;
        });
        service = new EarlyBackportService(store, chains, new EarlyCommits(git, mock(CredentialService.class)), landed, workspaces, relationships, repositories, hosting,
                integrations(pullRequests(GITHUB, contents, mock(PullRequestWriter.class))), pullRequests, ownership, pullRequestTasks, creator, tasks, turns,
                mock(AgentApprovalStore.class), taskService, turnService, models, settings, clock);
    }

    @Test
    void anOpenPullRequestIsCopiedAtOnceWithItsOwnCommits()
    {
        EarlyBackportService.View view = service.start("public", 7, "fork");

        assertThat(sent).singleElement().satisfies(first -> {
            assertThat(first.taskId().toString()).isEqualTo(view.targetTaskId());
            assertThat(first.message().text()).contains("git cherry-pick -x", "- " + head(), "`test/project#7`", EarlyBackportTools.CHECK_TOOL_NAME).doesNotContain("https://");
            // The draft that Start promised opens, also where the user's own tasks only commit.
            assertThat(first.developmentAutomation()).hasValueSatisfying(automation -> {
                assertThat(automation.level()).isEqualTo(AutomationLevel.DRAFT_PR);
                assertThat(automation.autoCommit()).isTrue();
            });
        });
        assertThat(backport().holdsDraft()).isTrue();
        assertThat(backport().sourceTaskId()).contains(development.id().toString());
        // The commits are in the fork's clone, so its task needs no way to the other repository.
        assertThat(git(fork, "cat-file", "-t", head())).isEqualTo("commit");
        assertThat(service.start("public", 7, "fork").targetTaskId()).isEqualTo(view.targetTaskId());
        assertThat(sent).hasSize(1);
    }

    @Test
    void nothingOfTheForkEverReachesThePullRequestsSide()
    {
        String id = service.start("public", 7, "fork").id();
        reports(cause("ManifestReader(Path)", Ask.KEEP_BESIDE));
        sent.clear();

        // The pull request's own page counts and tells nothing.
        assertThat(service.list("public", 7)).singleElement().satisfies(view -> {
            assertThat(view.open()).isEqualTo(1);
            assertThat(view.check()).isEmpty();
            assertThat(view.asked()).isEmpty();
        });

        service.ask("fork", id, new Question(head(), ImmutableList.of(new Pick("c1", Ask.KEEP_BESIDE)), Optional.of("Existing readers with only a path still compile then.")));
        assertThat(sent).singleElement().satisfies(message -> {
            assertThat(message.taskId()).isEqualTo(development.id());
            assertThat(message.message().text()).isEqualTo("""
                    Please change this in the pull request:
                    - Keep the old ManifestReader(Path) beside the new one
                    - Existing readers with only a path still compile then.""");
            assertThat(PLANTED).noneMatch(name -> message.toString().toLowerCase(Locale.ROOT).contains(name.toLowerCase(Locale.ROOT)));
        });

        for (String name : PLANTED) {
            for (String words : new String[] {"Keep it for " + name, name + " needs it", "keep it, " + name.toLowerCase(Locale.ROOT) + " calls it"}) {
                assertThatThrownBy(() -> service.ask("fork", id, new Question(head(), ImmutableList.of(), Optional.of(words))))
                        .as(words).isInstanceOf(IllegalArgumentException.class);
            }
            assertThatThrownBy(() -> reports(cause(name, Ask.KEEP_BESIDE))).as(name).isInstanceOf(IllegalArgumentException.class);
        }
        assertThat(sent).hasSize(1);
    }

    @Test
    void aBackportThatWaitsForTheMergeThereIsNotJoinedByAnother()
    {
        BackportChain chain = mock(BackportChain.class, withSettings().mockMaker(MockMakers.INLINE).defaultAnswer(RETURNS_DEEP_STUBS));
        when(chain.state()).thenReturn(BackportChain.State.ACTIVE);
        when(chain.source().workspaceId()).thenReturn("public");
        when(chain.sourcePullRequest()).thenReturn(Optional.of(PullRequestRef.of("test", "project", 7)));
        BackportChain.Hop hop = mock(BackportChain.Hop.class, withSettings().mockMaker(MockMakers.INLINE).defaultAnswer(RETURNS_DEEP_STUBS));
        when(hop.route().workspaceId()).thenReturn("fork");
        when(chain.hops()).thenReturn(ImmutableList.of(hop));
        when(chains.list()).thenReturn(ImmutableList.of(chain));
        assertThatThrownBy(() -> service.start("public", 7, "fork")).hasMessageContaining("waits for the merge already");
        assertThat(sent).isEmpty();

        when(chain.state()).thenReturn(BackportChain.State.STOPPED);
        assertThat(service.start("public", 7, "fork").source()).isTrue();
    }

    @Test
    void whoAsksForNothingHasDecidedToo()
    {
        String id = service.start("public", 7, "fork").id();
        reports(cause("ManifestReader(Path)", Ask.KEEP_BESIDE));
        sent.clear();
        EarlyBackportService.View view = service.ask("fork", id, new Question(head(), ImmutableList.of(), Optional.empty()));
        assertThat(view.open()).isZero();
        assertThat(view.waitsForAnswer()).isFalse();
        assertThat(sent).isEmpty();
    }

    @Test
    void aListThatIsOutOfDateAsksNothing()
    {
        String id = service.start("public", 7, "fork").id();
        reports(cause("ManifestReader(Path)", Ask.KEEP_BESIDE));
        sent.clear();
        assertThatThrownBy(() -> service.ask("fork", id, new Question("a".repeat(40), ImmutableList.of(new Pick("c1", Ask.KEEP_BESIDE)), Optional.empty())))
                .hasMessageContaining("has moved");
        assertThatThrownBy(() -> service.ask("public", id, new Question(head(), ImmutableList.of(new Pick("c1", Ask.KEEP_BESIDE)), Optional.empty())))
                .hasMessageContaining("Ask from the pull request in the fork");
        assertThat(sent).isEmpty();
    }

    @Test
    void theCopyFollowsThePullRequestUntilItLanded()
            throws IOException
    {
        String id = service.start("public", 7, "fork").id();
        reports(cause("ManifestReader(Path)", Ask.KEEP_BESIDE));
        service.ask("fork", id, new Question(head(), ImmutableList.of(new Pick("c1", Ask.KEEP_BESIDE)), Optional.empty()));
        assertThat(service.list("public", 7)).singleElement().satisfies(view -> assertThat(view.waitsForAnswer()).isTrue());
        sent.clear();
        service.advance(id);
        assertThat(sent).isEmpty();

        change("class ManifestReader { ManifestReader(Path path) {} ManifestReader(Path path, Cache cache) {} List<String> entries() {} }", "Keep the old constructor");
        when(clock.instant()).thenReturn(NOW.plus(Duration.ofMinutes(11)));
        service.advance(id);
        assertThat(sent).singleElement().satisfies(again -> assertThat(again.message().text())
                .contains("has other commits now", head(), "- Keep the old ManifestReader(Path) beside the new one"));
        assertThat(service.list("public", 7)).singleElement().satisfies(view -> {
            assertThat(view.waitsForAnswer()).isFalse();
            assertThat(view.open()).isZero();
        });

        sent.clear();
        state = PullRequestIdentity.State.MERGED;
        when(landed.resolve(any(), any(), any())).thenReturn(new MergedPullRequestRange(PullRequestRef.of("test", "project", 7), 1, "main", NOW, head(), ImmutableList.of(head()),
                git(upstream, "rev-parse", "main"), ImmutableList.of(head())));
        when(clock.instant()).thenReturn(NOW.plus(Duration.ofMinutes(22)));
        service.advance(id);
        assertThat(sent).singleElement().satisfies(last -> assertThat(last.message().text()).contains("merged. What landed"));
        assertThat(backport().merged()).isTrue();
        assertThat(backport().holdsDraft()).isFalse();
        service.advance(id);
        assertThat(sent).hasSize(1);
    }

    @Test
    void aTaskThatIsBusyHearsOfNewCommitsTheNextTime()
            throws IOException
    {
        String id = service.start("public", 7, "fork").id();
        String before = backport().copiedHead();
        change("class ManifestReader { ManifestReader(Path path, Cache cache) {} }", "Drop the entries");
        when(turnService.start(any())).thenThrow(new AgentConflictException("The checkout is in use"));
        service.advance(id);
        assertThat(backport().copiedHead()).isEqualTo(before);
        assertThat(backport().reason()).isEmpty();

        reset(turnService);
        when(clock.instant()).thenReturn(NOW.plus(Duration.ofMinutes(11)));
        service.advance(id);
        assertThat(backport().copiedHead()).isEqualTo(head());
    }

    @Test
    void newCommitsBySomebodyElseWaitForTheMerge()
            throws IOException
    {
        author = "somebody";
        String id = service.start("public", 7, "fork").id();
        String before = backport().copiedHead();
        sent.clear();
        change("class ManifestReader { ManifestReader(Path path, Cache cache) {} }", "Drop the entries");
        service.advance(id);
        assertThat(sent).isEmpty();
        assertThat(backport().copiedHead()).isEqualTo(before);
        assertThat(backport().reason()).contains("New commits by somebody else wait for the merge");

        state = PullRequestIdentity.State.MERGED;
        when(landed.resolve(any(), any(), any())).thenReturn(new MergedPullRequestRange(PullRequestRef.of("test", "project", 7), 1, "main", NOW, head(), ImmutableList.of(head()),
                git(upstream, "rev-parse", "main"), ImmutableList.of(head())));
        when(clock.instant()).thenReturn(NOW.plus(Duration.ofMinutes(11)));
        service.advance(id);
        assertThat(sent).hasSize(1);
        assertThat(backport().merged()).isTrue();
        assertThat(backport().reason()).isEmpty();
    }

    @Test
    void aCopyThatIsStartedAgainLeavesTheFirstOneHeld()
    {
        EarlyBackportService.View first = service.start("public", 7, "fork");
        assertThat(service.start("public", 7, "fork").id()).isEqualTo(first.id());
        service.stop("public", first.id());
        EarlyBackportService.View second = service.start("public", 7, "fork");
        assertThat(second.targetTaskId()).isNotEqualTo(first.targetTaskId());
        assertThat(saved.values()).hasSize(2).allSatisfy(each -> assertThat(each.holdsDraft()).isTrue());
        assertThat(saved.get(first.id()).state()).isEqualTo(EarlyBackport.State.STOPPED);
    }

    @Test
    void aPullRequestThatClosesEndsItsCopy()
    {
        String id = service.start("public", 7, "fork").id();
        state = PullRequestIdentity.State.CLOSED;
        service.advance(id);
        assertThat(backport().state()).isEqualTo(EarlyBackport.State.STOPPED);
        assertThat(backport().reason()).contains("test/project#7 was closed without a merge");
        assertThat(sent).hasSize(1);
    }

    private void reports(Cause cause)
    {
        TaskId target = TaskId.valueOf(backport().targetTaskId());
        AgentTurn turn = AgentTurn.accepted(TurnId.random(), target, "copy", new AgentTurnSettings(Optional.empty(), Optional.empty(), AgentPermissionPolicy.AUTO,
                Duration.ofMinutes(5), ImmutableList.of(), Optional.empty(), Optional.empty()), NOW);
        when(turns.findActive(target)).thenReturn(Optional.of(turn));
        try {
            service.report(target.toString(), turn.id(), EarlyBackportService.numbered(ImmutableList.of(cause)), 2);
        }
        finally {
            when(turns.findActive(target)).thenReturn(Optional.empty());
        }
    }

    private static Cause cause(String name, Ask ask)
    {
        return new Cause("c", name, "Removed; TenantManifestReader calls it", ImmutableList.of("TenantManifestReader.java", "BillingLedger.java"), ask);
    }

    private EarlyBackport backport()
    {
        return saved.values().iterator().next();
    }

    private AgentTask task(TaskId id)
    {
        AgentTask task = created(id, true, "Cache manifests", TitleSource.USER, AgentLaneId.CODEX_CLI,
                new TaskWorktree(id, "fork", new RepositoryIdentity("test", "fork"), Path.of("/tmp", id.toString()), "shifting/task/" + id, "a".repeat(40)),
                new AgentTaskDefaults(Optional.empty(), Optional.empty(), AgentPermissionPolicy.AUTO), NOW);
        when(tasks.find(id)).thenReturn(Optional.of(task));
        return task;
    }

    private static Workspace workspace(String id, RepoRef repository, Path origin)
    {
        return new Workspace(id, id, 1, repository, Optional.empty(), Optional.empty(), 1, repository, Workspace.Topology.DIRECT, "main", origin.toString(), Optional.empty(),
                Optional.empty(), "/managed/" + id, Optional.of(NOW), Optional.empty(), 0, NOW, NOW, HostingServer.GITHUB_COM);
    }

    private void change(String text, String subject)
            throws IOException
    {
        git(upstream, "checkout", "--quiet", "-B", "cache", "main");
        commit(upstream, "ManifestReader.java", text, subject);
        git(upstream, "update-ref", "refs/pull/7/head", "HEAD");
        git(upstream, "checkout", "--quiet", "main");
    }

    private String head()
    {
        return git(upstream, "rev-parse", "refs/pull/7/head");
    }

    private void commit(Path repository, String file, String text, String subject)
            throws IOException
    {
        Files.writeString(repository.resolve(file), text + "\n");
        git(repository, "add", file);
        git(repository, "-c", "user.name=Test", "-c", "user.email=test@demo.example", "commit", "--quiet", "-m", subject);
    }

    private String git(Path repository, String... arguments)
    {
        GitCommandRunner.Result result = git.run(repository, arguments);
        assertThat(result.successful()).as(result.output()).isTrue();
        return result.output().strip();
    }
}
