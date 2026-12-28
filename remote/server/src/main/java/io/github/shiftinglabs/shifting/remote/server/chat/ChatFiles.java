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
import com.google.common.util.concurrent.Striped;
import io.github.shiftinglabs.shifting.remote.protocol.ChatFrame;
import io.github.shiftinglabs.shifting.remote.protocol.ChatFrame.File;
import io.github.shiftinglabs.shifting.remote.protocol.ChatFrame.ListFiles;
import io.github.shiftinglabs.shifting.remote.protocol.ChatFrame.ListFiles.Which;
import io.github.shiftinglabs.shifting.remote.protocol.ChatFrame.ListedFiles;
import io.github.shiftinglabs.shifting.remote.protocol.ChatFrame.Room;
import io.github.shiftinglabs.shifting.remote.protocol.GitHubUser;
import io.github.shiftinglabs.shifting.remote.server.RemoteServerProperties;
import io.github.shiftinglabs.shifting.remote.server.chat.entity.ChatConversationEntity;
import io.github.shiftinglabs.shifting.remote.server.chat.entity.ChatFileEntity;
import io.github.shiftinglabs.shifting.remote.server.chat.entity.ChatGroupEntity;
import io.github.shiftinglabs.shifting.remote.server.chat.entity.ChatMemberEntity;
import io.github.shiftinglabs.shifting.remote.server.chat.entity.ChatMessageEntity;
import io.github.shiftinglabs.shifting.remote.server.chat.entity.ChatReportEntity;
import io.github.shiftinglabs.shifting.remote.server.chat.entity.ChatReportFileEntity;
import io.github.shiftinglabs.shifting.remote.server.chat.repository.ChatConversationRepository;
import io.github.shiftinglabs.shifting.remote.server.chat.repository.ChatFileRepository;
import io.github.shiftinglabs.shifting.remote.server.chat.repository.ChatFileRepository.InMessage;
import io.github.shiftinglabs.shifting.remote.server.chat.repository.ChatGroupRepository;
import io.github.shiftinglabs.shifting.remote.server.chat.repository.ChatMemberRepository;
import io.github.shiftinglabs.shifting.remote.server.chat.repository.ChatMessageRepository;
import io.github.shiftinglabs.shifting.remote.server.chat.repository.ChatReportFileRepository;
import io.github.shiftinglabs.shifting.remote.server.chat.repository.ChatReportRepository;
import io.github.shiftinglabs.shifting.remote.server.entity.AccountEntity;
import io.github.shiftinglabs.shifting.remote.server.repository.AccountRepository;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.data.domain.PageRequest;
import org.springframework.data.domain.Pageable;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;

import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.ByteBuffer;
import java.nio.channels.FileChannel;
import java.nio.file.Files;
import java.nio.file.NoSuchFileException;
import java.nio.file.Path;
import java.nio.file.attribute.FileTime;
import java.time.Clock;
import java.util.Collection;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.locks.Lock;
import java.util.function.Predicate;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Collectors;
import java.util.stream.Stream;

import static com.google.common.collect.ImmutableList.toImmutableList;
import static com.google.common.collect.ImmutableMap.toImmutableMap;
import static com.google.common.collect.ImmutableSet.toImmutableSet;
import static java.nio.charset.StandardCharsets.ISO_8859_1;
import static java.nio.file.StandardCopyOption.REPLACE_EXISTING;
import static java.nio.file.StandardOpenOption.CREATE;
import static java.nio.file.StandardOpenOption.READ;
import static java.nio.file.StandardOpenOption.TRUNCATE_EXISTING;
import static java.nio.file.StandardOpenOption.WRITE;
import static java.util.Objects.requireNonNull;

/**
 * The pictures and files in messages, on disk beside the database, each under its ID. An app sends a file in pieces before the message
 * that names it, and asks how much is here to go on after a drop. Only who sees a message gets its files, and they're deleted with it; one no
 * message named within a day is too.
 */
