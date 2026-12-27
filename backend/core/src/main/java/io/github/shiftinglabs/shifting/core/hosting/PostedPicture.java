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
package io.github.shiftinglabs.shifting.core.hosting;

import com.google.common.collect.ImmutableSet;

import java.util.Set;

import static com.google.common.base.Preconditions.checkArgument;
import static java.util.Objects.requireNonNull;

/** A picture that somebody shows in words they post, under the name the host keeps it by. */
public record PostedPicture(String name, String mediaType, byte[] bytes)
{
    private static final Set<String> MEDIA_TYPES = ImmutableSet.of("image/png", "image/jpeg", "image/gif");
    /** What GitHub takes. */
    private static final int MAXIMUM_BYTES = 10 * 1024 * 1024;

    public PostedPicture
    {
        requireNonNull(name, "name is null");
        requireNonNull(mediaType, "mediaType is null");
        // It stands in an address and in a header.
        checkArgument(name.matches("[A-Za-z0-9_-][A-Za-z0-9_.-]{0,199}"), "A picture's name holds letters, digits, dots, dashes and underscores only");
        checkArgument(MEDIA_TYPES.contains(mediaType), "Use a PNG, JPEG or GIF picture");
        checkArgument(bytes.length > 0, "The picture is empty");
        checkArgument(bytes.length <= MAXIMUM_BYTES, "The picture is larger than 10 MB");
    }
}
