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
package io.github.shiftinglabs.shifting.remote.server;

import com.google.common.cache.Cache;
import com.google.common.cache.CacheBuilder;
import io.github.shiftinglabs.shifting.remote.server.Devices.Admitted;
import org.springframework.stereotype.Component;

import java.security.SecureRandom;
import java.time.Clock;
import java.time.Duration;
import java.util.Base64;
import java.util.Optional;
import java.util.UUID;

import static java.util.Objects.requireNonNull;

/**
 * What a device shows to send and get files over HTTPS. It's given one on its own connection, where it proved who it is, for an hour, and
 * each request asks anew whether that device is still let in. Kept in memory, so a restart ends them all and devices ask again.
 */
@Component
public class FilePasses
{
    static final Duration LIFETIME = Duration.ofHours(1);
    private static final String BEARER = "Bearer ";

    private final Devices devices;
    private final Clock clock;
    private final SecureRandom random = new SecureRandom();
    private final Cache<String, Pass> passes = CacheBuilder.newBuilder().expireAfterWrite(LIFETIME).maximumSize(100_000).build();

    public FilePasses(Devices devices, Clock clock)
    {
        this.devices = requireNonNull(devices, "devices is null");
        this.clock = requireNonNull(clock, "clock is null");
    }

    /** Whose device it was given to. */
    public record Pass(UUID deviceId, String accountId, long until) {}

    String give(UUID deviceId, String accountId)
    {
        byte[] token = new byte[32];
        random.nextBytes(token);
        String text = Base64.getUrlEncoder().withoutPadding().encodeToString(token);
        passes.put(text, new Pass(deviceId, accountId, clock.millis() + LIFETIME.toMillis()));
        return text;
    }

    /** The pass a request shows in its {@code Authorization}. It's found without the database, so a flood of requests with one costs little. */
    public Optional<Pass> shown(String authorization)
    {
        return authorization.startsWith(BEARER) ? Optional.ofNullable(passes.getIfPresent(authorization.substring(BEARER.length())))
                .filter(pass -> pass.until() > clock.millis()) : Optional.empty();
    }

    /** Whether the device it was given to is still let in, and still that person's. */
    public boolean holds(Pass pass)
    {
        return devices.admitted(pass.deviceId()).map(Admitted::accountId).filter(pass.accountId()::equals).isPresent();
    }
}
