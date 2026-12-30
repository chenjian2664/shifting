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

import io.github.shiftinglabs.shifting.core.domain.PrActivitySummary;
import io.github.shiftinglabs.shifting.core.domain.PullRequestSize;
import io.github.shiftinglabs.shifting.persistence.sqlite.entity.PullRequestEntity;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.Set;

public interface PullRequestJpaRepository
        extends JpaRepository<PullRequestEntity, Long>
{
    String WATCHED = "EXISTS (SELECT w.id FROM WorkspaceEntity w WHERE w.watched = true AND LOWER(e.repo) = LOWER(CONCAT(w.monitoredOwner, CONCAT('/', w.monitoredRepo))))";
    /** A GitHub repository's requests show while it is public or watched. One that the user follows shows by itself; GitLab has no such rule. */
    String SHOWN = "(e.hostingRepository.visibility = 'PUBLIC' OR e.monitoredAt IS NOT NULL OR " + WATCHED
            + " OR e.hostingRepository.instance.provider <> io.github.shiftinglabs.shifting.core.hosting.HostingProvider.GITHUB)";
    String DASHBOARD = "(e.dashboardVisible = true OR e.monitoredAt IS NOT NULL OR " + WATCHED + ") AND " + SHOWN;
    String WORKSPACE_REQUESTS = " FROM HostingPullRequestSnapshotEntity s JOIN s.request e WHERE s.account.id = :accountId"
            + " AND e.hostingRepository.id = :repositoryId AND s.credentialScope = :scope"
            + " AND (:search = '' OR locate(:search, LOWER(e.title)) > 0 OR CAST(e.number AS String) = :number)";

    @Query("SELECT e FROM PullRequestEntity e WHERE (e.dashboardVisible = true OR e.origin IN ('AUTHORED', 'REVIEW_REQUESTED') "
            + "OR e.monitoredAt IS NOT NULL OR e.reviewRequestedAt IS NOT NULL "
            + "OR EXISTS (SELECT v.prId FROM PrViewStateEntity v WHERE v.prId = e.id AND v.reviewedAt IS NOT NULL) OR " + WATCHED + ") AND " + SHOWN + " "
            + "ORDER BY e.updatedAt DESC, e.id DESC")
    List<PullRequestEntity> findAttentionCandidates();

    @Query("SELECT e FROM PullRequestEntity e WHERE e.dashboardVisible = true AND " + SHOWN + " ORDER BY e.updatedAt DESC, e.id DESC")
    List<PullRequestEntity> findDashboardVisible();

    @Query("SELECT e.id FROM PullRequestEntity e WHERE :accountId MEMBER OF e.dashboardAccounts")
    Set<Long> findDashboardVisibleIds(@Param("accountId") long accountId);

    @Modifying
    @Query("UPDATE PullRequestEntity e SET e.dashboardVisible = false WHERE e.dashboardVisible = true AND e.dashboardAccounts IS EMPTY")
    void clearUnclaimedDashboardVisibility();

    @Query("SELECT e FROM PullRequestEntity e WHERE " + DASHBOARD)
    Page<PullRequestEntity> findDashboardPage(Pageable pageable);

    @Query("SELECT COUNT(e) FROM PullRequestEntity e WHERE " + DASHBOARD + " AND e.state = 'open'")
    long countOpenDashboard();

    @Query(value = "SELECT e" + WORKSPACE_REQUESTS + " ORDER BY s.updatedAt DESC, s.id DESC", countQuery = "SELECT COUNT(s)" + WORKSPACE_REQUESTS)
    Page<PullRequestEntity> findWorkspacePage(@Param("accountId") long accountId, @Param("repositoryId") long repositoryId,
            @Param("scope") String scope, @Param("search") String search, @Param("number") String number, Pageable pageable);

    @Query("SELECT COUNT(s)" + WORKSPACE_REQUESTS + " AND e.state = 'open'")
    long countOpenWorkspace(@Param("accountId") long accountId, @Param("repositoryId") long repositoryId,
            @Param("scope") String scope, @Param("search") String search, @Param("number") String number);

    @Query("SELECT e FROM PullRequestEntity e WHERE e.hostingRepository.id = :repositoryId AND e.mergedAt IS NOT NULL "
            + "AND (:search = '' OR LOWER(e.title) LIKE CONCAT('%', CONCAT(LOWER(:search), '%')) OR e.number = :number) ORDER BY e.mergedAt DESC, e.id DESC")
    List<PullRequestEntity> findMerged(@Param("repositoryId") long repositoryId, @Param("search") String search, @Param("number") Integer number, Pageable pageable);

    // LIKE rules out nearly every text much faster than the exact pattern does.
    @Query("SELECT e FROM PullRequestEntity e WHERE (LOWER(e.title) LIKE :holds AND function('glob', :names, CONCAT(' ', LOWER(e.title), ' ')) = 1 "
            + "OR LOWER(e.headRef) LIKE :holds AND function('glob', :names, CONCAT(' ', LOWER(e.headRef), ' ')) = 1 "
            + "OR EXISTS (SELECT d.prId FROM PrDetailEntity d WHERE d.prId = e.id AND LOWER(d.body) LIKE :holds "
            + "AND function('glob', :names, CONCAT(' ', LOWER(d.body), ' ')) = 1)) AND " + SHOWN + " ORDER BY e.updatedAt DESC, e.id DESC")
    List<PullRequestEntity> findNaming(@Param("holds") String holds, @Param("names") String names, Pageable pageable);

    @Query("SELECT e FROM PullRequestEntity e WHERE (LOWER(e.title) LIKE :holds ESCAPE '\\' OR EXISTS (SELECT d.prId FROM PrDetailEntity d WHERE d.prId = e.id "
            + "AND LOWER(d.body) LIKE :holds ESCAPE '\\')) AND " + SHOWN + " ORDER BY e.updatedAt DESC, e.id DESC")
    List<PullRequestEntity> findHolding(@Param("holds") String holds, Pageable pageable);

    @Query("SELECT e FROM PullRequestEntity e WHERE e.mergedAt >= :from AND e.mergedAt < :to AND " + SHOWN + " ORDER BY e.mergedAt")
    List<PullRequestEntity> findMergedBetween(@Param("from") Instant from, @Param("to") Instant to);

    @Query("SELECT e.repo AS repo, e.number AS number, e.commentCount AS comments, e.additions AS additions, e.deletions AS deletions "
            + "FROM PullRequestEntity e WHERE e.mergedAt >= :from")
    List<PullRequestSize> findMergedSizes(@Param("from") Instant from);

    @Query("SELECT KEY(p) AS repo, e.number AS number, e.commentCount AS comments, e.additions AS additions, e.deletions AS deletions "
            + "FROM PullRequestEntity e JOIN e.hostingRepository r JOIN r.formerPaths p WHERE e.mergedAt >= :from")
    List<PullRequestSize> findFormerMergedSizes(@Param("from") Instant from);

    Optional<PullRequestEntity> findByHostingRepositoryIdAndNumber(long repositoryId, int number);

    List<PullRequestEntity> findByHostingRepositoryIdAndNumberIn(long repositoryId, Set<Integer> numbers);

    @Query("SELECT e.id AS id, e.hostingRepository.id AS repositoryId, e.number AS number FROM PullRequestEntity e WHERE e.id IN :ids")
    List<HostingIdentity> findHostingIdentities(@Param("ids") Set<Long> ids);

    List<PullRequestEntity> findByHostingRepositoryIdAndHeadRefOrderByNumberDesc(long repositoryId, String headRef);

    List<PullRequestEntity> findByHostingRepositoryIdAndHeadRefIn(long repositoryId, Set<String> headRefs);

    /** A path names one repository on each server; the most recently updated request wins. */
    @Query("SELECT e.id FROM PullRequestEntity e WHERE LOWER(e.repo) = LOWER(:repo) AND e.number = :number ORDER BY e.updatedAt DESC, e.id DESC LIMIT 1")
    Optional<Long> findIdByPath(@Param("repo") String repo, @Param("number") int number);

    /** The same by a path that the repository had before its host gave it another one, as long as no repository has that path now. */
    @Query("SELECT e.id FROM PullRequestEntity e JOIN e.hostingRepository r JOIN r.formerPaths p WHERE KEY(p) = LOWER(:repo) AND e.number = :number "
            + "AND NOT EXISTS (SELECT other.id FROM HostingRepositoryEntity other WHERE LOWER(other.fullPath) = LOWER(:repo)) "
            + "ORDER BY e.updatedAt DESC, e.id DESC LIMIT 1")
    Optional<Long> findIdByFormerPath(@Param("repo") String repo, @Param("number") int number);

    @Query("SELECT e FROM PullRequestEntity e WHERE LOWER(e.repo) = LOWER(:repo) AND e.headRef = :headRef ORDER BY e.number DESC")
    List<PullRequestEntity> findByPathAndHeadRef(@Param("repo") String repo, @Param("headRef") String headRef);

    @Query("SELECT e.discussionActivityAt FROM PullRequestEntity e WHERE e.id = :id")
    Optional<Instant> findDiscussionActivityAt(@Param("id") long id);

    @Query("SELECT e.id AS id, e.cardActivity AS cardActivity FROM PullRequestEntity e WHERE e.id IN :ids AND e.cardActivity IS NOT NULL")
    List<CardActivity> findCardActivities(@Param("ids") Set<Long> ids);

    @Query("""
            SELECT p.id AS id, COALESCE(d.mergedAt, p.mergedAt) AS mergedAt, p.cardActivity AS cardActivity
            FROM PullRequestEntity p LEFT JOIN PrDetailEntity d ON d.prId = p.id
            WHERE p.id IN :ids AND p.cardActivity IS NOT NULL AND COALESCE(d.mergedAt, p.mergedAt) IS NOT NULL
            """)
    List<MergedCardActivity> findMergedCardActivities(@Param("ids") Set<Long> ids);

    @Query("SELECT e.id AS id, e.attentionActivityAt AS attentionActivityAt FROM PullRequestEntity e WHERE e.id IN :ids "
            + "AND e.attentionActivityAt IS NOT NULL")
    List<AttentionActivity> findAttentionActivities(@Param("ids") Set<Long> ids);

    @Query("SELECT e.id AS id, e.discussionActivityAt AS discussionActivityAt FROM PullRequestEntity e WHERE e.id IN :ids "
            + "AND e.discussionActivityAt IS NOT NULL")
    List<DiscussionActivity> findDiscussionActivities(@Param("ids") Set<Long> ids);

    @Query("SELECT e.id AS id, e.ciStatusSince AS ciStatusSince FROM PullRequestEntity e WHERE e.id IN :ids AND e.ciStatusSince IS NOT NULL")
    List<CiStatusTime> findCiStatusTimes(@Param("ids") Set<Long> ids);

    interface DiscussionActivity
    {
        long getId();

        Instant getDiscussionActivityAt();
    }

    // Records, not interfaces: Spring Data builds a proxy for each row of an interface projection, and Home's attention list reads thousands.
    record CardActivity(long id, PrActivitySummary cardActivity) {}

    record MergedCardActivity(long id, Instant mergedAt, PrActivitySummary cardActivity) {}

    record AttentionActivity(long id, Instant attentionActivityAt) {}

    record CiStatusTime(long id, Instant ciStatusSince) {}

    record HostingIdentity(long id, long repositoryId, int number) {}
}
