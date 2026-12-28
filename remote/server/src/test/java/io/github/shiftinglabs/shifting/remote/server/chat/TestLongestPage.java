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
package io.github.shiftinglabs.shifting.remote.server.chat;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.core.json.JsonWriteFeature;
import io.github.shiftinglabs.shifting.remote.protocol.ChatFrame;
import io.github.shiftinglabs.shifting.remote.protocol.ChatFrame.File;
import io.github.shiftinglabs.shifting.remote.protocol.ChatFrame.Message;
import io.github.shiftinglabs.shifting.remote.protocol.GitHubUser;
import io.github.shiftinglabs.shifting.remote.protocol.ServerFrame;
import io.github.shiftinglabs.shifting.remote.server.ServerSocket;
import io.github.shiftinglabs.shifting.support.JsonContracts;
import org.junit.jupiter.api.Test;

import java.util.Collections;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import java.util.stream.IntStream;
import java.util.stream.Stream;

import static org.assertj.core.api.Assertions.assertThat;

class TestLongestPage
{
    private static final long NOW = 1_800_000_000_000L;

    /** An app drops the connection at a longer frame, and would ask for the same page again and again, with none of its person's chats in between. */
    @Test
    void aPageOfTheLongestMessagesFitsInAFrame()
            throws JsonProcessingException
    {
        List<GitHubUser> people = IntStream.range(0, ChatFrame.MAX_PEOPLE).mapToObj(index -> new GitHubUser(99_999_999_000L + index, "x".repeat(39))).toList();
        List<File> files = Stream.generate(() -> new File(UUID.randomUUID(), "漢".repeat(ChatFrame.MAX_FILE_NAME), ChatFrame.MAX_FILE, Optional.empty(),
                Optional.of(new File.Words("漢".repeat(ChatFiles.MOST_WORDS / ChatFrame.MAX_FILES), Integer.MAX_VALUE)))).limit(ChatFrame.MAX_FILES).toList();
        int each = ChatFrame.MAX_PEOPLE / ChatMessages.MOST_EMOJI;
        List<Message.Reaction> reactions = IntStream.range(0, ChatMessages.MOST_EMOJI)
                .mapToObj(index -> new Message.Reaction(Character.toString(0x1F600 + index).repeat(32), people.subList(each * index, each * (index + 1)))).toList();
        Message longest = new Message(UUID.randomUUID(), NOW, NOW, people.getFirst(), "漢".repeat(ChatFrame.MAX_TEXT), true, Optional.of(UUID.randomUUID()),
                Optional.of(UUID.randomUUID()), Optional.of(new Message.Replies(Integer.MAX_VALUE, NOW, NOW, people.subList(0, 3))), List.of(people.getFirst().id()),
                Optional.of("https://github.com/" + "x".repeat(39) + "/" + "x".repeat(100) + "/pull/99999999#discussion_r99999999999"), Optional.empty(), NOW,
                Optional.of(NOW), false, reactions, files, Optional.empty(), Optional.empty());
        String page = JsonContracts.mapper().writerFor(ServerFrame.class).with(JsonWriteFeature.ESCAPE_NON_ASCII).writeValueAsString(new ServerFrame.Chat(
                new ChatFrame.Messages(UUID.randomUUID(), Optional.of(UUID.randomUUID()), Collections.nCopies(ChatFrame.MAX_PAGE, longest), true, Optional.of(NOW))));
        assertThat(page.length()).isGreaterThan(5_000_000).isLessThan(ServerSocket.MAX_FRAME_BYTES);

        List<File> sealedFiles = files.stream().map(file -> new File(file.id(), "sealed", ChatFrame.MAX_FILE, Optional.empty(), Optional.empty())).toList();
        Message sealed = new Message(UUID.randomUUID(), NOW, NOW, people.getFirst(), "", false, Optional.empty(), Optional.empty(), Optional.empty(), List.of(), Optional.empty(),
                Optional.empty(), NOW, Optional.of(NOW), false, List.of(), sealedFiles, Optional.of("x".repeat(ChatFrame.MAX_SEALED)), Optional.empty());
        String pins = JsonContracts.mapper().writerFor(ServerFrame.class).writeValueAsString(new ServerFrame.Chat(new ChatFrame.Pins(UUID.randomUUID(),
                Collections.nCopies(ChatFrame.MAX_PINS, new ChatFrame.Pins.Pinned(sealed, people.getFirst(), NOW)))));
        assertThat(pins.length()).isGreaterThan(3_000_000).isLessThan(ServerSocket.MAX_FRAME_BYTES);
    }
}
