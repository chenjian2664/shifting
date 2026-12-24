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

import com.fasterxml.jackson.annotation.JsonProperty;

import java.security.interfaces.ECPublicKey;
import java.util.UUID;

import static com.google.common.base.Preconditions.checkArgument;
import static java.util.Objects.requireNonNull;

/**
 * A device taken off its account, signed by the device whose person took it off. The account's Macs end their pairings with a phone on such a word
 * only, never on the server's alone.
 */
public record AccountRemoval(
        int version,
        @JsonProperty("rootID") UUID rootId,
        @JsonProperty("deviceID") UUID deviceId,
        UUID removedBy,
        long removedAt)
{
    public static final String PURPOSE = "accountRemoval";

    public AccountRemoval
    {
        checkArgument(version == 1, "Unsupported account removal version");
        requireNonNull(rootId, "rootId is null");
        requireNonNull(deviceId, "deviceId is null");
        requireNonNull(removedBy, "removedBy is null");
        checkArgument(removedAt >= 0, "Invalid removal time");
    }

    public static AccountRemoval open(SignedPayload signed, ECPublicKey removerKey)
    {
        return signed.open(removerKey, PURPOSE, AccountRemoval.class);
    }
}
