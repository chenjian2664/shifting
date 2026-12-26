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
package io.github.shiftinglabs.shifting.app.utils;

import com.google.common.collect.ImmutableList;
import io.github.shiftinglabs.shifting.app.process.HostTools;
import io.github.shiftinglabs.shifting.app.process.impl.ShortCommand;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.stream.Stream;

import static com.google.common.collect.ImmutableList.toImmutableList;
import static java.nio.file.LinkOption.NOFOLLOW_LINKS;

public final class Directories
{
    private Directories() {}

    /** What a folder holds; nothing when it is missing, unreadable or a link. */
    public static List<Path> children(Path directory)
    {
        if (!Files.isDirectory(directory, NOFOLLOW_LINKS)) {
            return ImmutableList.of();
        }
        try (Stream<Path> children = Files.list(directory)) {
            return children.collect(toImmutableList());
        }
        catch (IOException unreadable) {
            return ImmutableList.of();
        }
    }

    /** When a file or folder itself last changed, not what a link points to; the epoch when it is missing. */
    public static Instant modifiedAt(Path path)
    {
        try {
            return Files.getLastModifiedTime(path, NOFOLLOW_LINKS).toInstant();
        }
        catch (IOException missing) {
            return Instant.EPOCH;
        }
    }

    /**
     * Deletes a folder with everything in it below the work the user waits on, for one that may hold a hundred thousand files. Links in it go,
     * never what they point to.
     *
     * @return false when some of it is left, because it could not be deleted in that time
     */
    public static boolean deleteAtLowPriority(Path directory, Duration timeout)
    {
        List<String> command = ImmutableList.<String>builder().addAll(HostTools.CURRENT.lowPriority()).add("/bin/rm", "-rf", directory.toAbsolutePath().toString()).build();
        return ShortCommand.run(command, timeout).isPresent();
    }
}
