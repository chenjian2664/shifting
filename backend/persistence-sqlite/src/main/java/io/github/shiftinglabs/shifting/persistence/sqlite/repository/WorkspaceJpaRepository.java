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

import io.github.shiftinglabs.shifting.persistence.sqlite.entity.WorkspaceEntity;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.util.List;
import java.util.Optional;
import java.util.Set;

public interface WorkspaceJpaRepository
        extends JpaRepository<WorkspaceEntity, String>
{
    List<WorkspaceEntity> findAllByWatchedTrueOrderByDisplayOrderAscCreatedAtAsc();

    List<WorkspaceEntity> findAllByOrderByDisplayOrderAscCreatedAtAsc();

    @Query("""
            SELECT w FROM WorkspaceEntity w
            WHERE w.hostingAccount IS NOT NULL
              AND (w.selectedHostingRepository.id = :id OR w.upstreamHostingRepository.id = :id)
            """)
    List<WorkspaceEntity> findHostingBindings(@Param("id") long repositoryId);

    @Query("""
            SELECT w FROM WorkspaceEntity w
            WHERE w.hostingAccount IS NOT NULL AND COALESCE(w.upstreamHostingRepository.id, w.selectedHostingRepository.id) IN :ids
            ORDER BY w.watched DESC, w.displayOrder, w.createdAt, w.id
            """)
    List<WorkspaceEntity> findMonitoring(@Param("ids") Set<Long> ids);

    boolean existsByIdAndWatchedTrue(String workspaceId);

    Optional<WorkspaceEntity> findBySelectedHostingRepositoryId(long repositoryId);

    Optional<WorkspaceEntity> findByRepositoryKey(String repositoryKey);
}
