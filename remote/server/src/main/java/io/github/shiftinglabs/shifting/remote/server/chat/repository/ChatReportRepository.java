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

import io.github.shiftinglabs.shifting.remote.server.chat.entity.ChatReportEntity;
import org.springframework.data.domain.Limit;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;

import java.util.List;
import java.util.Optional;

/** Those without a verdict wait for an admin. */
public interface ChatReportRepository
        extends JpaRepository<ChatReportEntity, String>
{
    Optional<ChatReportEntity> findByMessageIdAndVerdictNull(String messageId);

    Optional<ChatReportEntity> findByAboutIdAndMessageIdNullAndVerdictNull(String aboutId);

    List<ChatReportEntity> findByAboutId(String aboutId);

    List<ChatReportEntity> findByAboutIdNotAndVerdictNullOrderByReportedAtDesc(String adminId, Limit most);

    /** Suspending someone may close many reports at the same instant. Keep just the newest suspension for them. */
    @Query("SELECT r FROM ChatReportEntity r WHERE r.aboutId <> :adminId AND r.verdict IS NOT NULL AND (r.verdict <> SUSPEND OR NOT EXISTS " +
            "(SELECT 1 FROM ChatReportEntity n WHERE n.aboutId = r.aboutId AND n.verdict = SUSPEND " +
            "AND (n.judgedAt > r.judgedAt OR n.judgedAt = r.judgedAt AND n.id > r.id))) ORDER BY r.judgedAt DESC, r.id DESC")
    List<ChatReportEntity> recent(String adminId, Limit most);

    /** The newest decision per suspended person, only if it follows the cursor. A newer one on an earlier page counts too. */
    @Query("SELECT r FROM ChatReportEntity r JOIN AccountEntity a ON a.id = r.aboutId WHERE a.suspendedAt IS NOT NULL AND r.aboutId <> :adminId " +
            "AND (r.judgedAt < :at OR r.judgedAt = :at AND r.id < :after) AND NOT EXISTS " +
            "(SELECT 1 FROM ChatReportEntity n WHERE n.aboutId = r.aboutId AND (n.judgedAt > r.judgedAt OR n.judgedAt = r.judgedAt AND n.id > r.id)) " +
            "ORDER BY r.judgedAt DESC, r.id DESC")
    Page<ChatReportEntity> suspended(String adminId, long at, String after, Pageable page);

    List<ChatReportEntity> findByJudgedAtLessThan(long before);

    @Query("SELECT r FROM ChatReportEntity r JOIN r.by b WHERE b.accountId = :accountId ORDER BY b.at DESC")
    List<ChatReportEntity> reportedBy(String accountId);

    @Query("SELECT COUNT(r) FROM ChatReportEntity r JOIN r.by b WHERE b.accountId = :accountId AND b.at > :after")
    long countReportedBy(String accountId, long after);

    @Query("SELECT DISTINCT r FROM ChatReportEntity r JOIN r.lines l WHERE l.fromId = :accountId")
    List<ChatReportEntity> quoting(String accountId);
}