@Component
public class ChatFiles
{
    private static final Logger log = LoggerFactory.getLogger(ChatFiles.class);
    /** The most a device sends at once, and gets at once. */
    static final int PIECE = 256 * 1024;
    static final int PIECE_OUT = 512 * 1024;
    /** The largest small picture. */
    static final int MOST_SMALL = 256 * 1024;
    /** So many files of one person at most, however small: what theirs take is added up for each new one. */
    public static final int MOST_OF_PERSON = 5_000;
    /** So many pictures in all that reports keep while they wait, each up to {@link #MOST_SMALL}. */
    public static final int MOST_COPIED = 2_000;
    /** And so many of them in what one person reported. */
    public static final int MOST_COPIED_FOR_ONE = 200;
    /** So many characters of first words with the files of one message at most: a page of messages has to fit in a frame. */
    static final int MOST_WORDS = 4 * ChatFrame.MAX_START;
    /** Left free on the disk, which the database needs too. */
    static final long LEFT_FREE = 1024L * 1024 * 1024;
    /** A file that no message names goes after this long. */
    static final long UNNAMED = 24 * 3_600_000L;
    /** What the database knows nothing of goes after this long: until then it may be the database that's wrong, such as an older copy. */
    static final long UNKNOWN = 7 * 24 * 3_600_000L;
    private static final String SMALL = ".small";
    /** How this server names a file: its ID, and for its small picture {@link #SMALL} behind it. */
    private static final Pattern OURS = Pattern.compile("([0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})(?:\\.small)?");
    /** A picture's name: it ends as one, or says nothing about what it is. */
    private static final Pattern PICTURE_NAME = Pattern.compile("(?i)[^.]*|.*\\.(a?png|jpe?g|jpe|jfif|gif|webp)");
    /** What apps draw, by how it starts: PNG, JPEG, GIF and WebP. */
    private static final Pattern PICTURE = Pattern.compile("\u0089PNG\r\n\u001a\n.*|\u00ff\u00d8\u00ff.*|GIF8[79]a.*|RIFF.{4}WEBP", Pattern.DOTALL);

    private final ChatFileRepository files;
    private final ChatReportFileRepository copies;
    private final ChatReportRepository reports;
    private final ChatMessageRepository messages;
    private final ChatMemberRepository members;
    private final ChatConversationRepository conversations;
    private final ChatGroupRepository groups;
    private final AccountRepository accounts;
    private final Path folder;
    /** Where what the database knows nothing of waits. */
    private final Path aside;
    private final long most;
    private final Clock clock;
    /** One for a file while a piece of it is written, so two sent at once don't both go at the same place. */
    private final Striped<Lock> writing = Striped.lock(64);

    public ChatFiles(ChatFileRepository files, ChatReportFileRepository copies, ChatReportRepository reports, ChatMessageRepository messages, ChatMemberRepository members,
            ChatConversationRepository conversations, ChatGroupRepository groups, AccountRepository accounts, RemoteServerProperties properties, Clock clock)
    {
        this.files = requireNonNull(files, "files is null");
        this.copies = requireNonNull(copies, "copies is null");
        this.reports = requireNonNull(reports, "reports is null");
        this.messages = requireNonNull(messages, "messages is null");
        this.members = requireNonNull(members, "members is null");
        this.conversations = requireNonNull(conversations, "conversations is null");
        this.groups = requireNonNull(groups, "groups is null");
        this.accounts = requireNonNull(accounts, "accounts is null");
        this.folder = Path.of(properties.files());
        this.aside = folder.resolveSibling(folder.getFileName() + "-unknown");
        // As apps count: a megabyte is a million bytes to people.
        this.most = properties.megabytesPerPerson() * 1_000_000L;
        this.clock = requireNonNull(clock, "clock is null");
    }

    /** Why the server takes no more of a file: it isn't its sender's to send, or no more fits, of that person's or on the disk. */
    public static final class Refused
            extends RuntimeException
    {
        public enum Why
        {
            NOT_YOURS, PERSON_FULL, DISK_FULL
        }

        private final Why why;

        Refused(Why why)
        {
            super(why.name(), null, false, false);
            this.why = why;
        }

        public Why why()
        {
            return why;
        }
    }

