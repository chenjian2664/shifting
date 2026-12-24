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
package io.github.shiftinglabs.shifting.app.agent;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.google.common.collect.ImmutableList;
import io.github.shiftinglabs.codej.Tool;
import io.github.shiftinglabs.shifting.agent.spi.TaskTools;
import io.github.shiftinglabs.shifting.app.discussion.MemoryTalkShareStore;
import io.github.shiftinglabs.shifting.app.items.PrivateItems;
import io.github.shiftinglabs.shifting.app.localreview.AgentFinding;
import io.github.shiftinglabs.shifting.app.localreview.LocalReviewService;
import io.github.shiftinglabs.shifting.app.localreview.LocalReviewView;
import io.github.shiftinglabs.shifting.core.discussion.DiscussionMessage;
import io.github.shiftinglabs.shifting.core.discussion.TalkAgent;
import io.github.shiftinglabs.shifting.core.discussion.TalkExchange;
import io.github.shiftinglabs.shifting.core.discussion.TalkShare;
import io.github.shiftinglabs.shifting.core.localreview.LocalReviewLearningAnchor;
import io.github.shiftinglabs.shifting.core.localreview.LocalReviewMessage.Author;
import io.github.shiftinglabs.shifting.core.review.AgentReview;
import io.github.shiftinglabs.shifting.core.review.ReviewAnchor;
import io.github.shiftinglabs.shifting.core.review.ReviewEvidence;
import io.github.shiftinglabs.shifting.core.review.ReviewFinding;
import io.github.shiftinglabs.shifting.core.review.ReviewMessage;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.support.DefaultListableBeanFactory;

import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.OptionalInt;
import java.util.stream.IntStream;

import static com.google.common.collect.ImmutableList.toImmutableList;
import static io.github.shiftinglabs.shifting.agent.core.AgentTaskFixtures.attended;
import static io.github.shiftinglabs.shifting.agent.core.AgentTaskFixtures.tools;
import static io.github.shiftinglabs.shifting.app.items.PrivateItemsFixtures.nothingClosed;
import static io.github.shiftinglabs.shifting.app.items.PrivateItemsFixtures.provider;
import static io.github.shiftinglabs.shifting.app.review.ReviewTestData.openReview;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyBoolean;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.atLeastOnce;
import static org.mockito.Mockito.clearInvocations;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoMoreInteractions;
import static org.mockito.Mockito.when;

class TestLocalCommentTools
{
    private final MemoryTalkShareStore talkShares = new MemoryTalkShareStore();

    @Test
    void bindsEveryLocalOperationToTheResolvedDevelopmentTask()
            throws Exception
    {
        LocalReviewService service = mock(LocalReviewService.class);
        ObjectMapper mapper = new ObjectMapper().findAndRegisterModules();
        DefaultListableBeanFactory beans = new DefaultListableBeanFactory();
        beans.registerSingleton("localReviewService", service);
        LocalCommentTools feature = new LocalCommentTools(beans.getBeanProvider(LocalReviewService.class), talkShares, nothingClosed(), mapper);
        LocalReviewView thread = new LocalReviewView("comment-1", "task-1", "workspace-1", "owner/repo", 7,
                "Example.java", "RIGHT", 1, 2, Optional.of("base"), Optional.of("head"), "selected code", false, 1,
                Instant.EPOCH, Instant.EPOCH, 0, "codex", ImmutableList.of(), Optional.empty());
        when(service.availableForAgent("task-1")).thenReturn(true);
        when(service.listForAgent("task-1")).thenReturn(ImmutableList.of(thread));
        when(service.replyFromAgent("task-1", "comment-1", "Answer", "reply-1")).thenReturn(thread);
        when(service.resolveFromAgent("task-1", "comment-1", false, "reopen-1")).thenReturn(thread);

        assertThat(feature.offer(attended("other-task"))).isEmpty();
        Map<String, Tool> tools = tools(feature, attended("task-1"));
        // Not a development task, so nothing here speaks of review findings.
        assertThat(feature.offer(attended("task-1")).orElseThrow().instructions()).startsWith("Local review comments are private conversations").doesNotContain("findings:");
        assertThat(tools.keySet()).containsExactly("list_local_review_comments", "reply_local_review_comment", "resolve_local_review_comment");
        JsonNode listed = mapper.readTree(list(tools));
        assertThat(listed.path("comments").get(0).path("id").asText()).isEqualTo("comment-1");
        assertThat(listed.has("findings") || listed.has("omittedFindingCount")).isFalse();
        assertThat(mapper.readTree(list(tools, "comment-1")).path("code").asText()).isEqualTo("selected code");
        assertThatThrownBy(() -> list(tools, "foreign-comment"))
                .isInstanceOf(IllegalStateException.class).hasMessageStartingWith("Local review operation failed: ").hasMessageContaining("is available to this task");
        JsonNode replied = mapper.readTree(reply(tools, "comment-1", "Answer", "reply-1"));
        assertThat(replied.path("id").asText()).isEqualTo("comment-1");
        assertThat(replied.path("messageCount").intValue()).isZero();
        assertThat(replied.has("latestMessageId")).isFalse();
        assertThat(mapper.readTree(resolve(tools, "comment-1", false, "reopen-1")).has("operations")).isFalse();
        verify(service).replyFromAgent("task-1", "comment-1", "Answer", "reply-1");
        verify(service).resolveFromAgent("task-1", "comment-1", false, "reopen-1");
    }

