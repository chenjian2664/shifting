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
import lombok.Getter;

import java.util.Optional;
import java.util.UUID;

/**
 * What a report keeps of a file in one of its messages: its name and size, and of a picture the small one, on disk under this ID. It
 * goes with the words beside it, and not with the message it came from.
 */
@Entity
@Table(name = "chat_report_file", indexes = @Index(name = "ix_chat_report_file_report", columnList = "report_id, place"))
@Getter
public class ChatReportFileEntity
{
    @Id
    private String id;

    @Column(name = "report_id", nullable = false)
    private String reportId;

    @Column(name = "message_id", nullable = false)
    private String messageId;

    @Column(name = "from_id", nullable = false)
    private String fromId;

    @Column(nullable = false)
    private int place;

    @Column(nullable = false, length = ChatFrame.MAX_FILE_NAME)
    private String name;

    @Column(nullable = false)
    private long size;

    @Column
    private Integer width;

    @Column
    private Integer height;

    protected ChatReportFileEntity() {}

    /** Without its {@code picture} it keeps the name, as of any other file. */
    public ChatReportFileEntity(String reportId, String messageId, ChatFileEntity copied, boolean picture)
    {
        this.id = UUID.randomUUID().toString();
        this.reportId = reportId;
        this.messageId = messageId;
        this.fromId = copied.getAccountId();
        this.place = copied.getPlace();
        this.name = copied.getName();
        this.size = copied.getSize();
        this.width = picture ? copied.getWidth() : null;
        this.height = picture ? copied.getHeight() : null;
    }

    public File file()
    {
        return new File(UUID.fromString(id), name, size, Optional.ofNullable(width).map(wide -> new File.Picture(wide, height)), Optional.empty());
    }
}
