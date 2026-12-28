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
package io.github.shiftinglabs.shifting.persistence.sqlite.store;

import com.google.common.collect.ImmutableList;
import io.github.shiftinglabs.shifting.core.backport.EarlyBackport;
import io.github.shiftinglabs.shifting.core.backport.EarlyBackport.Ask;
import io.github.shiftinglabs.shifting.core.backport.EarlyBackport.Asked;
import io.github.shiftinglabs.shifting.core.backport.EarlyBackport.Cause;
import io.github.shiftinglabs.shifting.core.backport.EarlyBackport.Check;
import io.github.shiftinglabs.shifting.core.backport.EarlyBackport.State;
import jakarta.persistence.EntityManager;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;

import java.time.Instant;
import java.util.Optional;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class TestSqliteEarlyBackportStore
        extends AbstractTestTransactionalSqliteStore
{
    private static final Instant NOW = Instant.EPOCH;

    @Autowired
    private SqliteEarlyBackportStore store;

    @Autowired
    private EntityManager entities;

    @Autowired
    private SqliteWorkspacePurge purge;

    @Test
    void keepsWhatWasFoundAndAskedAcrossReads()
    {
        String head = "a".repeat(40);
        EarlyBackport fresh = new EarlyBackport("early", "public", "owner/project", 7, Optional.empty(), "fork", "task", head, false, Optional.empty(), Optional.empty(),
                State.ACTIVE, Optional.empty(), 0, NOW, NOW);
        EarlyBackport created = store.createOrGet(fresh);
        EarlyBackport found = store.save(created.checked(new Check(head,
                ImmutableList.of(new Cause("c1", "Reader(Path)", "Removed", ImmutableList.of("Tenant.java"), Ask.KEEP_BESIDE)), 2, NOW), NOW));
        EarlyBackport asked = store.save(found.asked(new Asked(head, ImmutableList.of(Ask.KEEP_BESIDE.about("Reader(Path)")), NOW), "development", NOW));
        entities.flush();
        entities.clear();

        assertThat(store.find("early")).contains(asked);
        assertThat(store.list()).containsExactly(asked);
        assertThat(asked.asked().orElseThrow().lines()).containsExactly("Keep the old Reader(Path) beside the new one");
        assertThatThrownBy(() -> store.save(found)).isInstanceOf(IllegalStateException.class);
        assertThat(store.holdsDraft("task")).isTrue();
        assertThat(store.withoutLinks("task", "owner/project#7")).isEqualTo("`owner/project#7`");
        assertThat(store.withoutLinks("another", "owner/project#7")).isEqualTo("owner/project#7");

        assertThat(purge.hasActiveWorkflows("fork")).isTrue();
        store.save(asked.stopped(Optional.empty(), NOW));
        assertThat(purge.hasActiveWorkflows("fork")).isFalse();
    }
}