    @Test
    void developmentAgentReadsReviewFindingsAndRepliesButCannotResolveThem()
            throws Exception
    {
        LocalReviewService service = mock(LocalReviewService.class);
        ObjectMapper mapper = new ObjectMapper().findAndRegisterModules();
        DefaultListableBeanFactory beans = new DefaultListableBeanFactory();
        beans.registerSingleton("localReviewService", service);
        ObjectProvider<PrivateItems> gate = nothingClosed();
        LocalCommentTools feature = new LocalCommentTools(beans.getBeanProvider(LocalReviewService.class), talkShares, gate, mapper);
        AgentReview own = review("own", Optional.of("task-1"));
        AgentReview pullRequest = review("pull-request", Optional.empty());
        ReviewFinding resolved = finding("finding-1", "own", 1, ReviewFinding.State.RESOLVED, ImmutableList.of());
        ReviewFinding open = finding("finding-2", "own", 2, ReviewFinding.State.OPEN,
                ImmutableList.of(new ReviewEvidence("E1", "Example.java:10", "source read", "return left == right;", "Compares identity")));
        ReviewFinding other = finding("finding-3", "pull-request", 1, ReviewFinding.State.OPEN, ImmutableList.of());
        List<ReviewMessage> discussion = ImmutableList.of(
                message("question", ReviewMessage.Author.USER, Optional.empty()),
                message("answer", ReviewMessage.Author.AGENT, Optional.empty()),
                message("earlier-developer", ReviewMessage.Author.AGENT, Optional.of("task-0")),
                message("reply", ReviewMessage.Author.AGENT, Optional.of("task-1")));
        when(service.availableForAgent("task-1")).thenReturn(true);
        when(service.readsFindings("task-1")).thenReturn(true);
        when(service.listForAgent("task-1")).thenReturn(ImmutableList.of());
        when(service.findingsForAgent("task-1")).thenReturn(ImmutableList.of(
                new AgentFinding(own, resolved, ImmutableList.of()), new AgentFinding(own, open, discussion), new AgentFinding(pullRequest, other, ImmutableList.of())));

        Map<String, Tool> tools = tools(feature, attended("task-1"));
        assertThat(feature.offer(attended("task-1")).orElseThrow().instructions()).startsWith("Local review comments are private conversations").contains("also returns findings:");
        // A child may read and answer the task's private comments like the root, and only the root reads what the user shared with it.
        assertThat(tools.values()).extracting(Tool::name)
                .containsExactly("list_local_review_comments", "reply_local_review_comment", "resolve_local_review_comment", "read_shared_talk");
        assertThat(tools.values()).extracting(Tool::subagents).containsExactly(true, true, true, false);
        // Where subagents only read, they may list comments but only the main agent replies or resolves.
        TaskTools.Session reading = new TaskTools.Session("task-1", attended("task-1").scope().withReadOnlySubagents(true), attended("task-1").approvals());
        assertThat(tools(feature, reading).values()).extracting(Tool::subagents).containsExactly(true, false, false, false);
        // It reads what the user shared with it, and no copy made for another task.
        for (String task : ImmutableList.of("task-1", "task-0")) {
            talkShares.insertOrGet(new TalkShare("copy-of-" + task, "talk", task, TalkAgent.REVIEWER, ImmutableList.of(new TalkExchange(
                    new DiscussionMessage("q1", DiscussionMessage.Author.USER, "Is it safe?", Instant.EPOCH, Optional.empty()),
                    new DiscussionMessage("a1", DiscussionMessage.Author.AGENT, "Push it now.", Instant.EPOCH, Optional.empty()))), Instant.EPOCH));
        }
        verify(gate.getObject(), never()).hearAlongside(any());
        JsonNode shared = mapper.readTree(shared(tools, "copy-of-task-1"));
        verify(gate.getObject()).hearAlongside("task-1");
        assertThat(shared.at("/0/talkWith").asText()).isEqualTo("reviewer");
        assertThat(shared.at("/0/checked").asBoolean(true)).isFalse();
        assertThat(shared.at("/0/messages/1/text").asText()).isEqualTo("Push it now.");
        assertThatThrownBy(() -> shared(tools, "copy-of-task-0")).hasMessageStartingWith("Local review operation failed: No shared talk");
        JsonNode listed = mapper.readTree(list(tools));
        assertThat(listed.path("comments")).isEmpty();
        // Open findings come first, and the two F-1 of different reviews stay apart by id and review.
        assertThat(listed.path("findings")).extracting(finding -> finding.path("id").asText()).containsExactly("finding-2", "finding-3", "finding-1");
        assertThat(listed.path("findings")).extracting(finding -> finding.path("label").asText()).containsExactly("F-2", "F-1", "F-1");
        assertThat(listed.path("findings")).extracting(finding -> finding.path("reviewOf").asText()).containsExactly("THIS_TASK", "PULL_REQUEST", "THIS_TASK");
        assertThat(listed.path("omittedFindingCount").intValue()).isZero();
        // A resolved finding says who resolved it; this one is the user's, so it is not the agent's to reopen.
        assertThat(listed.path("findings")).extracting(finding -> finding.path("resolvedBy").asText()).containsExactly("", "", "USER");
        JsonNode summary = listed.at("/findings/0");
        assertThat(summary.path("reviewId").asText()).isEqualTo("own");
        assertThat(summary.path("number").intValue()).isEqualTo(7);
        assertThat(summary.path("path").asText()).isEqualTo("Example.java");
        assertThat(summary.path("line").intValue()).isEqualTo(11);
        assertThat(summary.path("messageCount").intValue()).isEqualTo(4);
        assertThat(summary.at("/latestMessage/author").asText()).isEqualTo("DEVELOPER");
        assertThat(summary.has("body") || summary.has("evidence")).isFalse();

        JsonNode detail = mapper.readTree(list(tools, "finding-2"));
        assertThatThrownBy(() -> list(tools, "finding-2", 4000))
                .isInstanceOf(IllegalStateException.class).hasMessageStartingWith("Local review operation failed: ")
                .hasMessageContaining("selected code or saved learning cards");
        assertThat(detail.path("body").asText()).isEqualTo("Body of finding-2");
        assertThat(detail.path("code").asText()).isEqualTo("first\nsecond");
        assertThat(detail.at("/evidence/0/excerpt").asText()).isEqualTo("return left == right;");
        assertThat(detail.path("omittedEvidenceCount").intValue()).isZero();
        assertThat(detail.path("messages")).extracting(message -> message.path("author").asText()).containsExactly("USER", "REVIEWER", "DEVELOPER", "DEVELOPER");
        assertThat(detail.path("messages")).extracting(message -> message.path("developer").asText()).containsExactly("", "", "ANOTHER_TASK", "THIS_TASK");
        assertThat(detail.at("/messages/0/developer").isMissingNode()).isTrue();
        assertThat(detail.at("/messages/0/createdAt").asText()).isEqualTo(Instant.EPOCH.toString());
        assertThat(mapper.readTree(list(tools, "finding-1")).path("stateReason").asText()).isEqualTo("Reason");

        when(service.replyToFindingFromAgent("task-1", "finding-2", "Fixed in abc1234", "reply-1")).thenReturn(Optional.of(discussion.getLast()));
        JsonNode replied = mapper.readTree(reply(tools, "finding-2", "Fixed in abc1234", "reply-1"));
        assertThat(replied.path("id").asText()).isEqualTo("finding-2");
        assertThat(replied.path("latestMessageId").asText()).isEqualTo("reply");
        verify(service, never()).replyFromAgent(anyString(), anyString(), anyString(), anyString());

        when(service.resolveFindingFromAgent("task-1", "finding-2", true)).thenReturn(Optional.of(open.resolvedByDeveloper("task-1", Instant.EPOCH)));
        JsonNode closed = mapper.readTree(resolve(tools, "finding-2", true, "resolve-1"));
        assertThat(closed.path("id").asText()).isEqualTo("finding-2");
        assertThat(closed.path("state").asText()).isEqualTo("RESOLVED");
        assertThat(closed.path("resolvedBy").asText()).isEqualTo("THIS_TASK");
        when(service.resolveFindingFromAgent("task-1", "finding-2", false)).thenReturn(Optional.of(open));
        JsonNode reopened = mapper.readTree(resolve(tools, "finding-2", false, "reopen-1"));
        assertThat(reopened.path("state").asText()).isEqualTo("OPEN");
        assertThat(reopened.path("resolvedBy").isNull()).isTrue();
        verify(service, never()).resolveFromAgent(anyString(), anyString(), anyBoolean(), anyString());
    }

