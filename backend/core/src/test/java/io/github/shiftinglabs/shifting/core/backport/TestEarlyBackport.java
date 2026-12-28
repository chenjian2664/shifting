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
package io.github.shiftinglabs.shifting.core.backport;

import org.junit.jupiter.api.Test;

import java.time.Instant;
import java.util.Optional;

import static org.assertj.core.api.Assertions.assertThat;

class TestEarlyBackport
{
    private static final Instant NOW = Instant.EPOCH;

    @Test
    void whatTheForkPublishesLinksNowhereIntoTheOtherRepository()
    {
        EarlyBackport backport = backport();
        assertThat(backport.withoutLinks("Backport of owner/project#7, see https://github.com/Owner/Project/pull/7/files#diff-1."))
                .isEqualTo("Backport of `owner/project#7`, see `owner/project#7`");
        assertThat(backport.withoutLinks("https://gitlab.com/owner/project/-/merge_requests/7 and owner/project!7")).isEqualTo("`owner/project#7` and `owner/project#7`");
        // What makes no link there, or belongs to another repository, stays as it is.
        String own = "`owner/project#7` in company/owner/project#7, owner/project-internal#61 and #12";
        assertThat(backport.withoutLinks(own)).isEqualTo(own);
    }

    @Test
    void theCopyWaitsAsADraftUntilItHasWhatLanded()
    {
        EarlyBackport backport = backport();
        assertThat(backport.holdsDraft()).isTrue();
        assertThat(backport.copied("b".repeat(40), false, NOW).holdsDraft()).isTrue();
        assertThat(backport.copied("b".repeat(40), true, NOW).holdsDraft()).isFalse();
        assertThat(backport.stopped(Optional.empty(), NOW).holdsDraft()).isFalse();
    }

    private static EarlyBackport backport()
    {
        return new EarlyBackport("early", "public", "owner/project", 7, Optional.empty(), "fork", "task", "a".repeat(40), false, Optional.empty(), Optional.empty(),
                EarlyBackport.State.ACTIVE, Optional.empty(), 0, NOW, NOW);
    }
}
