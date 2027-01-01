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
package io.github.shiftinglabs.shifting.remote.server.chat.repository;

import io.github.shiftinglabs.shifting.remote.server.chat.entity.ChatFileEntity;
import io.github.shiftinglabs.shifting.remote.server.chat.entity.ChatMessageEntity;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;

import java.util.Collection;
import java.util.List;

public interface ChatFileRepository
        extends JpaRepository<ChatFileEntity, String>
{
    /** The pictures or other files someone sees outside their messages, excluding blocked senders and messages they reported. */
    String SEEN = " FROM ChatFileEntity f JOIN ChatMessageEntity m ON m.id = f.messageId WHERE f.conversationId IN :conversationIds " +
            "AND (m.withheld = false OR m.fromId = :viewerId) AND (:pictures = true AND f.width IS NOT NULL OR :pictures = false AND f.width IS NULL) " +
            "AND m.fromId NOT IN (SELECT a.id FROM AccountEntity a JOIN ChatBlockEntity b ON b.githubId = a.githubId WHERE b.blockerId = :viewerId) " +
            "AND NOT EXISTS (SELECT 1 FROM ChatReportEntity r JOIN r.by b WHERE r.messageId = m.id AND b.accountId = :viewerId)";

    @Query("SELECT f AS file, m AS message" + SEEN + " ORDER BY m.sentAt DESC, m.number DESC, f.place DESC")
    List<InMessage> seen(Collection<String> conversationIds, String viewerId, boolean pictures, Pageable page);

    @Query("SELECT COUNT(f)" + SEEN)
    int countSeen(Collection<String> conversationIds, String viewerId, boolean pictures);

    /** What someone sent, the largest first. */
    @Query("SELECT f AS file, m AS message FROM ChatFileEntity f JOIN ChatMessageEntity m ON m.id = f.messageId WHERE f.accountId = :accountId " +
            "ORDER BY f.size DESC, m.sentAt DESC, f.id")
    List<InMessage> sentBy(String accountId, Pageable page);

    int countByAccountId(String accountId);

    int countByAccountIdAndMessageIdNotNull(String accountId);

    record InMessage(ChatFileEntity file, ChatMessageEntity message) {}

    /** The bytes someone's files take. */
    @Query("SELECT COALESCE(SUM(f.size + f.smallSize), 0) FROM ChatFileEntity f WHERE f.accountId = :accountId")
    long used(String accountId);

    @Query("SELECT f.id FROM ChatFileEntity f")
    List<String> ids();

    int countByMessageId(String messageId);

    List<ChatFileEntity> findByMessageIdInOrderByPlace(Collection<String> messageIds);

    List<ChatFileEntity> findByConversationIdIn(Collection<String> conversationIds);

    List<ChatFileEntity> findByAccountId(String accountId);

    List<ChatFileEntity> findByMessageIdNullAndStartedAtLessThan(long before);
}