    /** How much room a person's files have; none where the server takes no files. */
    Optional<Room> room(String accountId)
    {
        return most > 0 ? Optional.of(new Room(files.used(accountId), most)) : Optional.empty();
    }

    /** A person's app starts sending a file, or goes on with one, or asks again about one whose message went out though the app didn't hear so. */
    @Transactional
    public void start(String accountId, UUID id, long size)
    {
        Optional<ChatFileEntity> known = files.findById(id.toString());
        if (known.isPresent()) {
            if (!known.get().getAccountId().equals(accountId) || known.get().getSize() != size) {
                throw new Refused(Refused.Why.NOT_YOURS);
            }
            return;
        }
        // Uploads and the private copies made for reports share the same names on disk.
        if (copies.existsById(id.toString()) || Files.exists(aside.resolve(id.toString())) || Files.exists(aside.resolve(id + SMALL))) {
            throw new Refused(Refused.Why.NOT_YOURS);
        }
        if (files.used(accountId) + size > most || files.countByAccountId(accountId) >= MOST_OF_PERSON) {
            throw new Refused(Refused.Why.PERSON_FULL);
        }
        if (free() - size < LEFT_FREE) {
            throw new Refused(Refused.Why.DISK_FULL);
        }
        files.save(new ChatFileEntity(id, accountId, size, clock.millis()));
        write(path(id.toString()), new byte[0]);
    }

    /** Takes a piece of a file that's started, if it goes right after what's here, and says how much of the file is here then. */
    public long append(UUID id, long size, long at, byte[] piece)
    {
        Lock lock = writing.get(id);
        lock.lock();
        try (FileChannel file = FileChannel.open(path(id.toString()), WRITE)) {
            long here = file.size();
            if (at != here || piece.length == 0 || here + piece.length > size) {
                return here;
            }
            if (free() < LEFT_FREE) {
                throw new Refused(Refused.Why.DISK_FULL);
            }
            for (ByteBuffer left = ByteBuffer.wrap(piece); left.hasRemaining(); ) {
                file.write(left, at + left.position());
            }
            if (file.size() == size) {
                // Its message goes out next, and says it's here.
                file.force(true);
            }
            return file.size();
        }
        catch (NoSuchFileException gone) {
            throw new Refused(Refused.Why.NOT_YOURS);
        }
        catch (IOException full) {
            throw new Refused(Refused.Why.DISK_FULL);
        }
        finally {
            lock.unlock();
        }
    }

    /** Takes the small picture beside a file, which stays as it is once that's in a message. */
    @Transactional
    public void small(String accountId, UUID id, byte[] picture)
    {
        ChatFileEntity file = own(accountId, id).orElseThrow(() -> new Refused(Refused.Why.NOT_YOURS));
        if (file.getMessageId().isPresent()) {
            return;
        }
        if (files.used(accountId) - file.getSmallSize() + picture.length > most) {
            throw new Refused(Refused.Why.PERSON_FULL);
        }
        if (free() < LEFT_FREE) {
            throw new Refused(Refused.Why.DISK_FULL);
        }
        file.small(picture.length);
        write(path(id + SMALL), picture);
    }

    /** Where a file is that a person may get: their own, or one in a message they see. */
    @Transactional(readOnly = true)
    public Optional<Path> find(String accountId, UUID id)
    {
        return files.findById(id.toString()).filter(file -> sees(accountId, file)).map(file -> path(file.getId())).filter(Files::exists);
    }

    /** Where the small picture beside such a file is, or the one a report keeps, for an admin who reads that report. */
    @Transactional(readOnly = true)
    public Optional<Path> findSmall(String accountId, UUID id)
    {
        return files.findById(id.toString()).filter(file -> file.getSmallSize() > 0 && sees(accountId, file)).map(ChatFileEntity::getId)
                .or(() -> copies.findById(id.toString()).filter(copy -> judges(accountId, copy)).map(ChatReportFileEntity::getId))
                .map(name -> path(name + SMALL)).filter(Files::exists);
    }

