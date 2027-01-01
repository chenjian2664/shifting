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

import com.google.common.collect.ImmutableList;
import com.google.common.hash.Hashing;
import io.github.shiftinglabs.shifting.agent.core.AgentTask;
import io.github.shiftinglabs.shifting.agent.core.AgentTaskService;
import io.github.shiftinglabs.shifting.agent.core.TaskId;
import io.github.shiftinglabs.shifting.app.agent.runtime.TaskRequests;
import io.github.shiftinglabs.shifting.app.guide.GuideSources.Snapshot;
import io.github.shiftinglabs.shifting.app.review.ReviewCodeService;
import io.github.shiftinglabs.shifting.app.review.ReviewCodeService.Changes;
import io.github.shiftinglabs.shifting.app.review.TaskCodeHost;
import io.github.shiftinglabs.shifting.core.domain.ArtifactPage;
import io.github.shiftinglabs.shifting.core.review.ReviewConflictException;
import io.github.shiftinglabs.shifting.core.store.ArtifactStore;
import org.springframework.stereotype.Component;
import org.springframework.web.util.HtmlUtils;

import java.util.List;
import java.util.Optional;
import java.util.regex.Pattern;

import static com.google.common.collect.ImmutableList.toImmutableList;
import static io.github.shiftinglabs.shifting.app.utils.ContextText.clip;
import static io.github.shiftinglabs.shifting.app.utils.ContextText.ellipsize;
import static io.github.shiftinglabs.shifting.core.domain.Checks.checkText;
import static java.nio.charset.StandardCharsets.UTF_8;
import static java.util.Objects.requireNonNull;
import static java.util.stream.Collectors.joining;

/** Freeze the material the learner chose. Follow-ups use that same material even when a task moves on or a page is rewritten. */
@Component
class GuideLocalSources
{
    private static final Pattern HIDDEN = Pattern.compile("(?is)<(script|style|head)\\b[^>]*>.*?</\\1\\s*>|<!--.*?-->");
    private static final Pattern TAG = Pattern.compile("<[^<>]*>");

    private final ArtifactStore artifacts;
    private final AgentTaskService tasks;
    private final TaskRequests requests;
    private final ReviewCodeService code;

    GuideLocalSources(ArtifactStore artifacts, AgentTaskService tasks, TaskRequests requests, ReviewCodeService code)
    {
        this.artifacts = requireNonNull(artifacts, "artifacts is null");
        this.tasks = requireNonNull(tasks, "tasks is null");
        this.requests = requireNonNull(requests, "requests is null");
        this.code = requireNonNull(code, "code is null");
    }

    Snapshot read(String workspaceId, Optional<String> taskId, Optional<String> artifactId, Optional<String> pageId, Optional<String> question)
    {
        if (taskId.isPresent()) {
            return task(workspaceId, taskId.orElseThrow());
        }
        if (artifactId.isPresent()) {
            return page(workspaceId, artifactId.orElseThrow(), pageId.orElseThrow());
        }
        String topic = checkText(question.orElseThrow(() -> new IllegalArgumentException("Enter a topic to learn")), "topic", 3000);
        return snapshot(clip(topic, 120), ImmutableList.of(text("topic", "Your question", topic)),
                ImmutableList.of("General explanation from your question. No workspace files or external documentation were read."));
    }

    private Snapshot page(String workspaceId, String artifactId, String pageId)
    {
        ArtifactPage page = artifacts.pages(workspaceId, artifactId).stream().filter(item -> item.id().equals(pageId)).findFirst()
                .orElseThrow(() -> new IllegalArgumentException("This page is no longer available in this workspace"));
        String html = artifacts.pageHtml(workspaceId, artifactId, pageId).orElseThrow(() -> new IllegalArgumentException("This page has no saved content"));
        String body = HtmlUtils.htmlUnescape(TAG.matcher(HIDDEN.matcher(html).replaceAll(" ")).replaceAll(" ")).replaceAll("\\s+", " ").strip();
        String title = page.title() + " · v" + page.version();
        ImmutableList.Builder<String> gaps = ImmutableList.builder();
        gaps.add("The saved page is shown in its original version. Its claims have not been checked against the repository.");
        if (body.length() > 24_000) {
            gaps.add("The page text is shortened.");
        }
        GuideMaterial material = new GuideMaterial(title, html);
        String fingerprint = Hashing.sha256().hashString(html, UTF_8).toString().substring(0, 40);
        return new Snapshot(title, fingerprint, Optional.empty(), ImmutableList.of(text("artifact", title, title + "\n" + ellipsize(body, 24_000))),
                gaps.build(), ImmutableList.of(), ImmutableList.of(), Optional.of(material));
    }

    private Snapshot task(String workspaceId, String taskId)
    {
        AgentTask task = tasks.getInteractive(workspaceId, TaskId.valueOf(taskId));
        String conversation = requests.read(task.id()).reversed().stream().limit(8)
                .map(request -> "Request: " + ellipsize(request.message().told(), 1000) + request.answer().map(answer -> "\nAgent: " + ellipsize(answer, 1200)).orElse(""))
                .collect(joining("\n"));
        GuideEvidence context = text("task", "Task and recent answers", task.title() + "\n" + conversation);
        ImmutableList.Builder<String> gaps = ImmutableList.builder();
        gaps.add("Task snapshot with up to eight recent requests, newest first. Agent answers are reports, not verified results.");
        Changes changes;
        try {
            changes = code.changes(new TaskCodeHost(workspaceId, taskId), ReviewCodeService.ChangeScope.ALL, Optional.empty(), Optional.empty(), Optional.empty());
        }
        catch (ReviewConflictException unavailable) {
            return snapshot(task.title(), ImmutableList.of(context), gaps.add("The working copy was unavailable.").build());
        }
        if (changes.truncated()) {
            gaps.add("The working copy diff was truncated.");
        }
        Snapshot patch = GuideSources.collect(task.title(), "", changes.headSha(), Optional.of(changes.baseSha()), changes.files());
        List<GuideEvidence> excerpts = patch.evidence().stream().filter(item -> !item.kind().equals("description")).collect(toImmutableList());
        return snapshot(task.title(), ImmutableList.<GuideEvidence>builder().add(context).addAll(excerpts).build(), gaps.addAll(patch.gaps()).build());
    }

    private static GuideEvidence text(String kind, String path, String content)
    {
        return new GuideEvidence(kind, kind, path, 1, 1 + (int) content.chars().filter(value -> value == '\n').count(), content);
    }

    private static Snapshot snapshot(String title, List<GuideEvidence> evidence, List<String> gaps)
    {
        String fingerprint = Hashing.sha256().hashString(GuideJson.encode(evidence), UTF_8).toString().substring(0, 40);
        return new Snapshot(title, fingerprint, Optional.empty(), evidence, gaps);
    }
}
