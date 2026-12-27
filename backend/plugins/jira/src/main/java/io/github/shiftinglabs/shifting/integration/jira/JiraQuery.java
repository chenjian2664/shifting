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

import com.google.common.collect.ImmutableList;

import java.util.List;
import java.util.Optional;

import static com.google.common.base.Preconditions.checkArgument;
import static java.util.Objects.requireNonNull;

/**
 * Which tickets a list shows. With neither {@code mine}, people nor a team they are everyone's.
 *
 * @param sprintIds these sprints alone, whatever {@code sprints} says
 * @param mine tickets assigned to the account, or that name it as a co-assignee where the site has such a field
 * @param people account ids of the assignees
 * @param team an Atlassian team whose members are the assignees
 * @param completed only finished tickets, the last one finished first
 */
public record JiraQuery(Optional<Long> boardId, List<Long> sprintIds, Sprints sprints, boolean mine, List<String> people, Optional<String> team, boolean completed)
{
    public enum Sprints
    {
        /** In a sprint that was started and is not complete, on any board. */
        ACTIVE,
        /** Open, and in no active sprint. */
        BACKLOG,
        ANY
    }

    /** Everyone's tickets, wherever they are. */
    public static final JiraQuery EVERYTHING = new JiraQuery(Optional.empty(), ImmutableList.of(), Sprints.ANY, false, ImmutableList.of(), Optional.empty(), false);

    /** The account's own tickets, wherever they are. */
    public static final JiraQuery ALL_MINE = new JiraQuery(Optional.empty(), ImmutableList.of(), Sprints.ANY, true, ImmutableList.of(), Optional.empty(), false);

    public JiraQuery
    {
        requireNonNull(sprints, "sprints is null");
        checkArgument(boardId.map(id -> id > 0).orElse(true), "Invalid board id");
        sprintIds = ImmutableList.copyOf(sprintIds);
        checkArgument(sprintIds.stream().allMatch(id -> id > 0) && sprintIds.size() <= 50, "Invalid sprint ids");
        people = ImmutableList.copyOf(people);
        // Both go into the text of a search, so nothing but an id gets through.
        checkArgument(people.size() <= 100 && people.stream().allMatch(id -> id.matches("[A-Za-z0-9:_-]{1,128}")), "Invalid account id");
        checkArgument(team.map(id -> id.matches("[A-Za-z0-9:_-]{1,128}")).orElse(true), "Invalid team id");
    }
}
