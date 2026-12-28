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
package io.github.shiftinglabs.shifting.app.progress;

import java.util.Optional;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** Which commands run a project's tests, by what the common tools call it, and whether the exit code of the whole command is the tests'. */
final class TestCommands
{
    /** Where a command starts: at first, after another one or a shell's {@code -c}, past what sets its environment or limits it. */
    private static final String START = "(?:^|[;&|(\\n]|-l?c +['\"]?) *(?:(?:\\w+=\\S*|(?:g?timeout|nice|caffeinate)(?: +-\\S+)*(?: +\\d+\\w?)?|time|env|exec|command|sudo) +)*";
    private static final String NAMED = "[\\w:.-]*";
    private static final Pattern TESTS = Pattern.compile(START + "(?:"
            + "(?:npm|pnpm|yarn|bun)(?: +(?:run|workspace +\\S+|(?:-C|--prefix|--filter|-F) +\\S+|-\\S+))* +(?:t|test" + NAMED + "|vitest|jest)"
            + "|(?:(?:npx|bunx|pnpm +exec|yarn)(?: +-\\S+)* +)?(?:vitest|jest|mocha|ava|playwright +test|cypress +run)"
            + "|node(?: +-\\S+)* +--test"
            + "|deno +test"
            + "|(?:python[\\d.]*(?: +-\\w)* +-m +|uv +run +|poetry +run +)?(?:pytest|unittest|tox|nox)"
            + "|(?:python[\\d.]* +)?(?:\\./)?manage\\.py +test"
            + "|go +test|gotestsum"
            + "|cargo(?: +\\+\\S+)? +(?:test|nextest)"
            + "|(?:\\./)?mvnw?(?: +[^\\s|;&]+)* +(?:test|verify|integration-test)"
            + "|(?:\\./)?gradlew?(?: +[^\\s|;&]+)* +[\\w:-]*(?:[tT]est\\w*|check)"
            + "|dotnet +test|swift +test|xcodebuild(?: +[^\\s|;&]+)* +test(?:-without-building)?"
            + "|(?:bundle +exec +)?(?:rspec|rake +(?:test|spec)" + NAMED + "|rails +test)"
            + "|(?:\\./)?(?:vendor/bin/)?phpunit|(?:php +)?artisan +test|composer +test"
            + "|mix +test|sbt(?: +[^\\s|;&]+)* +\\S*test\\w*|bazel +test|ctest|(?:make|just)(?: +-\\S+)* +(?:test" + NAMED + "|check)"
            + ")(?=$|[\\s'\"|;&)])");
    private static final Pattern REDIRECT = Pattern.compile("\\d?>&\\d|&>{1,2}");

    /** Anything longer is a script. */
    private static final int SCRIPT = 4_000;

    private TestCommands() {}

    /** {@code decides} when what comes after the tests can't change the exit code they left. */
    record Found(boolean decides) {}

    static Optional<Found> in(String command)
    {
        Matcher tests = TESTS.matcher(command);
        if (command.length() > SCRIPT || !tests.find()) {
            return Optional.empty();
        }
        String after = REDIRECT.matcher(command.substring(tests.end())).replaceAll("");
        boolean piped = after.indexOf('|') >= 0;
        return Optional.of(new Found(after.indexOf(';') < 0 && after.indexOf('&') < 0 && after.indexOf('\n') < 0 && !after.contains("||")
                && (!piped || command.contains("pipefail"))));
    }
}
