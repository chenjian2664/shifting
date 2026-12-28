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

import io.github.shiftinglabs.shifting.core.backport.EarlyBackport;
import io.github.shiftinglabs.shifting.core.backport.EarlyBackportStore;
import io.github.shiftinglabs.shifting.core.store.StorageException;
import io.github.shiftinglabs.shifting.persistence.sqlite.entity.EarlyBackportEntity;
import io.github.shiftinglabs.shifting.persistence.sqlite.repository.EarlyBackportJpaRepository;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.annotation.Transactional;

import java.util.List;
import java.util.Optional;

import static com.google.common.base.Preconditions.checkArgument;
import static com.google.common.collect.ImmutableList.toImmutableList;
import static io.github.shiftinglabs.shifting.persistence.sqlite.store.SqliteStoreExceptions.mapConstraint;
import static java.util.Objects.requireNonNull;

@Repository
public class SqliteEarlyBackportStore
        implements EarlyBackportStore
{
    private static final StoreWrites.Failures FAILURES = new StoreWrites.Failures(
            IllegalStateException::new, IllegalStateException::new,
            (message, failure) -> mapConstraint(message, failure, IllegalStateException::new, StorageException::new), StorageException::new);
    private final EarlyBackportJpaRepository repository;

    public SqliteEarlyBackportStore(EarlyBackportJpaRepository repository)
    {
        this.repository = requireNonNull(repository, "repository is null");
    }

    @Override
    @Transactional
    public EarlyBackport createOrGet(EarlyBackport backport)
    {
        checkArgument(backport.version() == 0, "New backport version must be zero");
        return StoreWrites.createOrGet(repository, backport.id(), "Early backport", () -> repository.findById(backport.id()),
                () -> EarlyBackportEntity.fromDomain(backport), FAILURES).toDomain();
    }

    @Override
    @Transactional(readOnly = true)
    public Optional<EarlyBackport> find(String id)
    {
        return repository.findById(id).map(EarlyBackportEntity::toDomain);
    }

    @Override
    @Transactional(readOnly = true)
    public List<EarlyBackport> list()
    {
        // ponytail: local backport history is small; add indexed workspace/state queries if it grows.
        return repository.findAll().stream().map(EarlyBackportEntity::toDomain).collect(toImmutableList());
    }

    @Override
    @Transactional
    public EarlyBackport save(EarlyBackport backport)
    {
        return StoreWrites.update(repository, backport.id(), "Early backport", backport.version(), EarlyBackportEntity::getVersion,
                entity -> entity.updateFrom(backport), () -> new IllegalArgumentException("Early backport is unavailable"), FAILURES).toDomain();
    }
}
