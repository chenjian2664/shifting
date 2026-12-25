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

import com.google.common.hash.Hashing;
import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Index;
import jakarta.persistence.Table;
import lombok.Getter;

import java.security.interfaces.ECPublicKey;
import java.util.UUID;

/**
 * The key by which a device came here, and into which account. Its ID is no secret, but it stays that key's for a while after the device left too, so
 * nobody else comes by it, or takes it into an account of theirs. A phone says which account is its own, of those that let it in: only that one's Macs
 * may take it back from another's, and it hears who was taken off there though it isn't in any more.
 */
@Entity
@Table(name = "known_device", indexes = {
        @Index(name = "ix_known_device_device", columnList = "device_id"),
        @Index(name = "ix_known_device_account", columnList = "account_id")})
@Getter
public class KnownDeviceEntity
{
    @Id
    private String id;

    @Column(name = "device_id", nullable = false)
    private String deviceId;

    @Column(name = "public_key", nullable = false)
    private byte[] publicKey;

    @Column(name = "account_id", nullable = false)
    private String accountId;

    /** The Mac that noted it, or the device itself when it's a computer. */
    @Column(name = "mac_id", nullable = false)
    private String macId;

    /** When it was last here, in that account, or one of its Macs noted it. */
    @Column(name = "seen_at", nullable = false)
    private long seenAt;

    protected KnownDeviceEntity() {}

    public KnownDeviceEntity(UUID deviceId, ECPublicKey key, String accountId, String macId, long seenAt)
    {
        this.id = id(deviceId, key);
        this.deviceId = deviceId.toString();
        this.publicKey = key.getEncoded();
        this.accountId = accountId;
        this.macId = macId;
        this.seenAt = seenAt;
    }

    public static String id(UUID deviceId, ECPublicKey key)
    {
        return deviceId + "/" + Hashing.sha256().hashBytes(key.getEncoded());
    }

    public void seen(long now)
    {
        this.seenAt = now;
    }

    public boolean isPhone()
    {
        return !macId.equals(deviceId);
    }
}
