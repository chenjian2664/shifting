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
import com.google.common.collect.ImmutableMap;
import com.google.common.collect.ImmutableSet;
import io.github.shiftinglabs.shifting.remote.protocol.ChatFrame;
import io.github.shiftinglabs.shifting.remote.protocol.ChatFrame.File;
import io.github.shiftinglabs.shifting.remote.protocol.ChatFrame.Judge;
import io.github.shiftinglabs.shifting.remote.protocol.ChatFrame.Judge.Verdict;
import io.github.shiftinglabs.shifting.remote.protocol.ChatFrame.Report;
import io.github.shiftinglabs.shifting.remote.protocol.ChatFrame.Reported;
import io.github.shiftinglabs.shifting.remote.protocol.ChatFrame.Reported.Standing;
import io.github.shiftinglabs.shifting.remote.protocol.ChatFrame.Reports;
import io.github.shiftinglabs.shifting.remote.protocol.ChatFrame.Reports.Waiting.Subject;
import io.github.shiftinglabs.shifting.remote.protocol.ChatFrame.Reports.Where;
import io.github.shiftinglabs.shifting.remote.protocol.GitHubUser;
import io.github.shiftinglabs.shifting.remote.server.chat.Chats.Out;
import io.github.shiftinglabs.shifting.remote.server.chat.entity.ChatConversationEntity;
import io.github.shiftinglabs.shifting.remote.server.chat.entity.ChatMessageEntity;
import io.github.shiftinglabs.shifting.remote.server.chat.entity.ChatReportEntity;
import io.github.shiftinglabs.shifting.remote.server.chat.entity.ChatReportEntity.By;
import io.github.shiftinglabs.shifting.remote.server.chat.entity.ChatReportEntity.Line;
import io.github.shiftinglabs.shifting.remote.server.chat.entity.ChatRequestEntity;
import io.github.shiftinglabs.shifting.remote.server.chat.repository.ChatConversationRepository;
import io.github.shiftinglabs.shifting.remote.server.chat.repository.ChatGroupMemberRepository;
import io.github.shiftinglabs.shifting.remote.server.chat.repository.ChatGroupRepository;
import io.github.shiftinglabs.shifting.remote.server.chat.repository.ChatMessageRepository;
import io.github.shiftinglabs.shifting.remote.server.chat.repository.ChatReportRepository;
import io.github.shiftinglabs.shifting.remote.server.chat.repository.ChatRequestRepository;
import io.github.shiftinglabs.shifting.remote.server.entity.AccountEntity;
import io.github.shiftinglabs.shifting.remote.server.repository.AccountRepository;
import org.springframework.data.domain.Limit;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageRequest;
import org.springframework.stereotype.Component;

import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.OptionalInt;
import java.util.Set;
import java.util.UUID;
import java.util.function.Consumer;
import java.util.stream.Stream;

import static com.google.common.collect.ImmutableList.toImmutableList;
import static com.google.common.collect.ImmutableMap.toImmutableMap;
import static com.google.common.collect.ImmutableSet.toImmutableSet;
import static java.lang.Math.toIntExact;
import static java.util.Objects.requireNonNull;
import static java.util.function.Function.identity;

/**
 * What people report to the server's admins, and what the admins decide. An admin reads a copy of the reported message and of up to
 * {@link ChatFrame#MAX_BEFORE} before it, never the rest of the chat, and hears of no report about themself. Who's reported isn't told.
 */
@Component
class ChatReports
{
    static final int REPORTS_PER_DAY = 30;
    private static final long DAY = 24 * 3_600_000L;
    /** A report an admin decided on goes after this long. */
    static final long KEPT = 90 * DAY;
    /** Waiting reports and request notes share a frame with the decisions. Each character can take six bytes of the 6 MB a Mac accepts. */
    private static final int MOST_HEARD = 500_000;

    private final AccountRepository accounts;
    private final ChatReportRepository reports;
    private final ChatMessageRepository messages;
    private final ChatRequestRepository requests;
    private final ChatConversationRepository conversations;
    private final ChatGroupRepository groups;
    private final ChatGroupMemberRepository groupMembers;
    private final ChatFiles files;

    ChatReports(AccountRepository accounts, ChatReportRepository reports, ChatMessageRepository messages, ChatRequestRepository requests,
            ChatConversationRepository conversations, ChatGroupRepository groups, ChatGroupMemberRepository groupMembers, ChatFiles files)
    {
        this.accounts = requireNonNull(accounts, "accounts is null");
        this.reports = requireNonNull(reports, "reports is null");
        this.messages = requireNonNull(messages, "messages is null");
        this.requests = requireNonNull(requests, "requests is null");
        this.conversations = requireNonNull(conversations, "conversations is null");
        this.groups = requireNonNull(groups, "groups is null");
        this.groupMembers = requireNonNull(groupMembers, "groupMembers is null");
        this.files = requireNonNull(files, "files is null");
    }

