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
package io.github.shiftinglabs.shifting.remote.protocol;

import com.fasterxml.jackson.annotation.JsonInclude;
import com.fasterxml.jackson.annotation.JsonProperty;
import io.github.shiftinglabs.shifting.remote.protocol.ServerFrame.Account;

import java.security.interfaces.ECPublicKey;
import java.util.Optional;
import java.util.UUID;

import static com.google.common.base.Preconditions.checkArgument;
import static io.github.shiftinglabs.shifting.support.DeviceSignatures.pairingKey;
import static java.util.Objects.requireNonNull;

/**
 * A device let into an account, signed by the device that approved it: the account's first device, the device, its name and
 * pairing key, and when; {@code kind} only for a task host, which others may run. Every device checks each entry's signature back to the
 * account's first device, so the server keeps the list but can't add to it.
 */
@JsonInclude(JsonInclude.Include.NON_ABSENT)
public record AccountEntry(
        int version,
        @JsonProperty("rootID") UUID rootId,
        @JsonProperty("deviceID") UUID deviceId,
        String name,
        byte[] publicKey,
        @JsonProperty("approvedBy") UUID approvedBy,
        long approvedAt,
        Optional<Account.Device.Kind> kind)
{
    public static final String PURPOSE = "accountEntry";

    public AccountEntry
    {
        checkArgument(version == 1, "Unsupported account entry version");
        requireNonNull(rootId, "rootId is null");
        requireNonNull(deviceId, "deviceId is null");
        ServerFrame.checkName(name);
        pairingKey(requireNonNull(publicKey, "publicKey is null"));
        requireNonNull(approvedBy, "approvedBy is null");
        checkArgument(!approvedBy.equals(deviceId), "A device can't approve itself");
        checkArgument(approvedAt >= 0, "Invalid approval time");
        checkArgument(kind.orElse(Account.Device.Kind.HOST) == Account.Device.Kind.HOST, "Only a task host's entry says what it is");
    }

    public static AccountEntry open(SignedPayload signed, ECPublicKey approverKey)
    {
        return signed.open(approverKey, PURPOSE, AccountEntry.class);
    }
}