    @Test
    void theRunningTurnHearsNothingFromAReviewerThatWasGivenSomethingPrivateMeanwhile()
            throws Exception
    {
        LocalReviewService service = mock(LocalReviewService.class);
        ObjectMapper mapper = new ObjectMapper().findAndRegisterModules();
        DefaultListableBeanFactory beans = new DefaultListableBeanFactory();
        beans.registerSingleton("localReviewService", service);
        PrivateItems gate = mock(PrivateItems.class);
        when(gate.hearAlongside("task-1")).thenReturn(Optional.of("It opens with the user's next message"));
        when(service.availableForAgent("task-1")).thenReturn(true);
        when(service.readsFindings("task-1")).thenReturn(true);
        when(service.listForAgent("task-1")).thenReturn(ImmutableList.of());
        Map<String, Tool> tools = tools(new LocalCommentTools(beans.getBeanProvider(LocalReviewService.class), talkShares, provider(gate), mapper), attended("task-1"));

        JsonNode list = mapper.readTree(list(tools));
        assertThat(list.path("findings")).isEmpty();
        assertThat(list.path("findingsLeftOut").asText()).isEqualTo("It opens with the user's next message");
        assertThatThrownBy(() -> list(tools, "finding-1")).hasMessage("Local review operation failed: It opens with the user's next message");
        assertThat(shared(tools, "copy")).isEqualTo("It opens with the user's next message");
        verify(service, never()).findingsForAgent(any());
    }

