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
package io.github.shiftinglabs.shifting.app.access;

import com.google.common.collect.ImmutableSet;
import io.github.shiftinglabs.shifting.app.process.SecretRedactor;
import io.github.shiftinglabs.shifting.app.service.settings.SourceAccess;
import io.github.shiftinglabs.shifting.core.store.HostingIdentityStore;
import io.github.shiftinglabs.shifting.integration.jira.JiraClient;
import io.github.shiftinglabs.shifting.integration.jira.JiraConnections;
import io.github.shiftinglabs.shifting.integration.jira.JiraIssue;
import org.springframework.stereotype.Component;

import java.net.URLDecoder;
import java.text.Normalizer;
import java.util.Locale;
import java.util.Optional;
import java.util.Set;
import java.util.function.Consumer;
import java.util.regex.Pattern;

import static com.google.common.base.Preconditions.checkArgument;
import static com.google.common.collect.ImmutableList.toImmutableList;
import static io.github.shiftinglabs.shifting.app.service.settings.SourceLimit.Kind.JIRA;
import static java.nio.charset.StandardCharsets.UTF_8;
import static java.util.Objects.requireNonNull;

/** Builds one local snapshot per transfer. Never send a candidate value to a search service or put it in the refusal. */
@Component
final class ProtectedContent
{
    private static final Pattern CREDENTIAL = Pattern.compile(
            "(?i)\\b(?:gh[pousr]_|github_pat_|glpat-|xox[baprs]-|sk-(?:proj-)?)[a-z0-9_-]{16,}|-----BEGIN (?:[A-Z0-9 ]+ )?PRIVATE KEY-----"
                    + "|\\b(?:AKIA|ASIA)[a-z0-9]{16}\\b|https?://[^\\s/:@]+:[^\\s/@]+@|hooks\\.slack\\.com/services/"
                    + "|\\b(?:authorization:\\s*(?:bearer|basic)\\s+|(?:api[_-]?key|password|access[_-]?token)[\"']?\\s*[=:]\\s*[\"']?)[a-z0-9_+/=-]{12,}");
    // A branch like fix_DEMO-7 can contain a project key after an underscore, which is also legal inside a key.
    private static final Pattern KEY = Pattern.compile("(?<![a-z0-9])(?=([a-z][a-z0-9_]{0,63})-[0-9]+(?![a-z0-9]))");
    private static final Pattern JIRA_LINK = Pattern.compile("\\.atlassian\\.net\\b|/browse/[a-z][a-z0-9_]*-[0-9]+|jira:[^\\s:]+:[0-9]+");
    private static final Pattern ENCODED = Pattern.compile("%[0-9a-fA-F]{2}");
    private static final Pattern LITERAL_PERCENT = Pattern.compile("%(?![0-9a-fA-F]{2})");
    private static final Pattern SPACES = Pattern.compile("\\s+");
    private static final Pattern SHORT_WORD = Pattern.compile("[a-z]{1,31}");
    private static final Pattern INVISIBLE = Pattern.compile("\\p{Cf}");
    private static final SecretRedactor ENVIRONMENT = SecretRedactor.fromEnvironment(System.getenv());

    private final HostingIdentityStore identities;
    private final JiraConnections connections;
    private final JiraClient jira;
    private final SourceAccess sources;

    ProtectedContent(HostingIdentityStore identities, JiraConnections connections, JiraClient jira, SourceAccess sources)
    {
        this.identities = requireNonNull(identities, "identities is null");
        this.connections = requireNonNull(connections, "connections is null");
        this.jira = requireNonNull(jira, "jira is null");
        this.sources = requireNonNull(sources, "sources is null");
    }