    /** The server's admins who have chat, so who judge reports. */
    List<AccountEntity> admins()
    {
        return accounts.findByAdminTrueOrderByJoinedAt().stream().filter(admin -> admin.getGitHub().isPresent()).collect(toImmutableList());
    }

    /**
     * Keeps a report of a message or of whoever it's about, unless there's no other admin to judge it, its person reported that message
     * before, or it's their 31st today. Everyone who reports the same thing while it waits is on one.
     */
    void report(String accountId, String aboutId, Optional<ChatMessageEntity> message, Report report, long now, Out out)
    {
        Optional<String> messageId = message.map(ChatMessageEntity::getId);
        List<AccountEntity> admins = admins();
        List<ChatReportEntity> theirs = reports.reportedBy(accountId);
        if (admins.stream().allMatch(admin -> admin.getId().equals(aboutId)) || reports.countReportedBy(accountId, now - DAY) >= REPORTS_PER_DAY ||
                messageId.isPresent() && theirs.stream().anyMatch(known -> known.getMessageId().equals(messageId))) {
            return;
        }
        messageId.map(reports::findByMessageIdAndVerdictNull).orElseGet(() -> reports.findByAboutIdAndMessageIdNullAndVerdictNull(aboutId))
                .orElseGet(() -> {
                    ChatReportEntity first = reports.save(new ChatReportEntity(aboutId, messageId, message.flatMap(this::where),
                            message.map(reported -> lines(accountId, reported)).orElseGet(() -> note(aboutId, accountId, now)), now));
                    files.copy(first, theirs);
                    return first;
                })
                .add(new By(accountId, report.reason(), report.note().orElse(null), now));
        out.changed.add(accountId);
        tellAdmins(out);
    }

    /**
     * An admin's verdict on a report of someone else. Deleting takes the message back for everyone. Suspending keeps its writer's devices off
     * the server, ends every report of them, and never takes another admin.
     */
    void judge(AccountEntity admin, Judge judge, long now, Consumer<ChatMessageEntity> delete, Out out)
    {
        Optional<ChatReportEntity> found = reports.findById(judge.report().toString()).filter(report -> admin.isAdmin() && !report.getAboutId().equals(admin.getId()));
        if (found.isEmpty()) {
            return;
        }
        ChatReportEntity report = found.get();
        AccountEntity about = accounts.findById(report.getAboutId()).orElseThrow();
        Consumer<ChatReportEntity> end = ended -> {
            ended.judge(judge.verdict(), admin.getId(), now);
            files.deleteCopies(ImmutableList.of(ended.getId()));
            ended.getBy().forEach(by -> out.changed.add(by.accountId()));
        };
        switch (judge.verdict()) {
            case DELETE, DISMISS -> {
                if (report.getVerdict().isPresent()) {
                    // Another admin was first.
                    return;
                }
                if (judge.verdict() == Verdict.DELETE) {
                    report.getMessageId().flatMap(messages::findById).filter(message -> !message.isDeleted()).ifPresent(delete);
                }
                end.accept(report);
            }
            case SUSPEND -> {
                if (about.isAdmin() || about.isSuspended()) {
                    return;
                }
                about.suspend(now);
                Stream.concat(Stream.of(report), reports.findByAboutId(about.getId()).stream().filter(waiting -> waiting.getVerdict().isEmpty())).distinct().forEach(end);
            }
            case LET_IN -> about.unsuspend();
        }
        // The server looks at their devices again, and so cuts them off.
        out.changed.add(about.getId());
        tellAdmins(out);
    }

    /** The admins hear it when a message goes that a report waits about, for there's nothing left to delete. */
    void deleted(UUID messageId, Out out)
    {
        if (reports.findByMessageIdAndVerdictNull(messageId.toString()).isPresent()) {
            tellAdmins(out);
        }
    }

    /** The messages a person reported that are still there, and how it stands with each. */
    List<Reported> reported(String accountId)
    {
        return reports.reportedBy(accountId).stream()
                .filter(report -> report.getMessageId().isPresent() && report.getVerdict().filter(Verdict.DELETE::equals).isEmpty())
                .map(report -> new Reported(UUID.fromString(report.getMessageId().orElseThrow()),
                        report.getVerdict().map(verdict -> verdict == Verdict.SUSPEND ? Standing.SUSPENDED : Standing.LEFT).orElse(Standing.WAITING)))
                .collect(toImmutableList());
    }