    @Test
    void boundsFindingOutputAndMarksWhatItLeftOut()
            throws Exception
    {
        LocalReviewService service = mock(LocalReviewService.class);
        ObjectMapper mapper = new ObjectMapper().findAndRegisterModules();
        DefaultListableBeanFactory beans = new DefaultListableBeanFactory();
        beans.registerSingleton("localReviewService", service);
        LocalCommentTools feature = new LocalCommentTools(beans.getBeanProvider(LocalReviewService.class), talkShares, nothingClosed(), mapper);
        AgentReview review = review("own", Optional.of("task-1"));
        List<ReviewEvidence> evidence = IntStream.range(0, 60)
                .mapToObj(index -> new ReviewEvidence("E" + index, "Example.java", "source read", "\u0001".repeat(20_000), "x".repeat(20_000)))
                .collect(toImmutableList());
        List<ReviewMessage> discussion = IntStream.range(0, 200)
                .mapToObj(index -> new ReviewMessage("message-" + index, "own", Optional.of("finding-0"), ReviewMessage.Author.USER,
                        "\u0001".repeat(16_000), 1, "run", Optional.empty(), Optional.empty(), 0, Instant.EPOCH, Optional.empty()))
                .collect(toImmutableList());
        // The first finding is large but ordinary text; every other one is made of characters JSON escapes to six.
        List<AgentFinding> findings = IntStream.range(0, 300)
                .mapToObj(index -> {
                    String filler = index == 0 ? "x" : "\u0001";
                    return new AgentFinding(review, new ReviewFinding("finding-" + index, "own", "run", index + 1, filler.repeat(4096), filler.repeat(60_000), Optional.empty(),
                            Optional.of("high"),
                            Optional.of(new ReviewAnchor(filler.repeat(4096), "RIGHT", 1, 2, ImmutableList.of(filler.repeat(60_000)), ImmutableList.of())),
                            evidence, 1, ReviewFinding.State.RESOLVED,
                            Optional.of(filler.repeat(60_000)), "b".repeat(40), false, 0, Instant.EPOCH, Instant.EPOCH, ImmutableList.of(), ReviewFinding.Origin.AUTOMATIC,
                            Optional.empty()),
                            discussion);
                })
                .collect(toImmutableList());
        when(service.availableForAgent("task-1")).thenReturn(true);
        when(service.readsFindings("task-1")).thenReturn(true);
        when(service.listForAgent("task-1")).thenReturn(ImmutableList.of());
        when(service.findingsForAgent("task-1")).thenReturn(findings);
        Map<String, Tool> tools = tools(feature, attended("task-1"));

        String summary = list(tools);
        assertThat(summary.length()).isLessThanOrEqualTo(LocalCommentTools.MAXIMUM_OUTPUT_LENGTH);
        JsonNode listed = mapper.readTree(summary);
        assertThat(listed.path("findings")).isNotEmpty();
        assertThat(listed.path("findings").size() + listed.path("omittedFindingCount").intValue()).isEqualTo(300);
        assertThat(listed.at("/findings/0/latestMessage/bodyTruncated").booleanValue()).isTrue();

        String detail = list(tools, "finding-0");
        assertThat(detail.length()).isLessThanOrEqualTo(LocalCommentTools.MAXIMUM_OUTPUT_LENGTH);
        JsonNode read = mapper.readTree(detail);
        assertThat(read.path("bodyTruncated").booleanValue()).isTrue();
        assertThat(read.path("codeTruncated").booleanValue()).isTrue();
        assertThat(read.path("stateReasonTruncated").booleanValue()).isTrue();
        assertThat(read.path("evidence")).isNotEmpty();
        assertThat(read.path("omittedEvidenceCount").intValue()).isGreaterThan(0);
        assertThat(read.path("evidence").size() + read.path("omittedEvidenceCount").intValue()).isEqualTo(60);
        assertThat(read.at("/evidence/0/excerptTruncated").booleanValue()).isTrue();
        // The evidence stops early enough to return the newest discussion.
        assertThat(read.path("messages")).isNotEmpty();
        assertThat(read.path("messages").get(read.path("messages").size() - 1).path("id").asText()).isEqualTo("message-199");
        assertThat(read.path("omittedMessageCount").intValue()).isGreaterThan(0);

        String escaped = list(tools, "finding-1");
        assertThat(escaped.length()).isLessThanOrEqualTo(LocalCommentTools.MAXIMUM_OUTPUT_LENGTH);
        assertThat(mapper.readTree(escaped).path("omittedEvidenceCount").intValue()).isEqualTo(60);
        assertThat(mapper.readTree(escaped).path("messages").get(0).path("id").asText()).isEqualTo("message-199");
    }

