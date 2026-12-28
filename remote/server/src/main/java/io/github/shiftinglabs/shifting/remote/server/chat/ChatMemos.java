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

import com.google.common.collect.ImmutableList;
import io.github.shiftinglabs.shifting.remote.protocol.ChatFrame;
import io.github.shiftinglabs.shifting.remote.protocol.ChatFrame.Delete;
import io.github.shiftinglabs.shifting.remote.protocol.ChatFrame.Edit;
import io.github.shiftinglabs.shifting.remote.protocol.ChatFrame.Memo;
import io.github.shiftinglabs.shifting.remote.protocol.ChatFrame.Older;
import io.github.shiftinglabs.shifting.remote.protocol.ChatFrame.Pin;
import io.github.shiftinglabs.shifting.remote.protocol.ChatFrame.Send;
import io.github.shiftinglabs.shifting.remote.server.chat.Chats.Out;
import io.github.shiftinglabs.shifting.remote.server.chat.Chats.Tell;
import io.github.shiftinglabs.shifting.remote.server.chat.entity.ChatConversationEntity;
import io.github.shiftinglabs.shifting.remote.server.chat.entity.ChatMemberEntity;
import io.github.shiftinglabs.shifting.remote.server.chat.entity.ChatMessageEntity;
import io.github.shiftinglabs.shifting.remote.server.chat.repository.ChatConversationRepository;
import io.github.shiftinglabs.shifting.remote.server.chat.repository.ChatMemberRepository;
import io.github.shiftinglabs.shifting.remote.server.chat.repository.ChatMessageRepository;
import org.springframework.stereotype.Component;

import java.util.Optional;
import java.util.UUID;

import static java.util.Objects.requireNonNull;

/**
 * Each person's memo: what they write and add for themself. It's a conversation they're alone in, so nobody else hears it, and what's in it
 * comes sealed by their devices, so whoever runs the server sees only when something came and how large it is.
 */
@Component
class ChatMemos
{
    private final ChatConversationRepository conversations;
    private final ChatMemberRepository members;
    private final ChatMessageRepository messages;
    private final ChatMessages talk;

    ChatMemos(ChatConversationRepository conversations, ChatMemberRepository members, ChatMessageRepository messages, ChatMessages talk)
    {
        this.conversations = requireNonNull(conversations, "conversations is null");
        this.members = requireNonNull(members, "members is null");
        this.messages = requireNonNull(messages, "messages is null");
        this.talk = requireNonNull(talk, "talk is null");
    }

    /** Starts a person's memo with their chat. Its ID is the server's, as one an app chose could be somebody else's. */
    void open(String accountId, long now, Out out)
    {
        if (conversations.findByFoundBy(key(accountId)).isEmpty()) {
            ChatConversationEntity memo = conversations.save(new ChatConversationEntity(UUID.randomUUID(), accountId, accountId, now));
            // Not accepted, which keeps it out of searches and lists of files: the server can't read what's in it.
            members.save(new ChatMemberEntity(memo.getId(), accountId, false, true));
            out.changed.add(accountId);
        }
    }

    Optional<Memo> of(String accountId)
    {
        return conversations.findByFoundBy(key(accountId)).filter(memo -> isOf(accountId, memo))
                .flatMap(memo -> talk.github(accountId).map(github -> new Memo(UUID.fromString(memo.getId()), github)));
    }

    /** Whether a frame is about this person's memo, which this then does. One that's sealed belongs nowhere else, so then it changes nothing. */
    boolean talk(String accountId, ChatFrame frame, long now, Out out)
    {
        Optional<ChatConversationEntity> found = talk.conversationOf(frame).flatMap(conversations::findById).filter(conversation -> isOf(accountId, conversation));
        found.ifPresent(memo -> {
            switch (frame) {
                case Send send -> send.sealed().ifPresent(sealed -> {
                    ChatMessageEntity note = new ChatMessageEntity(send.id(), memo.getId(), memo.nextNumber(), memo.nextChange(), accountId, "", Optional.empty(), now, false);
                    note.seal(sealed);
                    talk.attach(note, send, out);
                    tell(messages.save(note), out);
                });
                case Edit edit -> edit.sealed().ifPresent(sealed -> note(edit.id()).ifPresent(note -> change(memo, note, () -> {
                    note.edit("", now);
                    note.seal(sealed);
                }, out)));
                case Delete delete -> note(delete.id()).ifPresent(note -> change(memo, note, () -> talk.delete(note, out), out));
                case Pin pin -> note(pin.id()).filter(note -> talk.pin(note, accountId, pin.pinned(), now)).ifPresent(note -> out.tells.add(new Tell(accountId, pins(memo))));
                case Older older -> out.answers.add(talk.older(memo.getId(), accountId, older));
                default -> {}
            }
        });
        return found.isPresent() || frame instanceof Send send && send.sealed().isPresent() || frame instanceof Edit edit && edit.sealed().isPresent();
    }

    /** One change to a message in its sender's memo, which their devices hear; false when it's in none, and then nothing changed. */
    boolean change(ChatMessageEntity message, Runnable apply, Out out)
    {
        Optional<ChatConversationEntity> memo = conversations.findById(message.getConversationId()).filter(conversation -> isOf(message.getFromId(), conversation));
        memo.ifPresent(in -> change(in, message, apply, out));
        return memo.isPresent();
    }

    /** What changed in this person's memo since the change the device holds. False when this isn't it. */
    boolean catchUp(String accountId, UUID id, Optional<Long> seen, Out out)
    {
        Optional<ChatConversationEntity> found = conversations.findById(id.toString()).filter(conversation -> isOf(accountId, conversation));
        found.ifPresent(memo -> {
            talk.since(memo, accountId, seen).ifPresent(out.answers::add);
            out.answers.add(pins(memo));
        });
        return found.isPresent();
    }

    private void change(ChatConversationEntity memo, ChatMessageEntity note, Runnable apply, Out out)
    {
        apply.run();
        note.changed(memo.nextChange());
        tell(note, out);
    }

    private void tell(ChatMessageEntity note, Out out)
    {
        out.tells.addAll(talk.news(note.getConversationId(), ImmutableList.of(note), ImmutableList.of(note.getFromId())));
    }

    private ChatFrame.Pins pins(ChatConversationEntity memo)
    {
        return talk.pins(memo.getId(), any -> true);
    }

    private Optional<ChatMessageEntity> note(UUID id)
    {
        return messages.findById(id.toString()).filter(note -> !note.isDeleted());
    }

    private static boolean isOf(String accountId, ChatConversationEntity conversation)
    {
        return conversation.getGroupId().isEmpty() && conversation.getFoundBy().equals(key(accountId));
    }

    private static String key(String accountId)
    {
        return ChatConversationEntity.pair(accountId, accountId);
    }
}