    private boolean sees(String accountId, ChatFileEntity file)
    {
        return file.getAccountId().equals(accountId) || file.getMessageId().flatMap(messages::findById)
                .filter(message -> !message.isWithheld() && members.existsById(ChatMemberEntity.id(message.getConversationId(), accountId)))
                .isPresent();
    }

    private boolean judges(String accountId, ChatReportFileEntity copy)
    {
        return accounts.findById(accountId).filter(AccountEntity::isAdmin).isPresent() &&
                reports.findById(copy.getReportId()).filter(report -> !report.getAboutId().equals(accountId)).isPresent();
    }

    /** Whether all of these are here, sent by this person, and in no message yet. */
    boolean here(String accountId, List<File> named)
    {
        return named.stream().allMatch(file -> files.findById(file.id().toString())
                .filter(kept -> kept.getAccountId().equals(accountId) && kept.getMessageId().isEmpty() && kept.getSize() == file.size() &&
                        size(path(kept.getId())) == file.size())
                .isPresent());
    }

    /**
     * Puts files that are {@link #here} in a message. One that says it's a picture and isn't, or whose name says it's something else once
     * it's saved, goes as any other file, and once their first words are {@link #MOST_WORDS too many}, the rest go without theirs.
     */
    void attach(ChatMessageEntity message, List<File> named)
    {
        int left = MOST_WORDS;
        for (int place = 0; place < named.size(); place++) {
            File file = named.get(place);
            ChatFileEntity kept = files.findById(file.id().toString()).orElseThrow();
            boolean picture = file.picture().isPresent() && PICTURE_NAME.matcher(file.name()).matches() && kept.getSmallSize() > 0 &&
                    isPicture(path(kept.getId())) && isPicture(path(kept.getId() + SMALL));
            left -= file.words().map(words -> words.start().length()).orElse(0);
            kept.attach(message, place, left < 0 ? file.withoutWords() : file, picture);
        }
    }

    /** The files of these messages, in their order. */
    Map<String, ImmutableList<File>> of(Collection<String> messageIds)
    {
        return files.findByMessageIdInOrderByPlace(messageIds).stream()
                .collect(Collectors.groupingBy(file -> file.getMessageId().orElseThrow(), Collectors.mapping(ChatFileEntity::file, toImmutableList())));
    }

    /** A page of the files in these conversations as someone sees them, or of all they sent. */
    ListedFiles list(String accountId, ListFiles asked, Set<String> conversationIds)
    {
        Pageable page = PageRequest.of(asked.page(), ChatFrame.MAX_FILES_LISTED);
        boolean mine = asked.which() == Which.MINE;
        boolean pictures = asked.which() == Which.PICTURES;
        List<InMessage> found = mine ? files.sentBy(accountId, page) : files.seen(conversationIds, accountId, pictures, page);
        Map<String, Long> firsts = messages.findAllById(found.stream().flatMap(each -> each.message().getThread().stream()).collect(toImmutableSet())).stream()
                .collect(toImmutableMap(ChatMessageEntity::getId, ChatMessageEntity::getNumber));
        return new ListedFiles(asked.which(), asked.in(), asked.page(), found.stream()
                .map(each -> {
                    ChatMessageEntity message = each.message();
                    return new ListedFiles.Sent(listed(each.file().file()), UUID.fromString(message.getConversationId()), UUID.fromString(message.getId()), message.getNumber(),
                            message.getThread().map(UUID::fromString), message.getThread().map(firsts::get),
                            accounts.findById(message.getFromId()).flatMap(AccountEntity::getGitHub).orElse(ChatMessages.GHOST), message.getSentAt(),
                            mine ? name(message.getConversationId(), accountId) : Optional.empty());
                })
                .collect(toImmutableList()), mine ? files.countByAccountIdAndMessageIdNotNull(accountId) : files.countSeen(conversationIds, accountId, pictures));
    }

