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
import java.util.Locale;
import java.util.Optional;

import static com.google.common.base.Preconditions.checkArgument;
import static com.google.common.hash.Hashing.sha256;
import static io.github.shiftinglabs.shifting.core.domain.Checks.checkOptionalText;
import static io.github.shiftinglabs.shifting.core.domain.Checks.checkText;
import static java.nio.charset.StandardCharsets.UTF_8;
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
    private static final String PAGE = "PAGE:";
    private static final String SLACK = "SLACK:";
    private static final String SITE = "SITE:";
    private static final int KEY_LIMIT = 1024;

    public enum Kind
    {
        /** The start carried the other thing, or this one continues it, replaces it or was made in it. */
        CAME_FROM,
        /** The task opened the pull request, was started on it, or has it on its branch. */
        WORKS_ON,
        /** The task's agent opened the other thing, or was told at its start what was asked or answered in that one, an earlier task. */
        READ,
        /** The task was last told the comments on the other thing at this link's time. Only the count of new ones asks for it, and no screen shows it. */
        READ_COMMENTS,
        /** The user named the other thing in their own words. */
        NAMED,
        /** Neither Shifting nor the task's agent could open the other thing. Its key is only its name, and the title says why. It opens nothing. */
        NOT_READ,
        /**
         * The task was told something of the other thing, a whole Jira site or website, in the words of another task, a memory or the Assistant. Only
         * the user's limits ask for it, and no screen shows it.
         */
        TOLD,
    }

    public WorkLink
    {
        checkText(from, "from", KEY_LIMIT);
        requireNonNull(kind, "kind is null");
        checkText(to, "to", KEY_LIMIT);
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

    /** A whole Jira site. */
    public static String site(String cloudId)
    {
        return SITE + cloudId;
    }

    /** The Jira site a key names, when it names a whole one. */
    public static Optional<String> siteId(String key)
    {
        return key.startsWith(SITE) ? Optional.of(key.substring(SITE.length())) : Optional.empty();
    }

    public static String work(String itemId)
    {
        return "WORK:" + itemId;
    }

    /** A thread in Slack, by the key of its card on Home, or a whole channel. */
    public static String slack(String card)
    {
        return SLACK + card;
    }

    public static boolean isSlack(String key)
    {
        return key.startsWith(SLACK);
    }

    /** An email with the answers to it: by its thread, and by Shifting's own id of the account's sign-in, which does not tell the address. */
    public static String mail(String profile, String threadId)
    {
        return "MAIL:" + profile + ":" + threadId;
    }

    /** A web page, by its address. */
    public static String page(String address)
    {
        return key(PAGE, address);
    }

    public static boolean isPage(String key)
    {
        return key.startsWith(PAGE);
    }

    /** What could not be opened has no key of its own, only the name it goes by. */
    public static String unopened(String name)
    {
        return key("NAME:", name.toLowerCase(Locale.ROOT));
    }

    /** One that is too long for a key goes by its hash. */
    private static String key(String kind, String value)
    {
        return kind + (kind.length() + value.length() <= KEY_LIMIT ? value : sha256().hashString(value, UTF_8).toString());
    }
}
