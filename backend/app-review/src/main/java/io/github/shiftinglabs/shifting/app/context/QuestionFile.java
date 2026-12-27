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
package io.github.shiftinglabs.shifting.app.context;

import io.github.shiftinglabs.shifting.app.agent.TaskFile;

import java.util.Optional;

import static io.github.shiftinglabs.shifting.core.domain.Checks.checkText;
import static java.util.Objects.requireNonNull;

/**
 * A file the user added to one question for an agent.
 *
 * @param file the file under the name its copy gets in a task's folder
 * @param title its own name on the user's Mac
 * @param picture the media type of a picture, which the model sees; the model reads the text of any other file
 */
public record QuestionFile(TaskFile file, String title, Optional<String> picture)
{
    public static final int MAXIMUM = 8;

    public QuestionFile
    {
        requireNonNull(file, "file is null");
        checkText(title, "title", 255);
        requireNonNull(picture, "picture is null");
    }
}