    /** A file without its first words, which a list has no place for, though whoever opens it there has to know that it's words. */
    private static File listed(File file)
    {
        return new File(file.id(), file.name(), file.size(), file.picture(), file.words().map(words -> new File.Words("…", words.lines())));
    }

    /** What a person calls a conversation they're in: its group's name, or the other's username. */
    private Optional<String> name(String conversationId, String accountId)
    {
        if (!members.existsById(ChatMemberEntity.id(conversationId, accountId))) {
            return Optional.empty();
        }
        return conversations.findById(conversationId).flatMap(ChatConversationEntity::getGroupId).flatMap(groups::findById).map(ChatGroupEntity::getName)
                .or(() -> members.findByConversationId(conversationId).stream().map(ChatMemberEntity::getAccountId).filter(id -> !id.equals(accountId)).findFirst()
                        .flatMap(accounts::findById).flatMap(AccountEntity::getGitHub).map(GitHubUser::login));
    }

    /** A file someone sent, in a message or in none yet. */
    Optional<ChatFileEntity> own(String accountId, UUID id)
    {
        return files.findById(id.toString()).filter(file -> file.getAccountId().equals(accountId));
    }

    /** Whether its message has no other. */
    boolean isOnlyOne(ChatFileEntity file)
    {
        return files.countByMessageId(file.getMessageId().orElseThrow()) == 1;
    }

    /**
     * Copies what came with the messages a report quotes, for it to keep: of a picture the small one, the reported message's own first and
     * while there's room for more of those, in all and from the same reporter, and of any other file its name.
     */
    void copy(ChatReportEntity report, List<ChatReportEntity> others)
    {
        List<ChatFileEntity> quoted = report.getLines().reversed().stream()
                .flatMap(line -> Stream.ofNullable(line.messageId()))
                .flatMap(id -> files.findByMessageIdInOrderByPlace(ImmutableList.of(id)).stream())
                .collect(toImmutableList());
        int room = free() < LEFT_FREE ? 0 : Math.min(MOST_COPIED - copies.countByWidthNotNull(),
                MOST_COPIED_FOR_ONE - copies.countByWidthNotNullAndReportIdIn(others.stream().map(ChatReportEntity::getId).collect(toImmutableList())));
        for (ChatFileEntity file : quoted) {
            boolean picture = file.getWidth() != null && room-- > 0;
            ChatReportFileEntity copy = copies.save(new ChatReportFileEntity(report.getId(), file.getMessageId().orElseThrow(), file, picture));
            if (picture) {
                write(path(copy.getId() + SMALL), piece(path(file.getId() + SMALL), 0, MOST_SMALL));
            }
        }
    }

    /** What these reports keep, by report and message. */
    Map<String, Map<String, ImmutableList<File>>> copies(Collection<String> reportIds)
    {
        return copies.findByReportIdInOrderByPlace(reportIds).stream().collect(Collectors.groupingBy(ChatReportFileEntity::getReportId,
                Collectors.groupingBy(ChatReportFileEntity::getMessageId, Collectors.mapping(ChatReportFileEntity::file, toImmutableList()))));
    }

    void deleteCopies(Collection<String> reportIds)
    {
        deleteCopies(copies.findByReportIdInOrderByPlace(reportIds));
    }

    private void deleteCopies(List<ChatReportFileEntity> gone)
    {
        copies.deleteAll(gone);
        afterwards(gone.stream().map(ChatReportFileEntity::getId).collect(toImmutableList()));
    }

    /** Takes out files, and what's on disk of them once that's kept. */
    void delete(List<ChatFileEntity> gone)
    {
        files.deleteAll(gone);
        afterwards(gone.stream().map(ChatFileEntity::getId).collect(toImmutableList()));
    }

    void deleteOf(Collection<String> messageIds)
    {
        delete(files.findByMessageIdInOrderByPlace(messageIds));
    }

    void deleteIn(Collection<String> conversationIds)
    {
        delete(files.findByConversationIdIn(conversationIds));
    }

    /** Takes out all someone sent, and what reports keep of it. */
    void forget(String accountId)
    {
        delete(files.findByAccountId(accountId));
        deleteCopies(copies.findByFromId(accountId));
    }

