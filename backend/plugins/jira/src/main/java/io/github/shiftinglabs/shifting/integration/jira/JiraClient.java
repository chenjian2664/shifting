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
package io.github.shiftinglabs.shifting.integration.jira;

import io.github.shiftinglabs.shifting.core.domain.JiraIssueSource;

import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.function.Consumer;
import java.util.function.Predicate;

/** Explicit remote operations and cache-only projections for Jira tickets. */
public interface JiraClient
        extends AutoCloseable
{
    void close();

    /** The boards whose name holds these words, asked for in Jira; a site can have hundreds. */
    List<JiraDtos.Board> findBoards(String connectionId, String cloudId, String words);

    /** The people whose name or email holds these words, asked for in Jira. */
    List<JiraDtos.Person> findPeople(String connectionId, String cloudId, String words);

    /** A board's sprints, or without one those of every board the account's own active sprints are on. The newest sprint comes first. */
    List<JiraDtos.Sprint> sprints(String connectionId, String cloudId, Optional<Long> boardId, boolean refresh);

    /** One page of a list, of the tickets that belong to {@code workspaceId} alone where it is given. */
    JiraDtos.IssuePage issues(String connectionId, String cloudId, JiraQuery query, Optional<String> workspaceId, boolean refresh, Optional<String> nextPageToken);

    JiraIssue issue(String connectionId, String cloudId, String issueId);

    Optional<JiraIssue> cachedIssue(String cloudId, String issueId);

    JiraIssue refreshIssue(String connectionId, String cloudId, String issueId);

    JiraIssue refreshIssueByKey(String connectionId, String cloudId, String key);

    JiraDtos.Detail detail(String connectionId, String cloudId, String issueId, boolean refresh);

    /** Reads a ticket with its comments again when it changed in Jira since this account last did. One request tells that. */
    void refreshChanged(String connectionId, String cloudId, String issueId);

    /** Live ticket values, without editing options or a refresh of the local catalog. */
    JiraDtos.TicketContent ticketContent(String connectionId, String cloudId, String issueId);

    /** One page of full comments and replies, newest first. */
    JiraDtos.CommentPage comments(String connectionId, String cloudId, String issueId, int startAt);

    /** Checks that the connected account can still read this file on the selected ticket. */
    JiraDtos.Attachment requireAttachment(String connectionId, String cloudId, String issueId, String attachmentId);

    JiraDtos.AttachmentContent attachment(String connectionId, String cloudId, String issueId, String attachmentId);

    List<JiraDtos.Choice> publicationTypes(String connectionId, String cloudId, String project);

    /** What the workflow of a project lets its tickets of this type be, or all of its tickets when it has no such type any more. */
    List<JiraDtos.Status> statuses(String connectionId, String cloudId, String project, String type);

    JiraIssueSource publishWorkItem(String connectionId, String cloudId, String project, String type, String title, String body);

    List<JiraDtos.LinkType> linkTypes(String connectionId, String cloudId);

    JiraDtos.Detail link(String connectionId, String cloudId, String issueId, String typeId, boolean outward, String key);

    JiraDtos.Detail update(String connectionId, String cloudId, String issueId, Instant expected, Map<String, Object> fields);

    JiraDtos.Detail transition(String connectionId, String cloudId, String issueId, Instant expected, String transitionId, Map<String, Object> fields);

    /** Checks the current workflow and expiring user authorization immediately before the transition write. */
    JiraDtos.Detail transition(String connectionId, String cloudId, String issueId, Instant expected, String transitionId, Map<String, Object> fields,
            Consumer<List<JiraDtos.Transition>> beforeWrite);

    JiraDtos.Detail move(String connectionId, String cloudId, String issueId, Instant expected, Optional<Long> sprintId);

    default JiraDtos.Detail comment(String connectionId, String cloudId, String issueId, String body, Map<String, String> mentions, String operationId, Optional<String> parentId)
    {
        return comment(connectionId, cloudId, issueId, body, mentions, operationId, parentId, () -> {});
    }

    JiraDtos.Detail comment(String connectionId, String cloudId, String issueId, String body, Map<String, String> mentions, String operationId, Optional<String> parentId,
            Runnable beforeWrite);

    JiraDtos.Detail editComment(String connectionId, String cloudId, String issueId, String commentId, String body, Map<String, String> mentions, String expectedUpdated);

    List<JiraIssue> cachedIssues();

    /** Snapshots from only this saved connection, even when another account has a newer copy. */
    List<JiraIssue> cachedIssues(String connectionId, String cloudId);

    /** Matching catalog snapshots across credentials, including previously saved connections. */
    List<JiraIssue> cachedIssues(Set<TicketId> tickets);

    record TicketId(String cloudId, String issueId) {}

    List<JiraIssue> searchableCachedIssues();

    /** The saved tickets with this key: one for each site that has such a project. */
    List<JiraIssue> cachedIssuesWithKey(String key);

    /**
     * The saved tickets that hold these parts in this order, in any case.
     *
     * @param wanted looks closer, since the parts need not stand in the ticket's own words, and before anything more is read of the ticket
     */
    List<JiraIssue> cachedIssuesHolding(List<String> parts, Predicate<JiraIssue> wanted);

    /** The projects of every ticket saved so far, such as DEMO; a name such as UTF-8 is no ticket. */
    Set<String> projects();

    /** The same for one site. */
    Set<String> projects(String connectionId, String cloudId);

    List<JiraIssue> attention();

    void refreshWatched();
}
