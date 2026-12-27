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

import com.google.common.collect.ImmutableList;
import org.junit.jupiter.api.Test;

import java.time.Instant;

import static org.assertj.core.api.Assertions.assertThat;

class TestPrReviewState
{
    private static final Instant NOW = Instant.parse("2026-08-20T10:00:00Z");

    @Test
    void namesWhoApprovesByTheirLatestVerdictTheOldestApprovalFirst()
    {
        assertThat(PrReviewState.approvers(ImmutableList.of(
                review("sam", "APPROVED", 5),
                // A comment after an approval takes nothing back.
                review("maya", "APPROVED", 2), review("maya", "COMMENTED", 9), review("maya", "PENDING", 10),
                // Approved again after a push: the approval that stands is the later one.
                review("lee", "APPROVED", 1), review("lee", "DISMISSED", 3), review("lee", "APPROVED", 7),
                review("kim", "APPROVED", 1), review("Kim", "CHANGES_REQUESTED", 4),
                review("ana", "APPROVED", 1), review("ana", "DISMISSED", 6),
                review("bo", "COMMENTED", 1))))
                .containsExactly("maya", "sam", "lee");
        assertThat(PrReviewState.approvers(ImmutableList.of())).isEmpty();
    }

    @Test
    void anApprovalWithoutATimeComesFirst()
    {
        assertThat(PrReviewState.approvers(ImmutableList.of(review("sam", "APPROVED", 1), new PrReviewState(null, "maya", null, false, "APPROVED", null, null, null, null))))
                .containsExactly("maya", "sam");
    }

    private static PrReviewState review(String login, String state, int minutes)
    {
        return new PrReviewState(null, login, null, false, state, NOW.plusSeconds(60L * minutes), null, null, null);
    }
}