    /** An admin sees the latest decisions plus one page of older suspensions, so unrelated decisions can't crowd them out. */
    Reports reports(String adminId, List<ChatFrame.Request> received, List<ChatFrame.Request> sent)
    {
        List<ChatReportEntity> all = reports.findByAboutIdNotAndVerdictNullOrderByReportedAtDesc(adminId, Limit.of(Reports.MOST));
        Map<String, Map<String, ImmutableList<File>>> copies = files.copies(all.stream().map(ChatReportEntity::getId).toList());
        List<ChatReportEntity> waiting = fitting(all, copies, received, sent);
        List<ChatReportEntity> recent = reports.recent(adminId, Limit.of(Reports.MOST));
        Page<ChatReportEntity> older = recent.size() == Reports.MOST ? after(adminId, recent.getLast()) : Page.empty();
        List<ChatReportEntity> done = Stream.concat(recent.stream(), older.stream()).collect(toImmutableList());
        Map<String, AccountEntity> people = people(waiting, done);
        Set<String> there = messages.findAllById(waiting.stream().flatMap(report -> report.getMessageId().stream()).toList()).stream()
                .filter(message -> !message.isDeleted())
                .map(ChatMessageEntity::getId)
                .collect(toImmutableSet());
        return new Reports(
                waiting.stream()
                        .map(report -> {
                            AccountEntity about = people.get(report.getAboutId());
                            return new Reports.Waiting(UUID.fromString(report.getId()), github(about), about.getJoinedAt(), groupMembers.countByAccountId(about.getId()),
                                    about.isSuspended(), report.getMessageId().map(id -> there.contains(id) ? Subject.MESSAGE : Subject.DELETED)
                                            .orElse(report.getLines().isEmpty() ? Subject.PERSON : Subject.REQUEST), report.getWhere(),
                                    report.getLines().stream()
                                            .map(line -> new Reports.Said(github(people.get(line.fromId())), line.text(), line.sentAt(),
                                                    copies.getOrDefault(report.getId(), ImmutableMap.of()).getOrDefault(line.messageId(), ImmutableList.of())))
                                            .collect(toImmutableList()),
                                    report.getBy().stream()
                                            .map(by -> new Reports.By(github(people.get(by.accountId())), by.reason(), Optional.ofNullable(by.note()), by.at()))
                                            .collect(toImmutableList()));
                        })
                        .collect(toImmutableList()),
                decisions(done, people),
                older.hasNext() ? OptionalInt.of(remaining(older)) : OptionalInt.empty());
    }

    Optional<ChatFrame.Suspensions> suspensions(String adminId, UUID after)
    {
        return reports.findById(after.toString())
                .filter(report -> report.getVerdict().isPresent() && !report.getAboutId().equals(adminId))
                .map(report -> {
                    Page<ChatReportEntity> page = after(adminId, report);
                    List<ChatReportEntity> done = page.getContent();
                    return new ChatFrame.Suspensions(after, decisions(done, people(ImmutableList.of(), done)), remaining(page));
                });
    }

    private Page<ChatReportEntity> after(String adminId, ChatReportEntity report)
    {
        return reports.suspended(adminId, report.getJudgedAt(), report.getId(), PageRequest.of(0, Reports.MOST));
    }

    private static int remaining(Page<ChatReportEntity> page)
    {
        return toIntExact(page.getTotalElements() - page.getNumberOfElements());
    }

    private Map<String, AccountEntity> people(List<ChatReportEntity> waiting, List<ChatReportEntity> done)
    {
        return accounts.findAllById(Stream.of(
                Stream.concat(waiting.stream(), done.stream()).map(ChatReportEntity::getAboutId),
                waiting.stream().flatMap(report -> report.getLines().stream()).map(Line::fromId),
                waiting.stream().flatMap(report -> report.getBy().stream()).map(By::accountId),
                done.stream().map(ChatReportEntity::getJudgedBy)).flatMap(identity()).collect(toImmutableSet())).stream()
                .collect(toImmutableMap(AccountEntity::getId, identity()));
    }

    private static List<Reports.Done> decisions(List<ChatReportEntity> done, Map<String, AccountEntity> people)
    {
        return done.stream().map(report -> {
            AccountEntity about = people.get(report.getAboutId());
            GitHubUser by = Optional.ofNullable(people.get(report.getJudgedBy())).flatMap(AccountEntity::getGitHub).orElse(ChatMessages.GHOST);
            return new Reports.Done(UUID.fromString(report.getId()), github(about), report.getVerdict().orElseThrow(), by, report.getJudgedAt(), about.isSuspended());
        }).collect(toImmutableList());
    }

