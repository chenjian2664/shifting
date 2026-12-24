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
package io.github.shiftinglabs.shifting.core.domain;

import java.time.Instant;
import java.util.Optional;

import static com.google.common.base.Preconditions.checkArgument;
import static io.github.shiftinglabs.shifting.core.domain.Checks.checkOptionalText;
import static io.github.shiftinglabs.shifting.core.domain.Checks.checkText;
import static java.util.Objects.requireNonNull;

/**
 * A fact about the past that joins two things: a task and the ticket it came from, or a task and the pull request it works on. Nothing
 * runs, waits or stops because of it, so nothing has to keep it true.
 *
 * @param from the thing this is about, by a key that a renamed repository or a moved ticket does not change
 * @param to the other thing, by its key
 * @param title what the other thing was called when this was saved
 */
public record WorkLink(String from, Kind kind, String to, String workspaceId, Instant at, String title, Optional<String> address)
{
    private static final String TASK = "TASK:";
    private static final String PULL_REQUEST = "PULL:";

    public enum Kind
    {
        /** The start carried the other thing, or this one continues it, replaces it or was made in it. */
        CAME_FROM,
        /** The task opened the pull request, was started on it, or has it on its branch. */
        WORKS_ON,
        /** The task's agent opened the other thing. */
        READ,
    }

    public WorkLink
    {
        checkText(from, "from", 1024);
        requireNonNull(kind, "kind is null");
        checkText(to, "to", 1024);
        checkArgument(!from.equals(to), "a thing is not linked to itself");
        checkText(workspaceId, "workspaceId");
        requireNonNull(at, "at is null");
        checkText(title, "title", 1000);
        checkOptionalText(address, "address");
    }

    public static String task(String taskId)
    {
        return WorkItemLink.taskIdentity(taskId);
    }

    /** The task a key names, when it names one. */
    public static Optional<String> taskId(String key)
    {
        return key.startsWith(TASK) ? Optional.of(key.substring(TASK.length())) : Optional.empty();
    }

    /** A pull or merge request, by its hosting repository's own row. */
    public static String pullRequest(long repositoryId, int number)
    {
        return PULL_REQUEST + repositoryId + ":" + number;
    }

    /** The hosting repository's own row in a pull request's key, when it is one. */
    public static Optional<Long> repositoryId(String key)
    {
        return key.startsWith(PULL_REQUEST) ? Optional.of(Long.valueOf(key.substring(PULL_REQUEST.length(), key.lastIndexOf(':')))) : Optional.empty();
    }

    /** The number of the pull request a key names, when it names one. */
    public static Optional<Integer> pullRequestNumber(String key)
    {
        return key.startsWith(PULL_REQUEST) ? Optional.of(Integer.valueOf(key.substring(key.lastIndexOf(':') + 1))) : Optional.empty();
    }

    /** How a task's own title reads as the thing other work came from. */
    public static String taskTitle(String title)
    {
        return "task “" + title + "”";
    }

    public static String jira(String cloudId, String issueId)
    {
        return WorkItemLink.jiraIdentity(cloudId, issueId);
    }

    public static String work(String itemId)
    {
        return "WORK:" + itemId;
    }

    public static String slack(String card)
    {
        return "SLACK:" + card;
    }
}
