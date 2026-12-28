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
import io.github.shiftinglabs.shifting.remote.protocol.ChatFrame.Message.Event;
import io.github.shiftinglabs.shifting.remote.protocol.ChatFrame.Work;
import jakarta.persistence.Column;
import jakarta.persistence.Convert;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.Id;
import jakarta.persistence.Index;
import jakarta.persistence.Table;
import lombok.AccessLevel;
import lombok.Getter;
import org.hibernate.annotations.ColumnDefault;

import java.util.Optional;
import java.util.UUID;

import static java.util.Objects.requireNonNull;

/**
 * A message as it stands. One withheld goes to its sender's devices alone: for good where the other had blocked the sender or hasn't
 * accepted the request the sender already sent, and until the two are friends where the other takes no messages from anyone else.
 */
@Entity
@Table(name = "chat_message", indexes = {
        @Index(name = "ux_chat_message_number", columnList = "conversation_id, number", unique = true),
        @Index(name = "ix_chat_message_change", columnList = "conversation_id, change_number"),
        @Index(name = "ix_chat_message_thread", columnList = "thread, number"),
        // A page of what's outside threads: with the numbers alone it went through every reply between them, which stopped everyone's chat for a while.
        @Index(name = "ix_chat_message_outside", columnList = "conversation_id, thread, number"),
        @Index(name = "ix_chat_message_pinned", columnList = "conversation_id, pinned_at"),
        @Index(name = "ix_chat_message_sent", columnList = "sent_at"),
        @Index(name = "ix_chat_message_work_on", columnList = "work_on")})
@Getter
public class ChatMessageEntity
{
    @Id
    private String id;

    @Column(name = "conversation_id", nullable = false)
    private String conversationId;

    @Column(nullable = false)
    private long number;

    @Column(name = "change_number", nullable = false)
    private long change;

    @Column(name = "from_id", nullable = false)
    private String fromId;

    @Column(nullable = false, length = ChatFrame.MAX_TEXT)
    private String text;

    /** What it says in a memo, where the text is empty: only its person's devices can open it. */
    @Getter(AccessLevel.NONE)
    @Column(length = ChatFrame.MAX_SEALED)
    private String sealed;

    @Getter(AccessLevel.NONE)
    @Column(name = "reply_to")
    private String replyTo;

    /** The message whose thread it's in. */
    @Getter(AccessLevel.NONE)
    @Column
    private String thread;

    /** The review comment on GitHub its sender also posted it as. */
    @Getter(AccessLevel.NONE)
    @Column
    private String posted;

    @Getter(AccessLevel.NONE)
    @Enumerated(EnumType.STRING)
    @Column
    private Event event;

    @Column(name = "sent_at", nullable = false)
    private long sentAt;

    @Getter(AccessLevel.NONE)
    @Column(name = "edited_at")
    private Long editedAt;

    @Column(nullable = false)
    private boolean deleted;

    @Column(nullable = false)
    private boolean withheld;

    /** It's withheld only until they're friends. */
    @Column(name = "until_friends", nullable = false)
    @ColumnDefault("false")
    private boolean untilFriends;

    /** Who pinned it for everyone in its conversation, and when. */
    @Getter(AccessLevel.NONE)
    @Column(name = "pinned_by")
    private String pinnedBy;

    @Getter(AccessLevel.NONE)
    @Column(name = "pinned_at")
    private Long pinnedAt;

    /** How far its sender's work is, which it shows instead of words. */
    @Getter(AccessLevel.NONE)
    @Convert(converter = WorkConverter.class)
    @Column(length = WorkConverter.MOST)
    private Work work;

    /** The device that says so, while its work goes on and the device is here. */
    @Getter(AccessLevel.NONE)
    @Column(name = "work_on")
    private String workOn;

    protected ChatMessageEntity() {}

    public ChatMessageEntity(UUID id, String conversationId, long number, long change, String fromId, String text, Optional<UUID> replyTo, long sentAt, boolean withheld)
    {
        this.id = id.toString();
        this.conversationId = requireNonNull(conversationId, "conversationId is null");
        this.number = number;
        this.change = change;
        this.fromId = requireNonNull(fromId, "fromId is null");
        this.text = requireNonNull(text, "text is null");
        this.replyTo = replyTo.map(UUID::toString).orElse(null);
        this.sentAt = sentAt;
        this.withheld = withheld;
    }

