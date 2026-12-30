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

import io.github.shiftinglabs.shifting.persistence.sqlite.entity.HostingRepositoryEntity;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;

import java.time.Instant;
import java.util.List;
import java.util.Optional;

public interface HostingRepositoryJpaRepository
        extends JpaRepository<HostingRepositoryEntity, Long>
{
    Optional<HostingRepositoryEntity> findByInstanceIdAndRemoteId(long instanceId, String remoteId);

    List<HostingRepositoryEntity> findByInstanceIdAndFullPathIgnoreCase(long instanceId, String fullPath);

    @Query("""
            SELECT r.fullPath FROM HostingRepositoryEntity r WHERE r.visibility IS NULL OR r.visibility <> 'PUBLIC'
            UNION
            SELECT KEY(p) FROM HostingRepositoryEntity r JOIN r.formerPaths p WHERE r.visibility IS NULL OR r.visibility <> 'PUBLIC'
            """)
    List<String> protectedPaths();

    @Query("SELECT r AS repository, VALUE(p) AS until FROM HostingRepositoryEntity r JOIN r.formerPaths p WHERE r.instance.id = :instanceId AND KEY(p) = :path")
    List<Former> findFormer(long instanceId, String path);

    interface Former
    {
        HostingRepositoryEntity getRepository();

        Instant getUntil();
    }
}