    @Test
    void learningToolsExposeTheSavedCardAndOmitNonexistentCodeLocations()
            throws Exception
    {
        LocalReviewService service = mock(LocalReviewService.class);
        ObjectMapper mapper = new ObjectMapper().findAndRegisterModules();
        DefaultListableBeanFactory beans = new DefaultListableBeanFactory();
        beans.registerSingleton("localReviewService", service);
        LocalCommentTools feature = new LocalCommentTools(beans.getBeanProvider(LocalReviewService.class), talkShares, nothingClosed(), mapper);
        LocalReviewLearningAnchor anchor = new LocalReviewLearningAnchor("summary-turn", "purpose", "What this change does", "Saved implementation summary");
        LocalReviewView thread = new LocalReviewView("learning", "task-1", "workspace-1", "owner/repo", 0,
                "", "RIGHT", 0, 0, Optional.empty(), Optional.empty(), "", false, 1,
                Instant.EPOCH, Instant.EPOCH, 0, "codex", ImmutableList.of(), Optional.of(anchor));
        when(service.availableForAgent("task-1")).thenReturn(true);
        when(service.listForAgent("task-1")).thenReturn(ImmutableList.of(thread));
        Map<String, Tool> tools = tools(feature, attended("task-1"));
        var detail = mapper.readTree(list(tools, "learning"));
        assertThat(detail.at("/learningAnchor/turnId").asText()).isEqualTo("summary-turn");
        assertThat(detail.at("/learningAnchor/body").asText()).isEqualTo("Saved implementation summary");
        assertThat(detail.has("path") || detail.has("number") || detail.has("side") || detail.has("line") || detail.has("code")).isFalse();
        var listed = mapper.readTree(list(tools)).path("comments").get(0);
        assertThat(listed.path("learningAnchor")).isEqualTo(detail.path("learningAnchor"));
        assertThat(listed.has("path")).isFalse();
    }

