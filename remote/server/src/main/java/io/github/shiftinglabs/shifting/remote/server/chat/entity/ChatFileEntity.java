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
package io.github.shiftinglabs.shifting.remote.server.chat.entity;

import io.github.shiftinglabs.shifting.remote.protocol.ChatFrame;
import io.github.shiftinglabs.shifting.remote.protocol.ChatFrame.File;
import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Index;
import jakarta.persistence.Table;
import lombok.AccessLevel;
import lombok.Getter;

import java.util.Optional;
import java.util.UUID;

import static com.google.common.base.Preconditions.checkState;
import static java.util.Objects.requireNonNull;

/**
 * A file someone sends, whose bytes are on disk. It's in no message until all of it is here and its sender's app names it in one, and from
 * then on it goes with that message.
 */
@Entity
@Table(name = "chat_file", indexes = {
        @Index(name = "ix_chat_file_account", columnList = "account_id"),
        @Index(name = "ix_chat_file_message", columnList = "message_id, place"),
        @Index(name = "ix_chat_file_conversation", columnList = "conversation_id")})
@Getter
public class ChatFileEntity
{
    @Id
    private String id;

    @Column(name = "account_id", nullable = false)
    private String accountId;

    @Column(nullable = false)
    private long size;

    /** The bytes of the small picture beside it, or 0. */
    @Column(name = "small_size", nullable = false)
    private long smallSize;

    @Column(name = "started_at", nullable = false)
    private long startedAt;

    @Getter(AccessLevel.NONE)
    @Column(name = "message_id")
    private String messageId;

    /** Its message's. */
    @Column(name = "conversation_id")
    private String conversationId;

    /** Where it is among its message's files. */
    @Column(nullable = false)
    private int place;

    @Column(length = ChatFrame.MAX_FILE_NAME)
    private String name;

    /** A picture's, in pixels. */
    @Column
    private Integer width;

    @Column
    private Integer height;

    /** The first of its words, and how many lines it has. */
    @Column(length = ChatFrame.MAX_START)
    private String start;

    @Column
    private Integer lines;

    protected ChatFileEntity() {}

    public ChatFileEntity(UUID id, String accountId, long size, long now)
    {
        this.id = id.toString();
        this.accountId = requireNonNull(accountId, "accountId is null");
        this.size = size;
        this.startedAt = now;
    }

    public Optional<String> getMessageId()
    {
        return Optional.ofNullable(messageId);
    }

    public void small(long size)
    {
        this.smallSize = size;
    }

    /** It's in a message from now on, as a picture only if it is one. */
    public void attach(ChatMessageEntity message, int place, File file, boolean picture)
    {
        checkState(messageId == null, "In a message already");
        this.messageId = message.getId();
        this.conversationId = message.getConversationId();
        this.place = place;
        this.name = file.name();
        file.picture().filter(size -> picture).ifPresent(size -> {
            this.width = size.width();
            this.height = size.height();
        });
        file.words().ifPresent(words -> {
            this.start = words.start();
            this.lines = words.lines();
        });
    }

    /** As its message has it. */
    public File file()
    {
        return new File(UUID.fromString(id), name, size, Optional.ofNullable(width).map(wide -> new File.Picture(wide, height)),
                Optional.ofNullable(start).map(words -> new File.Words(words, lines)));
    }
}
