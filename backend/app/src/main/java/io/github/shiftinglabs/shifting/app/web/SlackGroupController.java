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
package io.github.shiftinglabs.shifting.app.web;

import com.google.common.collect.ImmutableList;
import com.google.common.collect.ImmutableMap;
import io.github.shiftinglabs.shifting.app.slack.SlackFailure;
import io.github.shiftinglabs.shifting.app.slack.SlackGroup;
import io.github.shiftinglabs.shifting.app.slack.SlackThread;
import io.github.shiftinglabs.shifting.app.slack.SlackThreads;
import io.github.shiftinglabs.shifting.app.slack.SlackWindow;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;
import java.util.Map;
import java.util.Optional;

import static com.google.common.collect.ImmutableList.toImmutableList;
import static java.util.Objects.requireNonNull;

/** What the desktop reads from a Slack group's pages, what the backend asks of them, and the group's settings. */
@RestController
@RequestMapping("/api/slack/group")
public class SlackGroupController
{
    private final SlackGroup group;
    private final SlackThreads threads;
    private final SlackWindow window;

    public SlackGroupController(SlackGroup group, SlackThreads threads, SlackWindow window)
    {
        this.group = requireNonNull(group, "group is null");
        this.threads = requireNonNull(threads, "threads is null");
        this.window = requireNonNull(window, "window is null");
    }

    /** What the desktop reads next. */
    @GetMapping("/reading")
    public SlackGroup.ReadingPlan reading()
    {
        return group.plan();
    }

    /** Messages the desktop read from one workspace, oldest first. */
    @PostMapping("/events")
    public void events(@RequestBody EventsRequest request)
    {
        group.receive(request.team(), request.userId(), request.events());
    }

    /** The workspaces the group's Slack is signed in to. */
    @PostMapping("/workspaces")
    public void workspaces(@RequestBody WorkspacesRequest request)
    {
        group.report(request.workspaces());
    }

    /** A workspace was checked just now, whether or not anything was new. */
    @PostMapping("/checked")
    public void checked(@RequestBody CheckedRequest request)
    {
        group.checked(request.team());
    }

    /** A thread the desktop read from the group's page, kept for Polish, hand-offs, replies drafted from an answer, and tickets. */
    @PostMapping("/thread")
    public void thread(@RequestBody ThreadRequest request)
    {
        threads.given(request.team(), thread(request.channelId(), request.channelName(), request.posts()), request.threadTs());
    }

    private static SlackThread thread(String channelId, Optional<String> channelName, List<ThreadPost> posts)
    {
        return new SlackThread(channelId, channelName, posts.stream()
                .map(post -> SlackThread.Post.read(post.ts(), post.authorId(), post.authorName(), post.text(), post.blocks())).collect(toImmutableList()));
    }

    /** What the backend asks of a Slack page. The answer waits until there is something the desktop did not hear of yet. */
    @GetMapping("/requests")
    public SlackWindow.Snapshot requests(@RequestParam(defaultValue = "-1") long after)
            throws InterruptedException
    {
        return window.poll(after);
    }

    /** What became of one of these in the page. */
    @PostMapping("/requests/{id}")
    public void answer(@PathVariable String id, @RequestBody AnswerRequest answer)
    {
        window.complete(id, new SlackWindow.Answer(answer.failure(), answer.reason(), answer.thread().map(read -> thread(read.channelId(), read.channelName(), read.posts())),
                answer.channels(), answer.posted()));
    }

    @GetMapping("/settings")
    public List<SlackGroup.WorkspaceView> settings()
    {
        return group.view();
    }

    /** Changes what is given of one workspace's settings. */
    @PutMapping("/settings/{team}")
    public SlackGroup.Settings update(@PathVariable String team, @RequestBody SettingsRequest request)
    {
        return group.update(team, request.everyMinutes(), request.dms(), request.mpims(), request.channels().orElse(ImmutableMap.of()));
    }

    public record EventsRequest(String team, String userId, List<SlackGroup.Event> events)
    {
        public EventsRequest
        {
            requireNonNull(team, "team is null");
            requireNonNull(userId, "userId is null");
            requireNonNull(events, "events is null");
        }
    }

    public record WorkspacesRequest(List<SlackGroup.Workspace> workspaces)
    {
        public WorkspacesRequest
        {
            requireNonNull(workspaces, "workspaces is null");
        }
    }

    public record CheckedRequest(String team)
    {
        public CheckedRequest
        {
            requireNonNull(team, "team is null");
        }
    }

    /**
     * One message of a thread.
     *
     * @param blocks Slack's own structure of it as JSON, for a message that has one
     */
    public record ThreadPost(String ts, String authorId, String authorName, String text, Optional<String> blocks) {}

    public record ThreadRequest(String team, String channelId, Optional<String> channelName, String threadTs, List<ThreadPost> posts)
    {
        public ThreadRequest
        {
            requireNonNull(team, "team is null");
            requireNonNull(channelId, "channelId is null");
            requireNonNull(threadTs, "threadTs is null");
            posts = ImmutableList.copyOf(requireNonNull(posts, "posts is null"));
        }
    }

    public record ThreadRead(String channelId, Optional<String> channelName, List<ThreadPost> posts)
    {
        public ThreadRead
        {
            requireNonNull(channelId, "channelId is null");
            posts = ImmutableList.copyOf(posts);
        }
    }

    /**
     * What became of a request: why it was not done, or what it was for.
     *
     * @param reason Slack's own word for its no
     * @param thread a thread, or the last messages of a channel
     */
    public record AnswerRequest(Optional<SlackFailure.Kind> failure, Optional<String> reason, Optional<ThreadRead> thread, Optional<List<SlackWindow.Channel>> channels,
            Optional<SlackWindow.Posted> posted) {}

    public record SettingsRequest(Optional<Integer> everyMinutes, Optional<SlackGroup.Reach> dms, Optional<SlackGroup.Reach> mpims,
            Optional<Map<String, SlackGroup.ChannelRule>> channels) {}
}
