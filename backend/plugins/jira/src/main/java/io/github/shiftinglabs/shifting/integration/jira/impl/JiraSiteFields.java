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
package io.github.shiftinglabs.shifting.integration.jira.impl;

import com.fasterxml.jackson.databind.JsonNode;
import com.google.common.collect.ImmutableList;

import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.ConcurrentHashMap;
import java.util.function.Predicate;

import static com.google.common.collect.ImmutableList.toImmutableList;
import static java.util.Objects.requireNonNull;

/** The custom fields a list needs, whose ids differ on every site. A site is asked once each time Shifting runs. */
public class JiraSiteFields
{
    private final DefaultJiraConnections connections;
    private final Map<String, Fields> sites = new ConcurrentHashMap<>();

    public JiraSiteFields(DefaultJiraConnections connections)
    {
        this.connections = requireNonNull(connections, "connections is null");
    }

    /**
     * The ids of one site's fields.
     *
     * @param sprint empty on a site without sprints
     */
    public record Fields(Optional<String> sprint, Optional<String> team, List<String> points, List<String> coassignees)
    {
        public Fields
        {
            requireNonNull(sprint, "sprint is null");
            requireNonNull(team, "team is null");
            points = ImmutableList.copyOf(points);
            coassignees = ImmutableList.copyOf(coassignees);
        }
    }

    Fields of(String connectionId, String cloudId)
    {
        // Asked outside the map, so a slow site holds up nobody else.
        Fields known = sites.get(cloudId);
        if (known == null) {
            known = read(connections.request(connectionId, cloudId, "/rest/api/3/field", "GET", Optional.empty()));
            sites.put(cloudId, known);
        }
        return known;
    }

    private static Fields read(JsonNode fields)
    {
        return new Fields(ids(fields, field -> custom(field).endsWith(":gh-sprint")).stream().findFirst(),
                ids(fields, field -> custom(field).endsWith(":atlassian-team") || field.path("schema").path("type").asText().equals("team")).stream().findFirst(),
                ids(fields, field -> JiraMapping.isPoints(field.path("name").asText())),
                ids(fields, field -> field.path("name").asText().matches("(?i)co[\\s_-]*assignees?(\\(s\\))?") && holdsUsers(field.path("schema"))));
    }

    private static List<String> ids(JsonNode fields, Predicate<JsonNode> wanted)
    {
        return JiraMapping.nodes(fields).stream().filter(wanted).map(field -> field.path("id").asText()).filter(id -> id.matches("customfield_[0-9]+")).collect(toImmutableList());
    }

    private static String custom(JsonNode field)
    {
        return field.path("schema").path("custom").asText();
    }

    private static boolean holdsUsers(JsonNode schema)
    {
        return schema.path("type").asText().equals("user") || schema.path("type").asText().equals("array") && schema.path("items").asText().equals("user");
    }
}