    /** What someone did to a group, in its General topic or the topic it's about, or to the message it's {@code about}. */
    public static ChatMessageEntity event(String conversationId, long number, long change, String fromId, Event event, String text, Optional<UUID> about, long now,
            boolean withheld)
    {
        ChatMessageEntity message = new ChatMessageEntity(UUID.randomUUID(), conversationId, number, change, fromId, text, about, now, withheld);
        message.event = requireNonNull(event, "event is null");
        return message;
    }

    /** A message that shows how far work is, as this device of its sender's says. */
    public static ChatMessageEntity work(UUID id, String conversationId, long number, long change, String fromId, Work work, UUID deviceId, long now, boolean withheld)
    {
        // The words are for a server set back to before it knew of work, which reads no message without any.
        ChatMessageEntity message = new ChatMessageEntity(id, conversationId, number, change, fromId, "Works on " + work.pull(), Optional.empty(), now, withheld);
        message.show(work, deviceId);
        return message;
    }

    public Optional<Work> getWork()
    {
        return Optional.ofNullable(work);
    }

    public Optional<UUID> getWorkOn()
    {
        return Optional.ofNullable(workOn).map(UUID::fromString);
    }

    /** How far the work is by now, as this device says. */
    public void show(Work work, UUID deviceId, long now)
    {
        show(work, deviceId);
        this.editedAt = now;
    }

    private void show(Work work, UUID deviceId)
    {
        this.work = requireNonNull(work, "work is null");
        this.workOn = work.now().isPresent() ? deviceId.toString() : null;
    }

    /** The device is gone since then, and says nothing until it's back. */
    public void away(long since)
    {
        this.work = work.away(since);
        this.workOn = null;
    }

    /** Its sender may say no more here. */
    public void unshare(long now)
    {
        this.work = work.unshared(now);
        this.workOn = null;
    }

    public Optional<String> getSealed()
    {
        return Optional.ofNullable(sealed);
    }

    public void seal(String sealed)
    {
        this.sealed = requireNonNull(sealed, "sealed is null");
    }

    public Optional<Event> getEvent()
    {
        return Optional.ofNullable(event);
    }

    public Optional<String> getThread()
    {
        return Optional.ofNullable(thread);
    }

    public void inThread(String thread)
    {
        this.thread = requireNonNull(thread, "thread is null");
    }

    public Optional<String> getPosted()
    {
        return Optional.ofNullable(posted);
    }

    public void posted(String url)
    {
        this.posted = requireNonNull(url, "url is null");
    }

    public Optional<UUID> getReplyTo()
    {
        return Optional.ofNullable(replyTo).map(UUID::fromString);
    }

    public Optional<Long> getEditedAt()
    {
        return Optional.ofNullable(editedAt);
    }

    public void keepUntilFriends()
    {
        this.untilFriends = true;
    }

    /** The other sees it from now on. */
    public void release()
    {
        this.withheld = false;
        this.untilFriends = false;
    }

    /** The conversation's latest change touched it. */
    public void changed(long change)
    {
        this.change = change;
    }

    public void edit(String text, long now)
    {
        this.text = requireNonNull(text, "text is null");
        this.editedAt = now;
    }

    public void delete()
    {
        this.text = "";
        this.sealed = null;
        this.posted = null;
        this.work = null;
        this.workOn = null;
        this.deleted = true;
        unpin();
    }

    public record Pin(String byId, long at) {}

    public Optional<Pin> getPin()
    {
        return Optional.ofNullable(pinnedAt).map(at -> new Pin(pinnedBy, at));
    }

    public void pin(String byId, long now)
    {
        this.pinnedBy = requireNonNull(byId, "byId is null");
        this.pinnedAt = now;
    }

    public void unpin()
    {
        this.pinnedBy = null;
        this.pinnedAt = null;
    }
}