    /** Takes out what no message named in time, and what has waited aside for long enough. */
    void tidy(long now)
    {
        delete(files.findByMessageIdNullAndStartedAtLessThan(now - UNNAMED));
        there(aside).filter(path -> path.toFile().lastModified() < now - UNKNOWN).forEach(ChatFiles::deleteFromDisk);
    }

    /**
     * Sets aside what's on disk that the database knows nothing of, such as what was left when the server stopped between forgetting a file and
     * deleting it, and takes back what it knows by now. With the wrong database that's everything, so nothing is deleted at once, and what isn't
     * named like one of its files is left alone: the folder may be somebody else's. Only before the server takes files, as one just started may not
     * be known yet.
     */
    @Transactional(readOnly = true)
    public void sweep()
    {
        Set<String> known = Stream.concat(files.ids().stream(), copies.ids().stream()).collect(toImmutableSet());
        try {
            Files.createDirectories(folder);
            Files.createDirectories(aside);
            move(aside, folder, known::contains);
            int unknown = move(folder, aside, id -> !known.contains(id));
            if (unknown > 0) {
                log.warn("The database knows nothing of {} files. They wait in {} for 7 days, in case it's the wrong one", unknown, aside);
            }
        }
        catch (IOException failed) {
            throw new UncheckedIOException(failed);
        }
    }

    /** Moves the files with such an ID, and counts them. How long one waits there counts from now. */
    private int move(Path from, Path to, Predicate<String> which)
            throws IOException
    {
        List<Path> moving = there(from).filter(path -> {
            Matcher name = OURS.matcher(path.getFileName().toString());
            return name.matches() && which.test(name.group(1));
        }).toList();
        for (Path path : moving) {
            Files.setLastModifiedTime(path, FileTime.fromMillis(clock.millis()));
            Files.move(path, to.resolve(path.getFileName()), REPLACE_EXISTING);
        }
        return moving.size();
    }

    private static Stream<Path> there(Path folder)
    {
        return Stream.ofNullable(folder.toFile().list()).flatMap(Stream::of).map(folder::resolve);
    }

    /** What can still be written on the disk the files are on. */
    long free()
    {
        return folder.toFile().getUsableSpace();
    }

    private void afterwards(List<String> ids)
    {
        if (ids.isEmpty()) {
            return;
        }
        TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization()
        {
            @Override
            public void afterCommit()
            {
                ids.forEach(id -> {
                    deleteFromDisk(path(id));
                    deleteFromDisk(path(id + SMALL));
                });
            }
        });
    }

    private static void deleteFromDisk(Path path)
    {
        try {
            Files.deleteIfExists(path);
        }
        catch (IOException failed) {
            log.warn("{} is still on disk until the next start: {}", path.getFileName(), failed.toString());
        }
    }

    private Path path(String name)
    {
        return folder.resolve(name);
    }

    private static long size(Path path)
    {
        try {
            return Files.size(path);
        }
        catch (IOException gone) {
            return -1;
        }
    }

    private static boolean isPicture(Path path)
    {
        return PICTURE.matcher(new String(piece(path, 0, 12), ISO_8859_1)).matches();
    }

    /** What's in a file from there on, as far as the most. */
    static byte[] piece(Path path, long at, int most)
    {
        try (FileChannel file = FileChannel.open(path, READ)) {
            ByteBuffer piece = ByteBuffer.allocate((int) Math.clamp(file.size() - at, 0, most));
            while (piece.hasRemaining() && file.read(piece, at + piece.position()) >= 0) {
                // On to the rest.
            }
            return piece.array();
        }
        catch (IOException failed) {
            throw new UncheckedIOException(failed);
        }
    }

    private static void write(Path path, byte[] bytes)
    {
        try {
            Files.write(path, bytes, CREATE, WRITE, TRUNCATE_EXISTING);
        }
        catch (IOException full) {
            throw new Refused(Refused.Why.DISK_FULL);
        }
    }
}