    /** The first of these, up to {@link #MOST_HEARD}; the rest follow once those are decided. */
    static List<ChatReportEntity> fitting(List<ChatReportEntity> waiting, Map<String, Map<String, ImmutableList<File>>> copies,
            List<ChatFrame.Request> received, List<ChatFrame.Request> sent)
    {
        int notes = Stream.concat(received.stream(), sent.stream()).flatMap(request -> request.note().stream()).mapToInt(String::length).sum();
        int count = 0;
        for (int heard = 0; count < waiting.size(); count++) {
            ChatReportEntity report = waiting.get(count);
            heard += report.getLines().stream().mapToInt(line -> line.text().length()).sum() + report.getBy().size() * ChatFrame.MAX_NOTE +
                    copies.getOrDefault(report.getId(), ImmutableMap.of()).values().stream().mapToInt(ImmutableList::size).sum() * ChatFrame.MAX_FILE_NAME;
            // A long list of friend requests alone mustn't prevent an admin from deciding the first report.
            if (heard > MOST_HEARD || count > 0 && heard + notes > MOST_HEARD) {
                break;
            }
        }
        return waiting.subList(0, count);
    }

    /** Takes out what's about someone, what they reported, and what they wrote from the copies. */
    void forget(String accountId, Out out)
    {
        List<ChatReportEntity> about = reports.findByAboutId(accountId);
        files.deleteCopies(about.stream().map(ChatReportEntity::getId).toList());
        reports.deleteAll(about);
        for (ChatReportEntity report : Stream.concat(reports.reportedBy(accountId).stream(), reports.quoting(accountId).stream()).collect(toImmutableSet())) {
            report.forget(accountId);
            if (report.getBy().isEmpty() && report.getVerdict().isEmpty()) {
                // Nobody is behind it any more.
                files.deleteCopies(ImmutableList.of(report.getId()));
                reports.delete(report);
            }
        }
        tellAdmins(out);
    }

    /** Takes out what an admin decided on long ago. One of someone suspended stays without who reported it, so that they can be let back in. */
    void tidy(long now)
    {
        for (ChatReportEntity report : reports.findByJudgedAtLessThan(now - KEPT)) {
            if (accounts.findById(report.getAboutId()).filter(AccountEntity::isSuspended).isPresent()) {
                report.forgetReporters();
            }
            else {
                reports.delete(report);
            }
        }
    }

    private void tellAdmins(Out out)
    {
        admins().forEach(admin -> out.changed.add(admin.getId()));
    }

    /** The reported message as it is now, after what its reporter saw right before it, there or in its thread, each cut to its start. */
    private List<Line> lines(String accountId, ChatMessageEntity message)
    {
        Limit limit = Limit.of(ChatFrame.MAX_BEFORE);
        List<ChatMessageEntity> before = message.getThread()
                .map(thread -> Stream.concat(messages.inThread(message.getConversationId(), thread, message.getNumber(), limit).stream(), messages.findById(thread).stream())
                        .limit(ChatFrame.MAX_BEFORE)
                        .toList())
                .orElseGet(() -> messages.before(message.getConversationId(), accountId, message.getNumber(), limit));
        return Stream.concat(
                before.reversed().stream()
                        .filter(earlier -> !earlier.isDeleted() && earlier.getEvent().isEmpty() && earlier.getWork().isEmpty())
                        .map(earlier -> new Line(earlier.getFromId(), Chats.preview(earlier.getText()), earlier.getSentAt(), earlier.getId())),
                Stream.of(new Line(message.getFromId(), message.getText(), message.getSentAt(), message.getId())))
                .collect(toImmutableList());
    }

    /** The note of the friend request someone sent the person who reports them, if it waits and has one. */
    private List<Line> note(String fromId, String toId, long now)
    {
        return requests.findByFromIdAndToIdAndStateInAndAskedAtGreaterThan(fromId, toId, ImmutableSet.of(ChatRequestEntity.State.WAITING), now - Chats.REQUEST_LIFETIME).stream()
                .flatMap(request -> request.getNote().map(note -> new Line(fromId, note, request.getAskedAt(), null)).stream())
                .limit(1)
                .collect(toImmutableList());
    }

    private Optional<Where> where(ChatMessageEntity message)
    {
        ChatConversationEntity topic = conversations.findById(message.getConversationId()).orElseThrow();
        return topic.getGroupId().flatMap(groups::findById).map(group -> new Where(group.getName(), topic.getName()));
    }

    private static GitHubUser github(AccountEntity account)
    {
        return account.getGitHub().orElseThrow();
    }
}
