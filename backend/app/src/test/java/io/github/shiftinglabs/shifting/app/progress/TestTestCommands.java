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
}