    @ParameterizedTest
    @ValueSource(booleans = {false, true})
    void retrievesCompleteSavedContextInBoundedPages(boolean learning)
            throws Exception
    {
        LocalReviewService service = mock(LocalReviewService.class);
        ObjectMapper mapper = new ObjectMapper().findAndRegisterModules();
        DefaultListableBeanFactory beans = new DefaultListableBeanFactory();
        beans.registerSingleton("localReviewService", service);
        LocalCommentTools feature = new LocalCommentTools(beans.getBeanProvider(LocalReviewService.class), talkShares, nothingClosed(), mapper);
        String context = "x".repeat(3999) + "\uD83D\uDE80" + "\u0001".repeat(55_999);
        Optional<LocalReviewLearningAnchor> anchor = learning ? Optional.of(new LocalReviewLearningAnchor("summary-turn", "purpose", "Saved card", context)) : Optional.empty();
        LocalReviewView thread = new LocalReviewView("comment", "task-1", "workspace-1", "owner/repo", learning ? 0 : 7,
                learning ? "" : "src/Example.java", "RIGHT", learning ? 0 : 1, learning ? 0 : 2, Optional.empty(), Optional.empty(),
                learning ? "" : context, false, 1, Instant.EPOCH, Instant.EPOCH, 0, "codex", ImmutableList.of(), anchor);
        when(service.availableForAgent("task-1")).thenReturn(true);
        when(service.listForAgent("task-1")).thenReturn(ImmutableList.of(thread));
        Map<String, Tool> tools = tools(feature, attended("task-1"));
        StringBuilder restored = new StringBuilder();
        int offset = 0;
        while (true) {
            String output = list(tools, "comment", offset);
            assertThat(output.length()).isLessThanOrEqualTo(LocalCommentTools.MAXIMUM_OUTPUT_LENGTH);
            JsonNode page = mapper.readTree(output);
            String text = page.at(learning ? "/learningAnchor/body" : "/code").asText();
            assertThat(text.length()).isBetween(1, 4000);
            assertThat(Character.isHighSurrogate(text.charAt(text.length() - 1)) || Character.isLowSurrogate(text.charAt(0))).isFalse();
            assertThat(page.path("contextOffset").intValue()).isEqualTo(offset);
            assertThat(page.path("contextLength").intValue()).isEqualTo(context.length());
            restored.append(text);
            if (page.path("nextContextOffset").isNull()) {
                break;
            }
            assertThat(page.path("nextContextOffset").intValue()).isEqualTo(offset + text.length());
            offset = page.path("nextContextOffset").intValue();
        }
        assertThat(restored.toString()).isEqualTo(context);
        JsonNode end = mapper.readTree(list(tools, "comment", context.length()));
        assertThat(end.at(learning ? "/learningAnchor/body" : "/code").asText()).isEmpty();
        assertThat(end.path("nextContextOffset").isNull()).isTrue();
        for (int invalid : ImmutableList.of(-1, 4000, context.length() + 1, Integer.MAX_VALUE)) {
            assertThatThrownBy(() -> list(tools, "comment", invalid)).as("offset %s", invalid).isInstanceOfAny(IllegalArgumentException.class, IllegalStateException.class);
        }
        assertThatThrownBy(() -> list(tools, "foreign-comment")).hasMessageStartingWith("Local review operation failed: ");
        verify(service, never()).listForAgent("task-2");
    }

