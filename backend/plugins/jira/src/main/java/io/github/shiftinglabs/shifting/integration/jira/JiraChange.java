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

import java.time.Instant;
import java.util.Optional;

import static io.github.shiftinglabs.shifting.core.domain.Checks.checkText;
import static java.util.Objects.requireNonNull;

/**
 * One thing that happened on a ticket, as Jira's own history and comments tell it.
 *
 * @param field the changed field as the site names it; empty for a comment
 * @param from what the field held; empty when it held nothing, or when it is too long to show
 * @param to what it holds since, and for a sprint only what was added
 * @param text the opening words of a comment
 */
public record JiraChange(String id, Kind kind, Instant at, Optional<JiraDtos.Person> actor, Optional<String> field, Optional<String> from, Optional<String> to,
        Optional<String> text)
{
    public enum Kind
    {
        COMMENT,
        STATUS,
        PRIORITY,
        ASSIGNEE,
        SPRINT,
        DUE,
        POINTS,
        OTHER
    }

    public JiraChange
    {
        checkText(id, "id");
        requireNonNull(kind, "kind is null");
        requireNonNull(at, "at is null");
        requireNonNull(actor, "actor is null");
        requireNonNull(field, "field is null");
        requireNonNull(from, "from is null");
        requireNonNull(to, "to is null");
        requireNonNull(text, "text is null");
    }
}
