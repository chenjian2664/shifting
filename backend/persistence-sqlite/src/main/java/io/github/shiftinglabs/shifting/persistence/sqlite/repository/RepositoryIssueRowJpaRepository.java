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

import io.github.shiftinglabs.shifting.persistence.sqlite.entity.RepositoryIssueEntity;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.domain.Sort;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.util.Collection;
import java.util.List;
import java.util.Optional;

public interface RepositoryIssueRowJpaRepository
        extends JpaRepository<RepositoryIssueEntity, String>
{
    Page<RepositoryIssueEntity> findByRepositoryId(long repositoryId, Pageable pageable);

    Page<RepositoryIssueEntity> findByRepositoryIdIn(Collection<Long> repositoryIds, Pageable pageable);

    /** The issues whose lower-case title holds the text and whose number starts with the digits; either may be empty. */
    @Query("select issue from RepositoryIssueEntity issue where issue.repositoryId in :repositoryIds and (:title = '' or locate(:title, lower(issue.title)) > 0)"
            + " and (:number = '' or cast(issue.number as String) like concat(:number, '%'))")
    List<RepositoryIssueEntity> findMatching(@Param("repositoryIds") Collection<Long> repositoryIds, @Param("title") String title, @Param("number") String number, Sort sort);

    @Query("select issue from RepositoryIssueEntity issue where lower(issue.title) like :holds escape '\\' or lower(issue.body) like :holds escape '\\'"
            + " order by issue.updatedAt desc, issue.id desc")
    List<RepositoryIssueEntity> findHolding(@Param("holds") String holds, Pageable pageable);

    Optional<RepositoryIssueEntity> findByRepositoryIdAndNumber(long repositoryId, int number);

    boolean existsByRepositoryIdAndConfidentialIsNullAndHtmlUrlContaining(long repositoryId, String part);

    @Query("select issue.remoteId from RepositoryIssueEntity issue where issue.repositoryId = :repositoryId")
    List<Long> findIdsByRepositoryId(@Param("repositoryId") long repositoryId);

    @Query("select issue.repositoryId as repositoryId, issue.number as number from RepositoryIssueEntity issue where lower(issue.author) = lower(:author)")
    List<IssueNumber> findNumbersByAuthor(@Param("author") String author);

    record IssueNumber(long repositoryId, int number) {}
}
