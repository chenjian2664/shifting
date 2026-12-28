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

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

import static org.assertj.core.api.Assertions.assertThat;

class TestTestCommands
{
    @ParameterizedTest
    @ValueSource(strings = {"npm test", "npm run test:unit -- --watch=false", "pnpm --filter web test", "yarn vitest run src/chat", "npx jest", "bun test", "node --test",
            "/bin/zsh -lc 'cd app && pytest -q'", "python3 -m unittest", "uv run pytest tests/", "go test ./...", "cargo nextest run", "./mvnw -q -pl :catalog -am verify",
            "mvn -o test -Dtest=TestCache", "./gradlew :app:testDebug", "swift test --filter Chat", "xcodebuild -scheme App test", "bundle exec rspec", "make test",
            "dotnet test", "playwright test", "php artisan test", "CI=1 npm test", "(cd web; npm test)", "timeout 600 npm test", "npm --prefix web test", "sbt catalog/test",
            "cd web && NODE_ENV=test npx --yes vitest run"})
    void theCommonToolsRunTests(String command)
    {
        assertThat(TestCommands.in(command)).isPresent();
    }

    @ParameterizedTest
    @ValueSource(strings = {"npm install", "npm run build", "cat src/test/java/TestCache.java", "git commit -m 'Test the cache'", "ls test", "rg vitest package.json --files",
            "mvn install -DskipTests", "npm run migrate -- --db test", "echo testing", "./gradlew assemble", "make build",
            "mvn -DskipTests verify", "mvn verify -Dmaven.test.skip=true", "./gradlew build check -x test",
            "cat jest.config.js", "git checkout go-test", "git log --grep 'npm test'", "echo npm test"})
    void otherCommandsDont(String command)
    {
        assertThat(TestCommands.in(command)).isEmpty();
    }

    @Test
    void anExitCodeIsTheTestsOnlyWhereNothingComesAfter()
    {
        assertThat(TestCommands.in("cd web && npm test 2>&1").orElseThrow().decides()).isTrue();
        assertThat(TestCommands.in("/bin/bash -lc \"npm test\"").orElseThrow().decides()).isTrue();
        assertThat(TestCommands.in("set -o pipefail; npm test | tail -20").orElseThrow().decides()).isTrue();
        assertThat(TestCommands.in("npm test 2>&1 | tail -20").orElseThrow().decides()).isFalse();
        assertThat(TestCommands.in("npm test; echo done").orElseThrow().decides()).isFalse();
        assertThat(TestCommands.in("npm test || true").orElseThrow().decides()).isFalse();
        assertThat(TestCommands.in("npm test\ngit status").orElseThrow().decides()).isFalse();
    }

    @ParameterizedTest
    @ValueSource(strings = {
            "\u2139 tests 2\n\u2139 suites 0\n\u2139 pass 2\n\u2139 fail 0\n\u2139 cancelled 0\n\u2139 skipped 0\n\u2139 todo 0\n\u2139 duration_ms 78.409459",
            " Test Files  12 passed (12)\n      Tests  220 passed (220)\n   Start at  02:30:11\n   Duration  3.10s",
            "\u001b[2m      Tests \u001b[22m \u001b[1m\u001b[32m5 passed\u001b[39m\u001b[22m\u001b[90m (5)\u001b[39m",
            "Test Suites: 5 passed, 5 total\nTests:       2 skipped, 41 passed, 43 total\nTime:        3.1 s",
            "============ 20 passed, 1 warning in 0.98s ============", "20 passed in 0.98s",
            "[INFO] Tests run: 16, Failures: 0, Errors: 0, Skipped: 0\n[INFO] \n[INFO] BUILD SUCCESS", "BUILD SUCCESSFUL in 3s\n4 actionable tasks: 1 executed",
            "ok  \tgithub.com/owner/repo/cache\t0.412s\nok  \tgithub.com/owner/repo/store\t(cached)", "test result: ok. 12 passed; 0 failed; 0 ignored; 0 measured",
            "\t Executed 9 tests, with 0 failures (0 unexpected) in 5.978 (5.980) seconds", "\u2714 Test run with 37 tests in 5 suites passed after 1.9 seconds.",
            "Passed!  - Failed:     0, Passed:    12, Skipped:     0, Total:    12", "5 examples, 0 failures", "OK (12 tests, 30 assertions)", "  12 passing (40ms)"})
    void aRunnerSaysThatItsTestsPassed(String output)
    {
        assertThat(TestCommands.outcome(output)).contains(true);
    }

    @ParameterizedTest
    @ValueSource(strings = {
            "\u2139 pass 1\n\u2139 fail 1\n\u2139 cancelled 0\n\u2139 skipped 0\n\n\u2716 failing tests:", "# pass 4\n# fail 0\n# cancelled 1",
            " Test Files  1 failed | 2 passed (3)\n      Tests  1 failed | 19 passed (20)", " Test Files  1 failed | 2 passed (3)\n      Tests  19 passed (19)",
            "      Tests  5 passed (5)\n     Errors  1 error", "Test Suites: 1 failed, 4 passed, 5 total\nTests:       1 failed, 41 passed, 42 total",
            "============ 3 failed, 17 passed in 1.32s ============", "1 passed, 2 errors in 0.40s",
            "[INFO] Tests run: 4, Failures: 0, Errors: 0, Skipped: 0\n[ERROR] Tests run: 16, Failures: 0, Errors: 2, Skipped: 0", "[INFO] BUILD FAILURE", "BUILD FAILED in 2s",
            "ok  \tgithub.com/owner/repo/store\t0.2s\nFAIL\tgithub.com/owner/repo/cache\t0.4s\nFAIL", "test result: FAILED. 11 passed; 1 failed; 0 ignored",
            "\t Executed 9 tests, with 1 failure (0 unexpected) in 5.978 (5.980) seconds", "\u2718 Test run with 581 tests in 76 suites failed after 116.7 seconds with 1 issue.",
            "Failed!  - Failed:     1, Passed:    11, Skipped:     0, Total:    12", "5 examples, 1 failure", "FAILURES!\nTests: 12, Assertions: 30, Failures: 1.",
            "  12 passing (40ms)\n  1 failing"})
    void aRunnerSaysThatSomeFailed(String output)
    {
        assertThat(TestCommands.outcome(output)).contains(false);
    }

    @ParameterizedTest
    @ValueSource(strings = {"", "Done in 2.1s", "Command running in background with ID: b1", "[INFO] BUILD SUCCESS", "\u2139 pass 3", "All good, the tests passed",
            "[INFO] Tests run: 0, Failures: 0, Errors: 0", "  4 passed (5.0s)"})
    void otherWordsSayNothing(String output)
    {
        assertThat(TestCommands.outcome(output)).isEmpty();
    }
}
