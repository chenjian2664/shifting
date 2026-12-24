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
package io.github.shiftinglabs.shifting.app.agent.runtime;

import io.github.shiftinglabs.codej.SessionOptions;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

import java.nio.file.Path;
import java.util.List;
import java.util.Optional;
import java.util.stream.Stream;

import static com.google.common.collect.ImmutableList.toImmutableList;

/** Files no agent's session may read: the key opens every credential Shifting saves, and the database holds every saved ticket and page. */
@Component
public class ClosedFiles
{
    private final List<Path> paths;

    public ClosedFiles(@Value("${shifting.credentials.key-file}") String credentialKey, @Value("${spring.datasource.url}") String databaseUrl)
    {
        this.paths = Stream.concat(Stream.of(Path.of(credentialKey)), databaseFile(databaseUrl).stream()
                .flatMap(file -> Stream.of("", "-wal", "-shm").map(end -> Path.of(file + end)))).collect(toImmutableList());
    }

    public List<Path> paths()
    {
        return paths;
    }

    /** Options for a session in a checkout, with these files closed to it. */
    public SessionOptions.Builder in(Path checkout)
    {
        SessionOptions.Builder options = SessionOptions.in(checkout);
        paths.forEach(options::denyRead);
        return options;
    }

    /** The database's own file; empty for one in memory. */
    public static Optional<Path> databaseFile(String url)
    {
        String prefix = "jdbc:sqlite:";
        if (!url.startsWith(prefix)) {
            return Optional.empty();
        }
        String file = url.substring(prefix.length()).split("\\?", 2)[0];
        return file.isBlank() || file.startsWith(":memory:") ? Optional.empty() : Optional.of(Path.of(file));
    }
}
