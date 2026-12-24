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
package io.github.shiftinglabs.shifting.app.service.pr;

import java.util.Optional;

import static java.util.Objects.requireNonNull;

/**
 * Both versions of a changed file.
 *
 * @param oldContent {@code null} when the file is new
 * @param newContent {@code null} when the file is gone
 * @param patch the diff between them, only when the host left it out of the file list
 */
public record PullRequestFileContent(String oldContent, String newContent, Optional<String> patch)
{
    public PullRequestFileContent
    {
        requireNonNull(patch, "patch is null");
    }
}
