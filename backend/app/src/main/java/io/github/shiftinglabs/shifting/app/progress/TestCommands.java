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
    /** Builds that leave their tests out. */
    private static final Pattern SKIPS = Pattern.compile("-DskipTests\\b(?!=false)|-Dmaven\\.test\\.skip\\b(?!=false)|(?:-x|--exclude-task) +\\S*[tT]est");
    private static final Pattern COLORS = Pattern.compile("\\x1B\\[[\\d;]*m");
    private static final Pattern FAILED = lines(
            // Node
            "[\\u2139#] (?:fail|cancelled) [1-9]",
            // Vitest and Jest
            " *(?:Tests|Test Files|Test Suites|Errors):? .*\\b[1-9]\\d* (?:failed|errors?)\\b",
            // Pytest
            "(?:=+ )?(?:\\d+ \\w+, )*[1-9]\\d* (?:failed|errors?)\\b.* in [\\d.]+m?s",
            // JUnit with Maven, and Gradle
            ".*Tests run: \\d+, (?:Failures: [1-9]|Failures: 0, Errors: [1-9])", ".*BUILD FAIL(?:URE|ED)",
            // Go, and Jest's files
            "(?:--- )?FAIL\\b",
            // Cargo
            "test result: FAILED", "error: test failed",
            // Swift
            "\\s*Executed \\d+ tests?, with [1-9]", ".*Test run with \\d+ tests?.* failed\\b", "\\*\\* TEST (?:EXECUTE )?FAILED",
            // .NET, RSpec and PHPUnit
            "Failed! +- Failed:", "\\d+ examples?, [1-9]\\d* failures?", "(?:FAILURES|ERRORS)!",
            // Mocha and Playwright
            " +[1-9]\\d* (?:failing|failed)\\b");
    /** Only words that a failure would have changed, since the lines around them may have been cut away. */
    private static final Pattern PASSED = lines(
            "[\\u2139#] fail 0$",
            " *Tests:? .*\\b[1-9]\\d* passed\\b",
            "(?:=+ )?[1-9]\\d* passed\\b.* in [\\d.]+m?s",
            ".*Tests run: [1-9]\\d*, Failures: 0, Errors: 0", "BUILD SUCCESSFUL",
            "ok\\s+\\S+\\s+(?:[\\d.]+s|\\(cached\\))",
            "test result: ok\\. [1-9]",
            "\\s*Executed [1-9]\\d* tests?, with 0 failures", ".*Test run with [1-9]\\d* tests?.* passed\\b", "\\*\\* TEST (?:EXECUTE )?SUCCEEDED",
            "Passed! +- Failed: +0", "[1-9]\\d* examples?, 0 failures", "OK \\([1-9]",
            " +[1-9]\\d* passing\\b");

    /** Anything longer is a script. */
    private static final int SCRIPT = 4_000;

    private TestCommands() {}

    private static Pattern lines(String... starts)
    {
        return Pattern.compile("^(?:" + String.join("|", starts) + ")", Pattern.MULTILINE);
    }

    /** {@code decides} when what comes after the tests can't change the exit code they left. */
    record Found(boolean decides) {}

    static Optional<Found> in(String command)
    {
        Matcher tests = TESTS.matcher(command);
        if (command.length() > SCRIPT || !tests.find() || SKIPS.matcher(command).find()) {
            return Optional.empty();
        }
        String after = REDIRECT.matcher(command.substring(tests.end())).replaceAll("");
        boolean piped = after.indexOf('|') >= 0;
        return Optional.of(new Found(after.indexOf(';') < 0 && after.indexOf('&') < 0 && after.indexOf('\n') < 0 && !after.contains("||")
                && (!piped || command.contains("pipefail"))));
    }

    /** Whether the tests passed, as what runs them says itself; empty where it doesn't. Agents mostly read only its last lines, and then the exit code isn't the tests'. */
    static Optional<Boolean> outcome(String output)
    {
        String said = COLORS.matcher(output).replaceAll("");
        return FAILED.matcher(said).find() ? Optional.of(false) : PASSED.matcher(said).find() ? Optional.of(true) : Optional.empty();
    }
}
