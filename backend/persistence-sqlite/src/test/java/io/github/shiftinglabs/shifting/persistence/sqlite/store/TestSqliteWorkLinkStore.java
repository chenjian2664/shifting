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

import io.github.shiftinglabs.shifting.core.domain.WorkLink;
import jakarta.persistence.EntityManager;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;

import java.time.Instant;
import java.util.Optional;

import static io.github.shiftinglabs.shifting.core.domain.WorkLink.Kind.CAME_FROM;
import static io.github.shiftinglabs.shifting.core.domain.WorkLink.Kind.READ_COMMENTS;
import static io.github.shiftinglabs.shifting.core.domain.WorkLink.Kind.WORKS_ON;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.tuple;

class TestSqliteWorkLinkStore
        extends AbstractTestTransactionalSqliteStore
{
    private static final Instant NOW = Instant.parse("2026-12-23T09:00:00Z");
    private static final String TASK = WorkLink.task("5f1c");
    private static final String PULL = WorkLink.pullRequest(42, 7);

    @Autowired
    private SqliteWorkLinkStore links;

    @Autowired
    private EntityManager entities;

    @Test
    void savesAFactOnceAndReadsItFromBothEnds()
    {
        WorkLink ticket = new WorkLink(TASK, CAME_FROM, WorkLink.jira("cloud", "10042"), "ws", NOW, "DEMO-7 Uploads fail", Optional.of("https://demo.atlassian.net/browse/DEMO-7"));
        WorkLink pull = new WorkLink(TASK, WORKS_ON, PULL, "ws", NOW.plusSeconds(60), "owner/repo#7 Raise the limit", Optional.empty());
        links.save(pull);
        links.save(ticket);
        // Seen again later under another title, it stays as it was first saved.
        links.save(new WorkLink(TASK, WORKS_ON, PULL, "ws", NOW.plusSeconds(600), "renamed/repo#7 Raise the upload limit", Optional.empty()));
        links.save(new WorkLink(WorkLink.task("77ab"), CAME_FROM, PULL, "ws", NOW.plusSeconds(900), "owner/repo#7 Raise the limit", Optional.empty()));
        entities.flush();
        // What a later version saved for the same two things.
        entities.createNativeQuery("INSERT INTO work_link (id, from_item, kind, to_item, workspace_id, saved_at, title) SELECT id || ' later', from_item, 'READ_LATER', to_item, "
                + "workspace_id, saved_at, title FROM work_link").executeUpdate();
        entities.clear();

        assertThat(links.from(TASK)).containsExactly(ticket, pull);
        assertThat(links.to(PULL)).extracting(WorkLink::from, WorkLink::kind).containsExactly(
                tuple(TASK, WORKS_ON), tuple(WorkLink.task("77ab"), CAME_FROM));
        assertThat(links.from(PULL)).isEmpty();
    }

    @Test
    void aFactThatComesTrueAgainGetsItsNewTime()
    {
        for (int minute = 0; minute < 3; minute++) {
            WorkLink read = new WorkLink(TASK, READ_COMMENTS, WorkLink.jira("cloud", "10042"), "ws", NOW.plusSeconds(60 * minute), "DEMO-7 Uploads fail", Optional.empty());
            links.renew(read);
            entities.flush();
            entities.clear();
            assertThat(links.from(TASK)).containsExactly(read);
        }
    }
}
