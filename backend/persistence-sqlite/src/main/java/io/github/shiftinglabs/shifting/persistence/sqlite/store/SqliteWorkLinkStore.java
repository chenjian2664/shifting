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
import io.github.shiftinglabs.shifting.core.store.WorkLinkStore;
import io.github.shiftinglabs.shifting.persistence.sqlite.entity.WorkLinkEntity;
import io.github.shiftinglabs.shifting.persistence.sqlite.repository.WorkLinkJpaRepository;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.annotation.Transactional;

import java.util.Arrays;
import java.util.List;
import java.util.Set;

import static com.google.common.collect.ImmutableList.toImmutableList;
import static com.google.common.collect.ImmutableSet.toImmutableSet;
import static java.util.Objects.requireNonNull;

@Repository
public class SqliteWorkLinkStore
        implements WorkLinkStore
{
    // A later version of Shifting may have saved others here.
    private static final Set<String> KNOWN = Arrays.stream(WorkLink.Kind.values()).map(Enum::name).collect(toImmutableSet());

    private final WorkLinkJpaRepository links;

    public SqliteWorkLinkStore(WorkLinkJpaRepository links)
    {
        this.links = requireNonNull(links, "links is null");
    }

    @Override
    @Transactional
    public void save(WorkLink link)
    {
        if (!links.existsById(WorkLinkEntity.id(link))) {
            links.save(new WorkLinkEntity(link));
        }
    }

    @Override
    @Transactional
    public void renew(WorkLink link)
    {
        links.findById(WorkLinkEntity.id(link)).ifPresentOrElse(saved -> saved.renew(link.at()), () -> links.save(new WorkLinkEntity(link)));
    }

    @Override
    @Transactional(readOnly = true)
    public List<WorkLink> from(String key)
    {
        return links.findByFromItemAndKindInOrderBySavedAtAscIdAsc(key, KNOWN).stream().map(WorkLinkEntity::toDomain).collect(toImmutableList());
    }

    @Override
    @Transactional(readOnly = true)
    public List<WorkLink> to(String key)
    {
        return links.findByToItemAndKindInOrderBySavedAtAscIdAsc(key, KNOWN).stream().map(WorkLinkEntity::toDomain).collect(toImmutableList());
    }
}
