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

import java.util.Optional;

import static io.github.shiftinglabs.shifting.core.domain.Checks.checkText;
import static java.util.Objects.requireNonNull;

/**
 * One thing that work touches, as a person sees it: a chip on a task's page or in the history of a pull request.
 *
 * @param kind one of the kinds below; a page that does not know one shows it as a link, so it stays text
 * @param name what opens it again, such as {@code DEMO-7}, {@code owner/repo#12} or {@code task:…}
 * @param title plain text that other people may have written, blank when it has none
 * @param facts its state and counts in a few words, such as "In progress · 6 comments"; of one that could not be read, the reason
 * @param state {@code open}, {@code draft}, {@code merged} or {@code closed} of a pull request or an issue, else blank
 * @param address its web address, when it has one
 * @param workspaceId whose page shows it, for a task, a work item or an Epic
 */
public record WorkRef(String kind, String name, String title, String facts, String state, Optional<String> address, Optional<String> workspaceId)
{
    public static final String PAGE = "page";
    public static final String TICKET = "jira";
    public static final String ISSUE = "issue";
    public static final String PULL_REQUEST = "pull";
    public static final String TASK = "task";
    public static final String WORK_ITEM = "work";
    public static final String EPIC = "epic";
    public static final String SLACK = "slack";
    public static final String MAIL = "mail";
    /** Something of which only the name or the address is known. */
    public static final String LINK = "link";

    public WorkRef
    {
        checkText(kind, "kind");
        checkText(name, "name");
        requireNonNull(title, "title is null");
        requireNonNull(facts, "facts is null");
        requireNonNull(state, "state is null");
        requireNonNull(address, "address is null");
        requireNonNull(workspaceId, "workspaceId is null");
    }

    /** A thing of which only its name and title are known. */
    public static WorkRef of(String kind, String name, String title)
    {
        return new WorkRef(kind, name, title, "", "", Optional.empty(), Optional.empty());
    }
}
