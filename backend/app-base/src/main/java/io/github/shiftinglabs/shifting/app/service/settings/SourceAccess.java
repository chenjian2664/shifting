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
package io.github.shiftinglabs.shifting.app.service.settings;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.google.common.base.CharMatcher;
import com.google.common.collect.ImmutableList;
import io.github.shiftinglabs.shifting.core.store.AppSettingsStore;
import org.springframework.stereotype.Service;

import java.net.IDN;
import java.util.List;
import java.util.Locale;
import java.util.Optional;
import java.util.function.Function;
import java.util.function.Predicate;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import static com.google.common.collect.ImmutableList.toImmutableList;
import static io.github.shiftinglabs.shifting.app.service.settings.SourceLimit.Kind.JIRA;
import static io.github.shiftinglabs.shifting.app.service.settings.SourceLimit.Kind.WEB;
import static java.util.Comparator.comparingInt;
import static java.util.Objects.requireNonNull;

/**
 * The user's own limits: the repositories in which a Jira site or a web domain may be used. Each question reads the saved list anew, so a
 * change holds from the next one on. A list that no longer reads closes every source, since nobody can tell which ones it named.
 */
@Service
public class SourceAccess
{
    /** What an agent sees beside the name of something from a source that is closed to its repository. */
    public static final String NOT_ALLOWED = "not allowed in this repository";
    private static final String KEY = "sources.limits";
    // Names the button that Settings shows then. The iPhone passes on a reason of at most 100 characters.
    private static final String UNREADABLE = "Shifting can't read which repositories may use it, so nothing opens. Remove all limits in Settings.";
    // Up to the path, without a name and password before the host, which may look like one, and without its port.
    private static final Pattern HOST = Pattern.compile("(?i)^https?://(?:[^/?#\\\\]*@)?(\\[[^\\]]+]|[^/?#:@\\\\]+)(?::\\d*)?(?:[/?#\\\\].*)?$");

    // The sharp s, the final sigma and the two joiners. java.net.IDN replaces or drops them by older rules than the browser's.
    private static final CharMatcher RENAMED = CharMatcher.anyOf("\u00df\u03c2\u200c\u200d");

    private final AppSettingsStore settings;
    private final ObjectMapper mapper;

    public SourceAccess(AppSettingsStore settings, ObjectMapper mapper)
    {
        this.settings = requireNonNull(settings, "settings is null");
        this.mapper = requireNonNull(mapper, "mapper is null");
    }

    /**
     * The saved limits.
     *
     * @throws IllegalStateException when they no longer read, so that no screen shows them as none
     */
    public List<SourceLimit> list()
    {
        return settings.get(KEY).map(json -> {
            try {
                return ImmutableList.copyOf(mapper.readValue(json, SourceLimit[].class));
            }
            catch (JsonProcessingException | IllegalArgumentException | NullPointerException failure) {
                throw new IllegalStateException(UNREADABLE, failure);
            }
        }).orElse(ImmutableList.of());
    }

    /** Saves one source's line in place of its last one. */
    public synchronized List<SourceLimit> save(SourceLimit limit)
    {
        return write(ImmutableList.<SourceLimit>builder().addAll(without(limit.kind(), limit.id())).add(limit).build());
    }

    /** The source is open to every repository again, like one that never had a line. */
    public synchronized List<SourceLimit> remove(SourceLimit.Kind kind, String id)
    {
        return write(without(kind, id));
    }

    /** Every source is open to every repository again. The list is not read, so this is also the way out of one that no longer reads. */
    public synchronized List<SourceLimit> removeAll()
    {
        settings.delete(KEY);
        return ImmutableList.of();
    }

    private List<SourceLimit> without(SourceLimit.Kind kind, String id)
    {
        return list().stream().filter(saved -> !saved.names(kind, id)).collect(toImmutableList());
    }

    private List<SourceLimit> write(List<SourceLimit> limits)
    {
        JsonSettings.write(settings, mapper, KEY, limits);
        return limits;
    }

    /** Why the repository may have nothing from the Jira site now, as a sentence for the user; empty when it may. */
    public Optional<String> refusal(String workspaceId, String cloudId)
    {
        return refusal(limits -> limits.stream().filter(limit -> limit.names(JIRA, cloudId)).findFirst(), workspaceId);
    }

    /**
     * Why the repository may have nothing of a web page now; empty when it may.
     *
     * @param address where the page is, after every redirect
     */
    public Optional<String> pageRefusal(String workspaceId, String address)
    {
        return refusal(limits -> line(limits, address), workspaceId);
    }

    /**
     * Whether the user opened the page's domain to every repository, public ones too. Without a line nobody said so. What is on a Jira site stays
     * private, whichever repositories may use it.
     */
    public boolean openToAll(String address)
    {
        try {
            return line(list(), address).filter(limit -> limit.kind() == WEB && limit.allRepositories()).isPresent();
        }
        catch (IllegalStateException unreadable) {
            return false;
        }
    }

    /** Whether anything is kept out of the repository. */
    public boolean limited(String workspaceId)
    {
        try {
            return list().stream().anyMatch(limit -> !limit.allows(workspaceId));
        }
        catch (IllegalStateException unreadable) {
            return true;
        }
    }

    /** The Jira sites, by cloud id, that the repository may use, for a search over many saved tickets. */
    public Predicate<String> openSites(String workspaceId)
    {
        try {
            List<SourceLimit> closed = list().stream().filter(limit -> limit.kind() == JIRA && !limit.allows(workspaceId)).collect(toImmutableList());
            return cloudId -> closed.stream().noneMatch(limit -> limit.id().equals(cloudId));
        }
        catch (IllegalStateException unreadable) {
            return _ -> false;
        }
    }

    private Optional<String> refusal(Function<List<SourceLimit>, Optional<SourceLimit>> line, String workspaceId)
    {
        try {
            return line.apply(list()).filter(limit -> !limit.allows(workspaceId)).map(limit -> limit.host() + " is " + NOT_ALLOWED);
        }
        catch (IllegalStateException unreadable) {
            return Optional.of(unreadable.getMessage());
        }
    }

    /**
     * The line that decides about a page: that of the Jira site it is on, else the closest domain above it.
     *
     * @throws IllegalStateException when nobody can tell where the page is and some domain is limited
     */
    private static Optional<SourceLimit> line(List<SourceLimit> limits, String address)
    {
        if (limits.isEmpty()) {
            return Optional.empty();
        }
        String host = host(address).orElseThrow(() -> new IllegalStateException("Shifting can't tell which website this page is from, so it stays closed."));
        return limits.stream().filter(limit -> limit.kind() == JIRA && limit.host().equals(host)).findFirst()
                .or(() -> limits.stream().filter(limit -> limit.kind() == WEB && limit.covers(host))
                        .max(comparingInt(limit -> limit.host().length())));
    }

    /**
     * The host of an address, as every address of it is compared: in lower case, without a final dot, and a name in other letters as the browser
     * sends it. A name for which this would be another one than the browser's has none.
     */
    public static Optional<String> host(String address)
    {
        Matcher parts = HOST.matcher(address.strip());
        if (!parts.matches()) {
            return Optional.empty();
        }
        String host = parts.group(1).toLowerCase(Locale.ROOT).replaceAll("\\.+$", "");
        if (RENAMED.matchesAnyOf(host)) {
            return Optional.empty();
        }
        try {
            return Optional.of(host.startsWith("[") ? host : IDN.toASCII(host, IDN.ALLOW_UNASSIGNED)).filter(name -> !name.isEmpty());
        }
        catch (IllegalArgumentException notAName) {
            return Optional.empty();
        }
    }
}
