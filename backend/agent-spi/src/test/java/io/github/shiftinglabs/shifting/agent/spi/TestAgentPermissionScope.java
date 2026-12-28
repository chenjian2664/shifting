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

import com.google.common.collect.ImmutableList;
import com.google.common.collect.ImmutableMap;
import org.junit.jupiter.api.Test;

import java.nio.file.Path;

import static org.assertj.core.api.Assertions.assertThat;

class TestAgentPermissionScope
{
    @Test
    void protectedDevelopmentCannotUseDirectRemoteCommands()
    {
        var scope = new AgentPermissionScope(AgentPermissionPolicy.AUTO, SessionAccess.FULL, false, true);
        assertThat(scope.githubCommands()).isFalse();
        assertThat(scope.remoteReads()).isFalse();
        // Settings are off until Shifting turns them on.
        assertThat(scope.network()).isFalse();
        assertThat(scope.withNetwork(true).network()).isTrue();
    }

    @Test
    void oneSideOfAnEarlyBackportGetsNoLoginAndNoLookAtTheOther()
    {
        var scope = new AgentPermissionScope(AgentPermissionPolicy.AUTO, SessionAccess.FULL, false, true)
                .withHostClosed(true).withClosedFolders(ImmutableList.of(Path.of("/managed/fork")));
        assertThat(scope.deniedCommands()).contains("git push", "gh", "glab");
        assertThat(scope.deniedReads(ImmutableMap.of())).contains("/managed/fork", "~/.config/gh", "~/.ssh", "~/.config/glab-cli");
    }

    private static final String DEVELOPMENT_POLICY = AgentCommandPolicy.instructions(new AgentPermissionScope(AgentPermissionPolicy.AUTO, SessionAccess.FULL, false));
    private static final String REVIEW_POLICY = AgentCommandPolicy.instructions(new AgentPermissionScope(AgentPermissionPolicy.AUTO, SessionAccess.FULL, true));

    @Test
    void noSessionMergesByItself()
    {
        for (AgentPermissionPolicy policy : AgentPermissionPolicy.values()) {
            for (SessionAccess access : SessionAccess.values()) {
                for (int kind = 0; kind < 4; kind++) {
                    AgentPermissionScope scope = new AgentPermissionScope(policy, access, (kind & 1) == 1, (kind & 2) == 2);
                    assertThat(scope.deniedCommands()).as(scope.toString()).contains("gh pr merge", "glab mr merge").doesNotHaveDuplicates();
                }
            }
        }
        assertThat(DEVELOPMENT_POLICY).contains("You cannot merge", "Block every merge");
    }

    @Test
    void derivesCommandAccessForEveryTaskScope()
    {
        assertScope(AgentPermissionPolicy.AUTO, SessionAccess.FULL, false, true, true, false, false);
        assertScope(AgentPermissionPolicy.AUTO, SessionAccess.FULL, true, false, true, true, false);

        for (SessionAccess access : new SessionAccess[] {SessionAccess.READ_ONLY, SessionAccess.TEXT_ONLY}) {
            for (boolean review : new boolean[] {false, true}) {
                assertScope(AgentPermissionPolicy.AUTO, access, review, false, false, false, false);
            }
        }
        for (AgentPermissionPolicy policy : new AgentPermissionPolicy[] {AgentPermissionPolicy.CI_AUTOFIX, AgentPermissionPolicy.CHERRY_PICK}) {
            for (SessionAccess access : SessionAccess.values()) {
                for (boolean review : new boolean[] {false, true}) {
                    assertScope(policy, access, review, false, false, false, true);
                }
            }
        }
    }

    private static void assertScope(
            AgentPermissionPolicy policy,
            SessionAccess access,
            boolean review,
            boolean githubCommands,
            boolean remoteReads,
            boolean reviewReads,
            boolean unattended)
    {
        AgentPermissionScope scope = new AgentPermissionScope(policy, access, review);
        assertThat(scope.githubCommands()).as("GitHub commands for %s / %s / review=%s", policy, access, review).isEqualTo(githubCommands);
        assertThat(scope.remoteReads()).as("remote reads for %s / %s / review=%s", policy, access, review).isEqualTo(remoteReads);
        assertThat(scope.reviewReads()).as("review reads for %s / %s / review=%s", policy, access, review).isEqualTo(reviewReads);
        assertThat(scope.unattended()).as("unattended for %s / %s / review=%s", policy, access, review).isEqualTo(unattended);
        if (policy == AgentPermissionPolicy.CI_AUTOFIX) {
            assertThat(AgentCommandPolicy.instructions(scope)).contains("Never push", "Do not read or expose", "GitHub or GitLab credentials");
        }
        else {
            assertThat(AgentCommandPolicy.instructions(scope))
                    .as("command guidance for %s / %s / review=%s", policy, access, review)
                    .isEqualTo(reviewReads ? REVIEW_POLICY : githubCommands ? DEVELOPMENT_POLICY : "");
        }
    }
}
