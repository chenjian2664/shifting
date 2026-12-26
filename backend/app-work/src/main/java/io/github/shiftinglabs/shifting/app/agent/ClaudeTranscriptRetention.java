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
package io.github.shiftinglabs.shifting.app.agent;

import com.fasterxml.jackson.databind.ObjectMapper;
import io.github.shiftinglabs.shifting.agent.core.store.AgentTaskStore;
import io.github.shiftinglabs.shifting.agent.spi.AgentSessionRef;
import io.github.shiftinglabs.shifting.app.agent.runtime.AgentProperties;
import io.github.shiftinglabs.shifting.app.agent.runtime.LaneAgents;
import io.github.shiftinglabs.shifting.app.service.settings.ClaudeAccounts;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

import java.io.BufferedReader;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.file.DirectoryNotEmptyException;
import java.nio.file.Files;
import java.nio.file.InvalidPathException;
import java.nio.file.Path;
import java.nio.file.attribute.BasicFileAttributes;
import java.time.Clock;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Iterator;
import java.util.List;
import java.util.Optional;
import java.util.Set;
import java.util.stream.Stream;

import static com.google.common.collect.ImmutableList.toImmutableList;
import static com.google.common.collect.ImmutableSet.toImmutableSet;
import static com.google.common.io.Files.getNameWithoutExtension;
import static java.nio.file.LinkOption.NOFOLLOW_LINKS;
import static java.util.Objects.requireNonNull;

/**
 * Claude keeps its own copy of every conversation, one folder for each checkout it ran in. Shifting's log is the lasting record, so that
 * copy goes with the checkout, and at the latest once unused for {@link LaneAgents#KEEP_SESSIONS}.
 */
@Component
@ConditionalOnProperty(name = "shifting.agent.claude-enabled", havingValue = "true")
final class ClaudeTranscriptRetention
{
    private static final Logger log = LoggerFactory.getLogger(ClaudeTranscriptRetention.class);
    private static final ObjectMapper JSON = new ObjectMapper();

    private final Path home;
    private final ClaudeAccounts accounts;
    private final AgentTaskStore tasks;
    private final Clock clock;

    ClaudeTranscriptRetention(AgentProperties properties, ClaudeAccounts accounts, AgentTaskStore tasks, Clock clock)
    {
        this.home = properties.claudeHome();
        this.accounts = requireNonNull(accounts, "accounts is null");
        this.tasks = requireNonNull(tasks, "tasks is null");
        this.clock = requireNonNull(clock, "clock is null");
    }

    @Scheduled(initialDelayString = "PT2M", fixedDelayString = "PT6H")
    public void sweep()
    {
        Instant cutoff = clock.instant().minus(LaneAgents.KEEP_SESSIONS);
        Set<String> continued = continuedSessions();
        homes().forEach(profile -> pruneHome(profile, cutoff, continued));
    }

    /** Removes the copies made in a checkout that is gone now, without waiting for the next sweep. */
    void checkoutRemoved(Path checkout)
    {
        // Claude's own name for the folder. It shortens a very long one, which then waits for the sweep.
        String project = checkout.toString().replaceAll("[^A-Za-z0-9]", "-");
        Set<String> continued = continuedSessions();
        homes().map(profile -> profile.resolve("projects").resolve(project))
                .filter(folder -> Files.isDirectory(folder, NOFOLLOW_LINKS))
                .forEach(folder -> prune(folder, Instant.MIN, continued));
    }

    private Stream<Path> homes()
    {
        return Stream.concat(Stream.of(home), accounts.list().stream().map(account -> home.resolve("accounts").resolve(account.id())));
    }

    /** The conversations an unfinished task goes on with. Its checkout may be missing for a while or have moved, so a missing folder proves nothing there. */
    private Set<String> continuedSessions()
    {
        return tasks.listLive().stream().flatMap(task -> task.sessionReference().stream()).map(AgentSessionRef::providerValue).collect(toImmutableSet());
    }

    static void pruneHome(Path home, Instant cutoff, Set<String> continued)
    {
        Path projects = home.resolve("projects");
        if (!Files.isDirectory(home, NOFOLLOW_LINKS) || !Files.isDirectory(projects, NOFOLLOW_LINKS)) {
            return;
        }
        try (Stream<Path> children = Files.list(projects)) {
            children.filter(project -> Files.isDirectory(project, NOFOLLOW_LINKS)).forEach(project -> prune(project, cutoff, continued));
        }
        catch (IOException | UncheckedIOException failure) {
            log.warn("Could not list Claude transcript directories for expiration", failure);
        }
    }

    private static void prune(Path project, Instant cutoff, Set<String> continued)
    {
        try {
            // The folder itself is no link; only what leads to the home may be one.
            pruneProject(project.toRealPath(), checkoutGone(project, continued) ? Instant.MAX : cutoff);
        }
        catch (IOException | UncheckedIOException failure) {
            log.warn("Could not check a Claude transcript directory for expiration", failure);
        }
    }

    private static boolean checkoutGone(Path project, Set<String> continued)
            throws IOException
    {
        List<Path> sessions;
        try (Stream<Path> files = Files.list(project)) {
            sessions = files.filter(file -> file.toString().endsWith(".jsonl")).collect(toImmutableList());
        }
        return !sessions.isEmpty()
                && sessions.stream().noneMatch(session -> continued.contains(getNameWithoutExtension(session.toString())))
                && sessions.stream().allMatch(session -> startedIn(session).filter(folder -> Files.notExists(folder, NOFOLLOW_LINKS)).isPresent());
    }

    /** The folder a conversation started in, which Claude writes in its first lines; empty when it cannot be read, and then only age retires it. */
    private static Optional<Path> startedIn(Path session)
    {
        try (BufferedReader lines = Files.newBufferedReader(session)) {
            for (String line = lines.readLine(); line != null; line = lines.readLine()) {
                String folder = JSON.readTree(line).path("cwd").asText();
                if (!folder.isEmpty()) {
                    return Optional.of(Path.of(folder)).filter(Path::isAbsolute);
                }
            }
        }
        catch (IOException | InvalidPathException unreadable) {
            log.debug("Could not read where a Claude conversation started", unreadable);
        }
        return Optional.empty();
    }

    private static void pruneProject(Path project, Instant cutoff)
            throws IOException
    {
        // A resumed subagent updates its file without touching the parent directory's modification time.
        List<Path> entries = new ArrayList<>();
        try (Stream<Path> tree = Files.walk(project)) {
            for (Iterator<Path> paths = tree.iterator(); paths.hasNext(); ) {
                Path entry = paths.next();
                BasicFileAttributes attrs = Files.readAttributes(entry, BasicFileAttributes.class, NOFOLLOW_LINKS);
                if (!(attrs.isDirectory() || attrs.isRegularFile()) || !attrs.lastModifiedTime().toInstant().isBefore(cutoff)) {
                    return;
                }
                entries.add(entry);
            }
        }

        // Only remove entries we inspected. A new file keeps its directory even if it arrived after the age check.
        for (Path entry : entries.reversed()) {
            if (!entry.toRealPath().equals(entry)) {
                return;
            }
            BasicFileAttributes attrs = Files.readAttributes(entry, BasicFileAttributes.class, NOFOLLOW_LINKS);
            if (!attrs.isDirectory() && (!attrs.isRegularFile() || !attrs.lastModifiedTime().toInstant().isBefore(cutoff))) {
                return;
            }
            try {
                Files.delete(entry);
            }
            catch (DirectoryNotEmptyException changed) {
                return;
            }
        }
    }
}
