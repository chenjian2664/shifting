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
package io.github.shiftinglabs.shifting.app.workspace;

import org.springframework.util.FileSystemUtils;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Map;

import static io.github.shiftinglabs.shifting.app.git.GitTestSupport.commit;
import static io.github.shiftinglabs.shifting.app.git.GitTestSupport.git;
import static io.github.shiftinglabs.shifting.app.git.GitTestSupport.head;
import static io.github.shiftinglabs.shifting.app.git.GitTestSupport.initRepository;
import static io.github.shiftinglabs.shifting.app.git.GitTestSupport.write;

/** Build the history once in @BeforeAll. Copy it before adding worktrees, whose Git metadata contains absolute paths. */
public record WorkspaceRepositoryTemplate(Path directory, String initialCommit)
{
    public static WorkspaceRepositoryTemplate create(Path directory, String origin, String subject, Map<String, String> files)
            throws IOException
    {
        Path repository = initRepository(directory);
        git(repository, "config", "core.hooksPath", "/dev/null");
        git(repository, "remote", "add", "origin", origin);
        files.forEach((path, content) -> write(repository, path, content));
        commit(repository, subject);
        return new WorkspaceRepositoryTemplate(repository, head(repository));
    }

    public Path copyTo(WorkspacePaths paths, String workspaceId, long repositoryId)
            throws IOException
    {
        Path repository = paths.repository(workspaceId);
        FileSystemUtils.copyRecursively(directory, repository);
        Files.writeString(paths.workspace(workspaceId).resolve(ManagedWorkspaceGit.OWNERSHIP_FILE), workspaceId + "\n" + repositoryId + "\n");
        return repository;
    }
}
