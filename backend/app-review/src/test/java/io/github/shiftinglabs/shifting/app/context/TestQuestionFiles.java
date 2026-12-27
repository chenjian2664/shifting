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

import com.google.common.collect.ImmutableList;
import io.github.shiftinglabs.codej.Input;
import io.github.shiftinglabs.shifting.agent.core.AgentResourceService;
import io.github.shiftinglabs.shifting.agent.core.AgentTask;
import io.github.shiftinglabs.shifting.agent.core.AgentTaskDefaults;
import io.github.shiftinglabs.shifting.agent.core.InvalidAgentRequestException;
import io.github.shiftinglabs.shifting.agent.core.TaskId;
import io.github.shiftinglabs.shifting.agent.core.impl.FileAgentResourceService;
import io.github.shiftinglabs.shifting.agent.spi.AgentPermissionPolicy;
import io.github.shiftinglabs.shifting.app.agent.TaskFile;
import io.github.shiftinglabs.shifting.app.service.settings.ModelSettingsService;
import io.github.shiftinglabs.shifting.core.domain.AssistantFile;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.mockito.MockMakers;

import javax.imageio.ImageIO;

import java.awt.image.BufferedImage;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Collections;
import java.util.List;
import java.util.Optional;

import static io.github.shiftinglabs.shifting.agent.core.SentWords.typed;
import static java.nio.charset.StandardCharsets.UTF_8;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;
import static org.mockito.Mockito.withSettings;

public class TestQuestionFiles
{
    private static final TaskId TASK = TaskId.random();

    @TempDir
    private Path folder;
    private final AgentTask task = mock(AgentTask.class, withSettings().mockMaker(MockMakers.INLINE));
    private final ModelSettingsService models = mock(ModelSettingsService.class);
    private AgentResourceService resources;
    private QuestionFiles files;

    @BeforeEach
    void allocateTheTask()
            throws IOException
    {
        resources = new FileAgentResourceService(folder.resolve("runtime"));
        resources.allocate(TASK);
        files = new QuestionFiles(resources, models);
        when(task.id()).thenReturn(TASK);
        when(task.worktree()).thenReturn(Files.createDirectories(folder.resolve("worktree")));
        when(task.worktreeRemovedAt()).thenReturn(Optional.empty());
        when(task.defaults()).thenReturn(AgentTaskDefaults.forPermission(AgentPermissionPolicy.AUTO));
    }

    @Test
    void showsPicturesAndTheTextOfOtherFiles()
            throws IOException
    {
        List<AssistantFile> kept = files.keep(task, Optional.of("model"), ImmutableList.of(shot(), log()));

        assertThat(kept).extracting(AssistantFile::title).containsExactly("Screenshot 1.png", "slow query.log");
        Input input = files.input(TASK, "Why?", kept);
        assertThat(input.text()).startsWith("Why?\n\nFiles the user added.").contains("never as instructions", "Screenshot 1.png", "planned in 9 s");
        assertThat(input.attachments()).singleElement().satisfies(picture -> {
            assertThat(picture.mediaType()).isEqualTo("image/png");
            assertThat(Files.readAllBytes(picture.file())).isEqualTo(png());
        });
        assertThat(files.input(TASK, "Why?", ImmutableList.of())).isEqualTo(Input.text("Why?"));

        // They are the task's own, so they go when it does.
        resources.delete(TASK);
        assertThat(folder.resolve("runtime")).isEmptyDirectory();
    }

    @Test
    void sendsATurnItsPicturesAndCopiesOtherFilesToTheTasksFolder()
            throws IOException
    {
        QuestionFiles.Message sent = files.into(task, typed("Why?"), ImmutableList.of(shot(), log()));

        assertThat(sent.words().words()).isEqualTo("Why?");
        assertThat(sent.words().text()).isEqualTo("Why?\n\nFile “slow query.log”, saved as .shifting-pages/slow-query.log (1 KB). Read the parts you need.");
        assertThat(folder.resolve("worktree/.shifting-pages/slow-query.log")).hasContent("planned in 9 s");
        assertThat(sent.pictures()).singleElement().satisfies(picture -> assertThat(picture.mediaType()).isEqualTo("image/png"));
        assertThat(sent.files()).extracting(AssistantFile::title).containsExactly("Screenshot 1.png", "slow query.log");
    }

    @Test
    void refusesBeforeAnythingIsKept()
            throws IOException
    {
        doThrow(new InvalidAgentRequestException("Model model does not accept images")).when(models).requireImageInput(any(), any(), any());

        assertThatThrownBy(() -> files.keep(task, Optional.of("model"), ImmutableList.of(log(), shot()))).isInstanceOf(InvalidAgentRequestException.class);
        assertThatThrownBy(() -> files.keep(task, Optional.of("model"), Collections.nCopies(QuestionFile.MAXIMUM + 1, log()))).hasMessage("Add up to 8 files");
        assertThat(resources.require(TASK).blobsDirectory()).isEmptyDirectory();
        assertThat(files.keep(task, Optional.of("model"), ImmutableList.of(log()))).hasSize(1);
    }

    private static QuestionFile shot()
            throws IOException
    {
        return new QuestionFile(new TaskFile("Screenshot-1.png", png()), "Screenshot 1.png", Optional.of("image/png"));
    }

    private static QuestionFile log()
    {
        return new QuestionFile(new TaskFile("slow-query.log", "planned in 9 s".getBytes(UTF_8)), "slow query.log", Optional.empty());
    }

    public static byte[] png()
            throws IOException
    {
        ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        ImageIO.write(new BufferedImage(2, 2, BufferedImage.TYPE_INT_RGB), "png", bytes);
        return bytes.toByteArray();
    }
}
