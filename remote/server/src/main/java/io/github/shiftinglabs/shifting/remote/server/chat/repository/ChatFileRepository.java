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
import io.github.shiftinglabs.shifting.remote.server.entity.AccountEntity;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;

import java.util.Collection;
import java.util.List;
import java.util.Optional;

public interface ChatFileRepository
        extends JpaRepository<ChatFileEntity, String>
{
    /** Each piece needs a fresh membership check. Only the sender can read a preview that isn't a picture in the message, including a sealed one. */
    @Query("SELECT f.id FROM ChatFileEntity f WHERE f.id = :id AND (:small = false OR f.smallSize > 0) AND (f.accountId = :viewerId OR " +
            "((:small = false OR f.width IS NOT NULL) AND EXISTS (SELECT 1 FROM ChatMessageEntity m JOIN ChatMemberEntity s ON s.id = CONCAT(m.conversationId, ':', :viewerId) " +
            "WHERE m.id = f.messageId AND m.withheld = false AND m.deleted = false)))")
    Optional<String> readable(String id, String viewerId, boolean small);

    String IN_MESSAGE = " FROM ChatFileEntity f JOIN ChatMessageEntity m ON m.id = f.messageId";
    String PAGE = "SELECT f AS file, m.number AS number, m.sentAt AS sentAt, m.thread AS thread, starter.number AS firstNumber, author AS sender" + IN_MESSAGE +
            " LEFT JOIN ChatMessageEntity starter ON starter.id = m.thread LEFT JOIN AccountEntity author ON author.id = m.fromId";

    /** The pictures or other files someone sees outside their messages, excluding blocked senders and messages they reported. */
    String SEEN = " WHERE f.conversationId IN :conversationIds " +
            "AND (m.withheld = false OR m.fromId = :viewerId) AND (:pictures = true AND f.width IS NOT NULL OR :pictures = false AND f.width IS NULL) " +
            "AND m.fromId NOT IN (SELECT a.id FROM AccountEntity a JOIN ChatBlockEntity b ON b.githubId = a.githubId WHERE b.blockerId = :viewerId) " +
            "AND NOT EXISTS (SELECT 1 FROM ChatReportEntity r JOIN r.by b WHERE r.messageId = m.id AND b.accountId = :viewerId)";

    @Query(PAGE + SEEN + " ORDER BY m.sentAt DESC, m.number DESC, f.place DESC, f.id")
    List<InMessage> seen(Collection<String> conversationIds, String viewerId, boolean pictures, Pageable page);

    @Query("SELECT COUNT(f)" + IN_MESSAGE + SEEN)
    int countSeen(Collection<String> conversationIds, String viewerId, boolean pictures);

    /** What someone sent, the largest first. */
    @Query(PAGE + " WHERE f.accountId = :accountId ORDER BY f.size DESC, m.sentAt DESC, f.id")
    List<InMessage> sentBy(String accountId, Pageable page);

    record InMessage(ChatFileEntity file, long number, long sentAt, String thread, Long firstNumber, AccountEntity sender) {}

    /** The current names of the conversations on one page of sent files, only while the sender is still in them. */
    @Query("SELECT c.id AS conversationId, COALESCE(g.name, a.githubLogin) AS name FROM ChatConversationEntity c " +
            "JOIN ChatMemberEntity s ON s.id = CONCAT(c.id, ':', :accountId) LEFT JOIN ChatGroupEntity g ON g.id = c.groupId " +
            "LEFT JOIN ChatMemberEntity peer ON c.groupId IS NULL AND peer.conversationId = c.id AND peer.accountId <> :accountId " +
            "LEFT JOIN AccountEntity a ON a.id = peer.accountId WHERE c.id IN :conversationIds AND (g.name IS NOT NULL OR a.githubId IS NOT NULL)")
    List<Destination> destinations(String accountId, Collection<String> conversationIds);

    record Destination(String conversationId, String name) {}

    int countByAccountId(String accountId);

    int countByAccountIdAndMessageIdNotNull(String accountId);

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
