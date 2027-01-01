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
package io.github.shiftinglabs.shifting.app.guide;

import com.google.common.collect.ImmutableMap;
import io.github.shiftinglabs.shifting.app.artifact.ArtifactService;

import java.util.Map;
import java.util.regex.Pattern;

import static com.google.common.base.Preconditions.checkArgument;
import static io.github.shiftinglabs.shifting.core.domain.Checks.checkText;
import static java.util.Objects.requireNonNull;

/** A complete page. Its identity belongs to the opening scene or the answer that created it. */
public record GuideMaterial(String title, String html)
{
    static final int MAX_GENERATED = 16_000;
    private static final Pattern CONTROL = Pattern.compile("(?is)<(?:select|input)\\b[^>]*\\sname\\s*=\\s*[\"']?[a-z][a-z0-9_-]{0,39}(?=[\"'\\s/>])");
    private static final Pattern SCRIPT = Pattern.compile("(?i)<script\\b");

    public GuideMaterial
    {
        checkText(title, "title", 160);
        requireNonNull(html, "html is null");
    }

    void checkGenerated()
    {
        checkArgument(html.length() <= MAX_GENERATED, "Shorten material.html to %s characters", MAX_GENERATED);
        ArtifactService.pageProblem(title, html).ifPresent(problem -> {
            throw new IllegalArgumentException(problem);
        });
        checkArgument(CONTROL.matcher(html).find() && SCRIPT.matcher(html).find(), "Include a named input or select and an inline script that updates the example");
    }

    public record State(String id, Map<String, String> values)
    {
        private static final Pattern NAME = Pattern.compile("[a-zA-Z][a-zA-Z0-9_-]{0,39}");

        public State
        {
            checkText(id, "material version", 36);
            values = ImmutableMap.copyOf(values);
            checkArgument(values.size() <= 16, "Too many material controls");
            values.forEach((name, value) -> {
                checkArgument(NAME.matcher(name).matches(), "Invalid material control name");
                checkArgument(value.length() <= 200, "Material values can have at most 200 characters");
            });
        }
    }
}
