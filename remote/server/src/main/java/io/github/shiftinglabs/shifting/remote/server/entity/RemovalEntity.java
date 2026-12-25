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
package io.github.shiftinglabs.shifting.remote.server.entity;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Index;
import jakarta.persistence.Table;
import lombok.AccessLevel;
import lombok.Getter;

import java.util.Optional;
import java.util.UUID;

/**
 * That a device was taken off an account: the account's others hear so, and a phone stays out of it until it's paired again. It's the
 * account's alone, so nothing the device does afterwards, or another account does with its ID, takes it back.
 */
@Entity
@Table(name = "removal", indexes = @Index(name = "ix_removal_account", columnList = "account_id, removed_at"))
@Getter
public class RemovalEntity
{
    @Id
    private String id;

    @Column(name = "account_id", nullable = false)
    private String accountId;

    @Column(name = "device_id", nullable = false)
    private String deviceId;

    @Column(name = "removed_at", nullable = false)
    private long removedAt;

    /** The account's own device that took it off; none when an admin's or a command did. */
    @Getter(AccessLevel.NONE)
    @Column(name = "removed_by")
    private String removedBy;

    protected RemovalEntity() {}

    public RemovalEntity(String accountId, UUID deviceId, long removedAt, Optional<UUID> removedBy)
    {
        this.id = id(accountId, deviceId.toString());
        this.accountId = accountId;
        this.deviceId = deviceId.toString();
        this.removedAt = removedAt;
        this.removedBy = removedBy.map(UUID::toString).orElse(null);
    }

    public Optional<UUID> getRemovedBy()
    {
        return Optional.ofNullable(removedBy).map(UUID::fromString);
    }

    public static String id(String accountId, String deviceId)
    {
        return accountId + "/" + deviceId;
    }
}