    Consumer<String> inspect(boolean publicAudience, Optional<String> destination)
    {
        var limits = sources.list();
        var restricted = limits.stream()
                .filter(limit -> !limit.allRepositories() && destination.filter(limit::allows).isEmpty())
                .collect(toImmutableList());
        if (!publicAudience && restricted.isEmpty()) {
            return input -> checkedText(input, ImmutableSet.of());
        }
        ImmutableSet.Builder<String> paths = ImmutableSet.builder();
        ImmutableSet.Builder<String> hosts = ImmutableSet.builder();
        ImmutableSet.Builder<String> projects = ImmutableSet.builder();
        restricted.forEach(limit -> hosts.add(normalize(limit.host())));
        if (publicAudience) {
            identities.protectedPaths().forEach(path -> paths.add(normalize(path)));
            connections.list().stream().flatMap(connection -> connection.sites().stream())
                    .flatMap(site -> SourceAccess.host(site.url()).stream()).forEach(hosts::add);
            limits.stream().filter(limit -> limit.kind() == JIRA).forEach(limit -> hosts.add(normalize(limit.host())));
            jira.projects().forEach(key -> projects.add(key.toLowerCase(Locale.ROOT)));
        }
        ImmutableSet.Builder<String> standaloneTitles = ImmutableSet.builder();
        ImmutableSet.Builder<String> excerpts = ImmutableSet.builder();
        for (JiraIssue issue : jira.cachedIssues()) {
            if (!publicAudience && restricted.stream().noneMatch(limit -> limit.kind() == JIRA && limit.id().equals(issue.cloudId()))) {
                continue;
            }
            SourceAccess.host(issue.url()).ifPresent(hosts::add);
            int dash = issue.key().lastIndexOf('-');
            if (dash > 0) {
                projects.add(issue.key().substring(0, dash).toLowerCase(Locale.ROOT));
            }
            String title = normalize(issue.title()).strip();
            // A title like "Cleanup" can also be an unrelated branch component, identifier or ordinary word.
            if (SHORT_WORD.matcher(title).matches()) {
                standaloneTitles.add(title);
            }
            else if (!title.isEmpty()) {
                excerpts.add(title);
            }
            lines(excerpts, issue.body());
            issue.comments().forEach(comment -> lines(excerpts, comment.body()));
        }
        return new CheckedText(publicAudience, paths.build(), hosts.build(), projects.build(), standaloneTitles.build(), excerpts.build());
    }

    private static void lines(ImmutableSet.Builder<String> excerpts, String text)
    {
        // Short snippets of code and ordinary words occur in unrelated repositories too.
        text.lines().map(ProtectedContent::normalize).map(String::strip).filter(line -> line.length() >= 32).forEach(excerpts::add);
    }

    private record CheckedText(boolean publicAudience, Set<String> paths, Set<String> hosts, Set<String> projects, Set<String> standaloneTitles, Set<String> excerpts)
            implements Consumer<String>
    {
        @Override
        public void accept(String value)
        {
            String text = checkedText(value, standaloneTitles);
            checkArgument(!(publicAudience && JIRA_LINK.matcher(text).find()) && hosts.stream().noneMatch(text::contains)
                    && KEY.matcher(text).results().noneMatch(match -> projects.contains(match.group(1))),
                    "Blocked a protected issue reference or internal link.");
            checkArgument(paths.stream().noneMatch(path -> contains(text, path, true)), "Blocked a non-public repository reference.");
            checkArgument(excerpts.stream().noneMatch(line -> contains(text, line, false)), "Blocked protected issue content.");
        }
    }

    // "team/app" is protected in a clone URL or issue reference, but not within "otherteam/apple".
    private static boolean contains(String text, String value, boolean path)
    {
        for (int start = text.indexOf(value); start >= 0; start = text.indexOf(value, start + 1)) {
            int end = start + value.length();
            if ((start == 0 || !part(text.charAt(start - 1), path)) && (end == text.length() || !part(text.charAt(end), path))) {
                return true;
            }
        }
        return false;
    }

    private static boolean part(char character, boolean path)
    {
        return Character.isLetterOrDigit(character) || path && (character == '-' || character == '_');
    }

    private static String checkedText(String input, Set<String> standaloneTitles)
    {
        String decoded = decode(input);
        checkArgument(ENVIRONMENT.redact(input).equals(input) && ENVIRONMENT.redact(decoded).equals(decoded), "Blocked a possible credential.");
        String folded = fold(decoded);
        // Git supplies a batch of commits and patches. Match a standalone subject before collapsing line breaks.
        if (!standaloneTitles.isEmpty()) {
            checkArgument(folded.lines().map(String::strip).noneMatch(standaloneTitles::contains), "Blocked protected issue content.");
        }
        String normalized = SPACES.matcher(folded).replaceAll(" ");
        checkArgument(!CREDENTIAL.matcher(normalized).find(), "Blocked a possible credential.");
        return normalized;
    }

    private static String decode(String input)
    {
        String text = input;
        for (int count = 0; ENCODED.matcher(text).find(); count++) {
            checkArgument(count < 3, "Unable to inspect encoded content.");
            text = URLDecoder.decode(LITERAL_PERCENT.matcher(text.replace("+", "%2B")).replaceAll("%25"), UTF_8);
        }
        return text;
    }

    private static String normalize(String text)
    {
        return SPACES.matcher(fold(text)).replaceAll(" ");
    }

    private static String fold(String text)
    {
        String normalized = Normalizer.normalize(text, Normalizer.Form.NFKC).toLowerCase(Locale.ROOT).replace("\\/", "/");
        return INVISIBLE.matcher(normalized).replaceAll("");
    }
}
