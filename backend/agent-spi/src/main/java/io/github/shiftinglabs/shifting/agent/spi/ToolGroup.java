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
package io.github.shiftinglabs.shifting.agent.spi;

import java.util.function.Predicate;

import static java.util.Objects.requireNonNull;

/**
 * Shifting's tools by feature, in the order an agent reads them, each with the sessions that get it. Nothing else decides who gets a
 * feature's tools; a session with restricted access gets none.
 */
public enum ToolGroup
{
    WORK_ITEMS(ToolGroup::ownWork),
    PULL_REQUEST_CHECKS(ToolGroup::checks),
    LOCAL_COMMENTS(_ -> true),
    MEMORY(_ -> true),
    LOOK_UP(ToolGroup::ownWork),
    DEVELOPMENT(ToolGroup::ownWork),
    RELATED_WORK(ToolGroup::ownWork),
    EARLY_BACKPORT(ToolGroup::ownWork),
    BROWSER(ToolGroup::writesAsTheUser),
    JIRA(ToolGroup::writesAsTheUser),
    MAIL(ToolGroup::writesAsTheUser),
    STEPS(ToolGroup::writesAsTheUser),
    REPLACEMENT(ToolGroup::writesAsTheUser),
    PULL_REQUEST(ToolGroup::writesAsTheUser);

    private final Predicate<AgentPermissionScope> sessions;

    ToolGroup(Predicate<AgentPermissionScope> sessions)
    {
        this.sessions = requireNonNull(sessions, "sessions is null");
    }

    public boolean offeredTo(AgentPermissionScope scope)
    {
        return !scope.access().restricted() && sessions.test(scope);
    }

    /** A review stays within the code under review. */
    private static boolean ownWork(AgentPermissionScope scope)
    {
        return !scope.review();
    }

    /** Only the user's own attended development task may write through its connected accounts. */
    private static boolean writesAsTheUser(AgentPermissionScope scope)
    {
        return !scope.review() && scope.policy() == AgentPermissionPolicy.AUTO;
    }

    /** Only a turn that may read remotes, or whose publication Shifting owns, needs its pull request's CI; checking costs a lookup. */
    private static boolean checks(AgentPermissionScope scope)
    {
        return scope.policy() == AgentPermissionPolicy.CI_AUTOFIX || scope.githubCommands() || scope.publicationProtected() && !scope.review();
    }
}
