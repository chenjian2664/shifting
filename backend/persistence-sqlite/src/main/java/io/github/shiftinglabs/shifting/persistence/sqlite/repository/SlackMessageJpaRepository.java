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
package io.github.shiftinglabs.shifting.persistence.sqlite.repository;

import io.github.shiftinglabs.shifting.persistence.sqlite.entity.SlackMessageEntity;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;

import java.time.Instant;
import java.util.List;
import java.util.Optional;

public interface SlackMessageJpaRepository
        extends JpaRepository<SlackMessageEntity, String>
{
    List<SlackMessageEntity> findByFirstSeenGreaterThanEqualOrderByFirstSeenAscTsAsc(Instant since);

    /** A channel's name begins with "#", and that of a direct message does not. One that has only its id for a name may be either. */
    @Query("SELECT m FROM SlackMessageEntity m WHERE m.channelName LIKE '#%' AND m.channelName <> CONCAT('#', m.channelId) AND LOWER(m.text) LIKE :holds ESCAPE '\\'"
            + " ORDER BY m.firstSeen DESC, m.ts DESC")
    List<SlackMessageEntity> findInChannelsHolding(String holds, Pageable pageable);

    void deleteByFirstSeenBefore(Instant before);

    void deleteByServerId(String serverId);

    Optional<SlackMessageEntity> findFirstByChannelIdOrderByFirstSeenAscTsAsc(String channelId);
}
