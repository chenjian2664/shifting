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
package io.github.shiftinglabs.shifting.integration.jira;

import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** Plain text inside the Markdown a ticket is saved as. */
public final class JiraText
{
    private static final Pattern ESCAPED = Pattern.compile("(?s)(`++).+?\\1|\\\\([\\\\`*_\\[\\]#!+().~-])|&(amp|lt|gt);");

    private JiraText() {}

    public static String escape(String value)
    {
        return value.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")
                .replaceAll("([\\\\`*_\\[\\]#!+().~-])", "\\\\$1");
    }

    /** Takes back what {@link #escape} did, so that DEMO-9 reads as it was typed. Code was never escaped. */
    public static String unescape(String markdown)
    {
        return ESCAPED.matcher(markdown).replaceAll(match -> Matcher.quoteReplacement(match.group(1) != null ? match.group() : match.group(2) != null ? match.group(2)
                : switch (match.group(3)) {
                    case "amp" -> "&";
                    case "lt" -> "<";
                    default -> ">";
                }));
    }
}