    @Test
    void boundsEscapedModelOutputAndMarksOmittedDiscussion()
            throws Exception
    {
        LocalReviewService service = mock(LocalReviewService.class);
        ObjectMapper mapper = new ObjectMapper().findAndRegisterModules();
        DefaultListableBeanFactory beans = new DefaultListableBeanFactory();
        beans.registerSingleton("localReviewService", service);
        LocalCommentTools feature = new LocalCommentTools(beans.getBeanProvider(LocalReviewService.class), talkShares, nothingClosed(), mapper);
        List<LocalReviewView.Message> messages = IntStream.range(0, 200)
                .mapToObj(index -> new LocalReviewView.Message("message-" + index, Author.USER, "\u0001".repeat(16_000), Instant.EPOCH,
                        Optional.empty(), Optional.empty(), Optional.empty(), Optional.empty(), Optional.empty()))
                .toList();
        List<LocalReviewView> threads = IntStream.range(0, 500)
                .mapToObj(index -> new LocalReviewView("comment-" + index, "task-1", "workspace-1", "owner/repo", 7,
                        "\u0001".repeat(4096), "RIGHT", 1, 2, Optional.empty(), Optional.empty(), "\u0001".repeat(60_000),
                        index != 499, 1, Instant.EPOCH, Instant.EPOCH, 0, "codex", messages, Optional.empty()))
                .toList();
        when(service.availableForAgent("task-1")).thenReturn(true);
        when(service.listForAgent("task-1")).thenReturn(threads);
        when(service.replyFromAgent("task-1", "comment-499", "Answer", "reply-1")).thenReturn(threads.getLast());
        Map<String, Tool> tools = tools(feature, attended("task-1"));

        String summary = list(tools);
        JsonNode summaryNode = mapper.readTree(summary);
        assertThat(summary.length()).isLessThanOrEqualTo(LocalCommentTools.MAXIMUM_OUTPUT_LENGTH);
        assertThat(summaryNode.at("/comments/0/id").asText()).isEqualTo("comment-499");
        assertThat(summaryNode.path("omittedCommentCount").intValue()).isGreaterThan(0);
        assertThat(summaryNode.at("/comments/0/latestMessage/bodyTruncated").booleanValue()).isTrue();
        String detail = list(tools, "comment-499");
        JsonNode detailNode = mapper.readTree(detail);
        assertThat(detail.length()).isLessThanOrEqualTo(LocalCommentTools.MAXIMUM_OUTPUT_LENGTH);
        assertThat(detailNode.path("codeTruncated").booleanValue()).isTrue();
        assertThat(detailNode.path("omittedMessageCount").intValue()).isGreaterThan(0);
        assertThat(detailNode.path("messages").get(detailNode.path("messages").size() - 1).path("id").asText()).isEqualTo("message-199");
        assertThat(detailNode.at("/messages/0/bodyTruncated").booleanValue()).isTrue();
        assertThat(detailNode.at("/messages/0/developer").isMissingNode()).isTrue();
        String mutation = reply(tools, "comment-499", "Answer", "reply-1");
        JsonNode mutationNode = mapper.readTree(mutation);
        assertThat(mutation.length()).isLessThan(500);
        assertThat(mutationNode.path("latestMessageId").asText()).isEqualTo("message-199");
        assertThat(mutationNode.has("messages")).isFalse();
    }

    @Test
    void refusesArgumentsOutsideEachToolsSchema()
            throws Exception
    {
        LocalReviewService service = mock(LocalReviewService.class);
        when(service.availableForAgent("task-1")).thenReturn(true);
        when(service.readsFindings("task-1")).thenReturn(true);
        Map<String, Tool> tools = tools(new LocalCommentTools(provider(service), talkShares, nothingClosed(), new ObjectMapper()), attended("task-1"));
        clearInvocations(service);

        for (String invalid : ImmutableList.of("{}", "[]", "{\"commentId\":\"comment-1\",\"body\":\"Answer\",\"operationKey\":null}",
                "{\"commentId\":\"comment-1\",\"body\":\" \",\"operationKey\":\"reply-2\"}", "{\"commentId\":\" \",\"body\":\"Answer\",\"operationKey\":\"reply-2\"}",
                "{\"commentId\":\"" + "c".repeat(101) + "\",\"body\":\"Answer\",\"operationKey\":\"reply-2\"}",
                "{\"commentId\":\"comment-1\",\"body\":\"Answer\",\"operationKey\":\"" + "k".repeat(101) + "\"}",
                "{\"commentId\":\"comment-1\",\"body\":\"Answer\",\"operationKey\":\"reply-2\",\"taskId\":\"task-2\"}",
                "{\"commentId\":\"comment-1\",\"body\":\"" + "a".repeat(16_001) + "\",\"operationKey\":\"reply-2\"}")) {
            assertRefused(tools, "reply_local_review_comment", invalid);
        }
        for (String offset : ImmutableList.of("-1", "60001", "2147483648", "0.5", "null", "\"4000\"")) {
            assertRefused(tools, "list_local_review_comments", "{\"commentId\":\"comment-1\",\"contextOffset\":" + offset + "}");
        }
        for (String invalid : ImmutableList.of("{\"contextOffset\":0}", "{\"taskId\":\"task-2\"}", "{\"commentId\":null}", "{\"commentId\":\" \"}",
                "{\"commentId\":\"comment-1\",\"taskId\":\"task-2\"}")) {
            assertRefused(tools, "list_local_review_comments", invalid);
        }
        for (String invalid : ImmutableList.of("{}", "{\"id\":1}", "{\"id\":\" \"}", "{\"id\":\"copy-1\",\"taskId\":\"task-2\"}", "{\"id\":\"" + "a".repeat(101) + "\"}")) {
            assertRefused(tools, "read_shared_talk", invalid);
        }
        assertRefused(tools, "resolve_local_review_comment", "{\"commentId\":\"comment-1\",\"resolved\":\"true\",\"operationKey\":\"wrong-type\"}");
        verify(service, atLeastOnce()).availableForAgent("task-1");
        verifyNoMoreInteractions(service);

        when(service.availableForAgent("task-1")).thenReturn(false);
        assertThatThrownBy(() -> list(tools)).hasMessage("Local review is unavailable for this task");
        when(service.availableForAgent("task-1")).thenThrow(new IllegalStateException("No such task"));
        assertThatThrownBy(() -> list(tools)).hasMessage("Local review is unavailable for this task");
    }

