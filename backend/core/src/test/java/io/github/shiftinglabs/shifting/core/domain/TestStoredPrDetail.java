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
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

import java.time.Instant;
import java.util.Optional;
import java.util.stream.Stream;

import static org.assertj.core.api.Assertions.assertThat;

class TestStoredPrDetail
{
    @ParameterizedTest
    @CsvSource(delimiter = '|', value = {
            "commented | false",
            "auto_squash_enabled commented | true",
            "auto_merge_enabled auto_merge_disabled | false",
            "auto_merge_enabled added_to_merge_queue | true",
            "added_to_merge_queue removed_from_merge_queue committed | false",
            "removed_from_merge_queue auto_rebase_enabled | true",
            "auto_merge_enabled convert_to_draft | false"})
    void tellsWhetherTheHostWillMergeItWithoutAnotherClick(String events, boolean merges)
    {
        PrRawDetail raw = new PrRawDetail(null, null, "open", "me", null, null, null, null, "", ImmutableList.of(), null, ImmutableList.of(), null, false, true, "clean", 1, 0, 1,
                0, ImmutableList.of(), null, "fix", "main", null);
        StoredPrDetail detail = new StoredPrDetail(raw, ImmutableList.of(),
                Stream.of(events.split(" ")).map(event -> new PrTimelineEvent(1L, event, "me", Instant.EPOCH, "", Optional.empty())).toList(),
                ImmutableList.of(), ImmutableList.of(), true);
        assertThat(detail.mayMergeByItself()).isEqualTo(merges);
        assertThat(StoredPrDetail.unread(raw).mayMergeByItself()).isTrue();
    }
}
