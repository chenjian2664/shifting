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
package io.github.shiftinglabs.shifting.core.store;

import java.util.List;
import java.util.Optional;
import java.util.regex.Pattern;

import static java.util.regex.Pattern.CASE_INSENSITIVE;
import static java.util.regex.Pattern.DOTALL;
import static java.util.stream.Collectors.joining;

/**
 * Durable key-value application settings. Typed application services own the
 * key vocabulary and value encoding; this port only persists strings. Secrets
 * never go through this store.
 */
public interface AppSettingsStore
{
    Optional<String> get(String key);

    List<String> keys(String prefix);

    default List<String> keys(String prefix, String suffix)
    {
        return keys(prefix).stream().filter(key -> key.endsWith(suffix)).toList();
    }

    /**
     * The keys of a shape whose value holds these parts in this order, in any case, whatever stands between them.
     *
     * @param shape what the keys look like, with a star for any number of signs and [0-9] for a digit, such as list.*.row.*[0-9]
     */
    default List<String> keysHolding(String shape, List<String> parts)
    {
        Pattern keys = Pattern.compile(shape.replace(".", "\\.").replace("*", ".*"), DOTALL);
        Pattern holds = Pattern.compile(parts.stream().map(Pattern::quote).collect(joining(".*")), CASE_INSENSITIVE | DOTALL);
        return keys(shape.substring(0, shape.indexOf('*'))).stream()
                .filter(key -> keys.matcher(key).matches() && get(key).filter(value -> holds.matcher(value).find()).isPresent()).toList();
    }

    void put(String key, String value);

    void delete(String key);
}