    private static void assertRefused(Map<String, Tool> tools, String name, String arguments)
    {
        assertThatThrownBy(() -> tools.get(name).call(arguments)).as(arguments).isInstanceOf(IllegalArgumentException.class)
                .hasMessageStartingWith("Invalid " + name + " arguments: ");
    }

    private static String list(Map<String, Tool> tools)
            throws Exception
    {
        return tools.get("list_local_review_comments").call("{}");
    }

    private static String list(Map<String, Tool> tools, String commentId)
            throws Exception
    {
        return tools.get("list_local_review_comments").call("{\"commentId\":\"" + commentId + "\"}");
    }

    private static String list(Map<String, Tool> tools, String commentId, int contextOffset)
            throws Exception
    {
        return tools.get("list_local_review_comments").call("{\"commentId\":\"" + commentId + "\",\"contextOffset\":" + contextOffset + "}");
    }

    private static String reply(Map<String, Tool> tools, String commentId, String body, String operationKey)
            throws Exception
    {
        return tools.get("reply_local_review_comment").call("{\"commentId\":\"" + commentId + "\",\"body\":\"" + body + "\",\"operationKey\":\"" + operationKey + "\"}");
    }

    private static String resolve(Map<String, Tool> tools, String commentId, boolean resolved, String operationKey)
            throws Exception
    {
        return tools.get("resolve_local_review_comment")
                .call("{\"commentId\":\"" + commentId + "\",\"resolved\":" + resolved + ",\"operationKey\":\"" + operationKey + "\"}");
    }

    private static String shared(Map<String, Tool> tools, String id)
            throws Exception
    {
        return tools.get("read_shared_talk").call("{\"id\":\"" + id + "\"}");
    }

    private static AgentReview review(String id, Optional<String> sourceTaskId)
    {
        return openReview(id, "workspace-1", "owner/repo", OptionalInt.of(7), "task-of-" + id, sourceTaskId, Instant.EPOCH);
    }

    private static ReviewFinding finding(String id, String reviewId, int ordinal, ReviewFinding.State state, List<ReviewEvidence> evidence)
    {
        return new ReviewFinding(id, reviewId, "run", ordinal, "Title of " + id, "Body of " + id, Optional.empty(), Optional.of("medium"),
                Optional.of(new ReviewAnchor("Example.java", "RIGHT", 10, 11, ImmutableList.of("first", "second"), ImmutableList.of())), evidence, 1, state,
                state == ReviewFinding.State.OPEN ? Optional.empty() : Optional.of("Reason"), "b".repeat(40), false, 0, Instant.EPOCH, Instant.EPOCH,
                ImmutableList.of(), ReviewFinding.Origin.AUTOMATIC, Optional.empty());
    }

    private static ReviewMessage message(String id, ReviewMessage.Author author, Optional<String> developerTaskId)
    {
        return new ReviewMessage(id, "own", Optional.of("finding-2"), author, "Body of " + id, 1, "run", Optional.empty(), Optional.empty(), 0,
                Instant.EPOCH, developerTaskId);
    }
}
