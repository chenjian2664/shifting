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
package io.github.shiftinglabs.shifting.app.web;

import com.google.common.collect.ImmutableList;
import io.github.shiftinglabs.shifting.app.agent.TaskFile;
import io.github.shiftinglabs.shifting.app.context.QuestionFile;
import org.springframework.web.multipart.MultipartFile;

import java.io.IOException;
import java.io.UncheckedIOException;
import java.util.List;
import java.util.Optional;

import static com.google.common.base.Preconditions.checkArgument;

/** What the user calls a file that comes with a question, and the media type of a picture. */
public record AddedFile(String title, Optional<String> picture)
{
    /** The files of a question, each part named as a task's folder will have it; {@code added} says what each is, in the same order. */
    public static List<QuestionFile> read(List<AddedFile> added, List<MultipartFile> files)
    {
        checkArgument(files.size() == added.size(), "Each file needs its name");
        ImmutableList.Builder<QuestionFile> read = ImmutableList.builder();
        for (int index = 0; index < files.size(); index++) {
            try {
                MultipartFile file = files.get(index);
                read.add(new QuestionFile(new TaskFile(Optional.ofNullable(file.getOriginalFilename()).orElse(""), file.getBytes()), added.get(index).title(),
                        added.get(index).picture()));
            }
            catch (IOException e) {
                throw new UncheckedIOException("Unable to read " + added.get(index).title(), e);
            }
        }
        return read.build();
    }
}
