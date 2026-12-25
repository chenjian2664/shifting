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
package io.github.shiftinglabs.shifting.integration.google.impl;

import com.fasterxml.jackson.databind.JsonNode;
import com.google.common.collect.ImmutableList;
import com.google.common.collect.ImmutableMap;
import com.google.common.collect.ImmutableSet;
import com.google.common.collect.Maps;
import com.google.common.collect.Sets;
import com.google.common.io.MoreFiles;
import com.google.common.io.RecursiveDeleteOption;
import io.github.shiftinglabs.shifting.integration.google.GoogleAttachment;
import io.github.shiftinglabs.shifting.integration.google.GoogleMailAddress;
import io.github.shiftinglabs.shifting.integration.google.GoogleMailPage;
import io.github.shiftinglabs.shifting.integration.google.GoogleMailSummary;
import io.github.shiftinglabs.shifting.integration.google.GoogleMailThread;
import io.github.shiftinglabs.shifting.integration.google.GoogleMailbox;
import io.github.shiftinglabs.shifting.integration.google.GoogleMessage;
import io.github.shiftinglabs.shifting.integration.google.GoogleOutgoingMail;
import io.github.shiftinglabs.shifting.integration.google.GoogleSentMail;
import io.github.shiftinglabs.shifting.integration.google.UnconfirmedMailException;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.nio.file.attribute.FileTime;
import java.nio.file.attribute.PosixFilePermissions;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.regex.Pattern;
import java.util.stream.Stream;

import static com.google.common.base.Preconditions.checkArgument;
import static com.google.common.base.Preconditions.checkState;
import static com.google.common.collect.ImmutableList.toImmutableList;
import static java.util.Objects.requireNonNull;

public class DefaultGoogleMailbox
        implements GoogleMailbox
{
    private static final int PAGE = 25;
    // The connector reads one JSON line of at most 8 MiB; base64 makes a raw message a third larger, so bigger mail is read without it.
    private static final long RAW_LIMIT = 4L * 1024 * 1024;
    private static final Duration KEEP_FILES = Duration.ofHours(1);
    private static final Pattern ID = Pattern.compile("[A-Za-z0-9_-]{1,4096}");
    /** The most that Gmail lists for one search. */
    private static final int FOUND = 500;
    /** So many messages of a thread are read: the first one and the newest. */
    private static final int THREAD = 25;
    private static final int SUBJECT = 100;
    // What a mail program puts before the subject of an answer or a forward, in whatever language.
    private static final Pattern ANSWERED = Pattern.compile("^(?:\\s*\\p{L}{1,5}(?:\\[\\d+])?\\s*[:\uff1a])+");
    private static final Set<String> AWAY = ImmutableSet.of("DRAFT", "SPAM", "TRASH");
    // The connector tells a broken connection and an error of Google's own in the same way as a refusal.
    private static final Pattern LOST = Pattern.compile("(?i)socket hang up|ECONNRESET|EPIPE|ETIMEDOUT|timed? ?out|aborted|fetch failed|premature close"
            + "|status code 5\\d\\d|internal error|backend error|unavailable");
    private final DefaultGoogleWorkspace accounts;
    private final Path files;

    /**
     * Reads and writes Gmail through the accounts' connector processes.
     *
     * @param files a folder only this user can read, for attachments on their way to being opened, saved or forwarded
     */
    public DefaultGoogleMailbox(DefaultGoogleWorkspace accounts, Path files)
    {
        this.accounts = requireNonNull(accounts, "accounts is null");
        this.files = requireNonNull(files, "files is null").toAbsolutePath().normalize();
    }

    @Override
    public GoogleMailPage search(String profile, String query, String pageToken)
    {
        checkArgument(query != null && query.length() <= 1000, "Gmail search must be at most 1000 characters.");
        checkArgument(pageToken != null && pageToken.length() <= 4096, "Invalid Gmail page token.");
        return accounts.withAccount(profile, session -> {
            JsonNode results = session.call("gmail_search", ImmutableMap.of("query", query, "maxResults", PAGE, "pageToken", pageToken));
            JsonNode messages = results.path("messages");
            checkState(messages.isMissingNode() || messages.isArray() && messages.size() <= PAGE, "Unexpected Gmail search result.");
            String next = GoogleData.text(results, "nextPageToken");
            Optional<String> nextPage = next.isEmpty() ? Optional.empty() : Optional.of(next);
            if (messages.isEmpty()) {
                return new GoogleMailPage(ImmutableList.of(), nextPage);
            }
            // Gmail's metadata read has no parts, so one search for the same mail with attachments marks the rows that have them.
            // It goes out with every row's read in one batch: one after another, a page took about ten seconds.
            List<WorkspaceConnector.Session.Call> reads = new ArrayList<>();
            reads.add(new WorkspaceConnector.Session.Call("gmail_search",
                    ImmutableMap.of("query", query.isBlank() ? "has:attachment" : "(" + query + ") has:attachment", "maxResults", 500)));
            for (JsonNode message : messages) {
                reads.add(new WorkspaceConnector.Session.Call("gmail_get", ImmutableMap.of("messageId", GoogleData.required(message, "id"), "format", "metadata")));
            }
            List<JsonNode> answers = session.calls(reads);
            Set<String> withFiles = ids(answers.getFirst());
            ImmutableList.Builder<GoogleMailSummary> mail = ImmutableList.builder();
            for (int index = 0; index < messages.size(); index++) {
                String id = GoogleData.required(messages.get(index), "id");
                JsonNode detail = answers.get(index + 1);
                checkState(id.equals(GoogleData.required(detail, "id")), "Gmail returned a different message.");
                Set<String> labels = labels(detail);
                mail.add(new GoogleMailSummary(id, GoogleData.text(detail, "threadId"), GoogleMime.address(GoogleData.text(detail, "from")),
                        GoogleData.text(detail, "subject"), GoogleMime.unescape(GoogleData.text(detail, "snippet")), GoogleMime.date(GoogleData.text(detail, "date")),
                        labels.contains("UNREAD"), labels.contains("STARRED"), withFiles.contains(id)));
            }
            return new GoogleMailPage(mail.build(), nextPage);
        });
    }

    @Override
    public GoogleMessage open(String profile, String messageId)
    {
        checkId(messageId);
        return accounts.withAccount(profile, session -> {
            JsonNode full = read(session, messageId, "full");
            GoogleMessage message = message(full, parsed(full, Optional.ofNullable(raw(session, ImmutableList.of(full)).get(messageId))));
            if (labels(full).contains("UNREAD")) {
                session.call("gmail_modify", ImmutableMap.of("messageId", messageId, "removeLabelIds", ImmutableList.of("UNREAD")));
            }
            return message;
        });
    }

    @Override
    public GoogleMailThread thread(String profile, String threadId, String subject)
    {
        checkId(threadId);
        return accounts.withAccount(profile, session -> {
            // The connector cannot be asked for a thread, but all of one has the same subject. If Gmail finds none by that, it may still be among the newest mail.
            String query = sameSubject(subject);
            List<String> bySubject = found(session, threadId, query);
            List<String> found = bySubject.isEmpty() && !query.isEmpty() ? found(session, threadId, "") : bySubject;
            int leftOut = Math.max(0, found.size() - THREAD);
            List<String> ids = leftOut == 0 ? found : ImmutableList.<String>builder().addAll(found.subList(0, THREAD - 1)).add(found.getLast()).build();
            List<JsonNode> full = (found.isEmpty() ? first(session, threadId) : read(session, ids, "full")).stream()
                    .filter(message -> Sets.intersection(labels(message), AWAY).isEmpty()).collect(toImmutableList());
            Map<String, JsonNode> raw = raw(session, full);
            return new GoogleMailThread(full.reversed().stream()
                    .map(message -> message(message, inWords(message, Optional.ofNullable(raw.get(GoogleData.required(message, "id")))))).collect(toImmutableList()), leftOut);
        });
    }

    /** The messages of the thread among those that a search finds, newest first. */
    private static List<String> found(WorkspaceConnector.Session session, String threadId, String query)
    {
        ImmutableList.Builder<String> found = ImmutableList.builder();
        for (JsonNode message : session.call("gmail_search", ImmutableMap.of("query", query, "maxResults", FOUND)).path("messages")) {
            if (GoogleData.text(message, "threadId").equals(threadId)) {
                found.add(GoogleData.required(message, "id"));
            }
        }
        return found.build();
    }

    /** Finds every message with this subject, or the newest ones when it has no words. A long one is cut between two words. */
    private static String sameSubject(String subject)
    {
        String plain = ANSWERED.matcher(subject).replaceFirst("").replace('"', ' ').strip();
        int space = plain.lastIndexOf(' ', SUBJECT);
        String start = plain.length() <= SUBJECT || space <= 0 ? plain : plain.substring(0, space);
        return start.isEmpty() ? "" : "subject:\"" + start + "\"";
    }

    /** The message that the thread has its id from, for one that no search finds. None when that is gone. */
    private static List<JsonNode> first(WorkspaceConnector.Session session, String threadId)
    {
        try {
            return ImmutableList.of(read(session, threadId, "full"));
        }
        catch (GoogleCallException failure) {
            if (failure.google().contains("not found")) {
                return ImmutableList.of();
            }
            throw failure;
        }
    }

    /** The raw form of these messages, by their ids, as far as the connector can carry them. Together they stay as small as a single one. */
    private static Map<String, JsonNode> raw(WorkspaceConnector.Session session, List<JsonNode> full)
    {
        List<String> small = new ArrayList<>();
        long room = RAW_LIMIT;
        for (JsonNode message : full) {
            long size = attachments(message).stream().mapToLong(GoogleAttachment::size).sum();
            if (size <= room) {
                room -= size;
                small.add(GoogleData.required(message, "id"));
            }
        }
        return Maps.uniqueIndex(read(session, small, "raw"), message -> GoogleData.required(message, "id"));
    }

    /** What a message holds: as its raw form tells it, or else as the connector does. */
    private static GoogleMime.Parsed parsed(JsonNode full, Optional<JsonNode> raw)
    {
        return raw.map(message -> GoogleMime.parse(GoogleData.required(message, "raw", WorkspaceConnector.LINE_LIMIT)))
                .orElseGet(() -> new GoogleMime.Parsed(GoogleMime.address(GoogleData.text(full, "from")), addressList(GoogleData.text(full, "to")), ImmutableList.of(),
                        ImmutableList.of(), GoogleData.text(full, "subject"), GoogleMime.date(GoogleData.text(full, "date")), Optional.empty(),
                        GoogleData.text(full, "body")));
    }

    /** The same in plain text. A message that nobody can parse does not take the others of its thread along. */
    private static GoogleMime.Parsed inWords(JsonNode full, Optional<JsonNode> raw)
    {
        try {
            return parsed(full, raw).inWords();
        }
        catch (IllegalStateException broken) {
            return parsed(full, Optional.empty());
        }
    }

    private static GoogleMessage message(JsonNode full, GoogleMime.Parsed parsed)
    {
        GoogleMime.Split split = GoogleMime.split(parsed.text());
        return new GoogleMessage(GoogleData.required(full, "id"), GoogleData.text(full, "threadId"), parsed.from(), parsed.to(), parsed.cc(), parsed.replyTo(),
                parsed.subject(), parsed.date(), parsed.html(), split.text(), split.quoted(), attachments(full), labels(full).contains("STARRED"));
    }

    @Override
    public Path attachment(String profile, String messageId, String attachmentId)
    {
        checkId(messageId);
        checkArgument(attachmentId != null && ID.matcher(attachmentId).matches(), "Unknown attachment.");
        return accounts.withAccount(profile, session -> download(session, messageId, attachments(read(session, messageId, "full")).stream()
                .filter(file -> file.id().equals(attachmentId)).findFirst()
                .orElseThrow(() -> new IllegalArgumentException("That attachment is no longer in this message."))));
    }

    @Override
    public GoogleSentMail send(String profile, GoogleOutgoingMail mail)
    {
        mail.check();
        mail.inReplyTo().ifPresent(DefaultGoogleMailbox::checkId);
        mail.forwarding().ifPresent(DefaultGoogleMailbox::checkId);
        return accounts.withAccount(profile, session -> {
            try {
                ImmutableMap.Builder<String, Object> args = ImmutableMap.<String, Object>builder()
                        .put("to", mail.to()).put("subject", mail.subject()).put("body", mail.body()).put("isHtml", false);
                if (!mail.cc().isEmpty()) {
                    args.put("cc", mail.cc());
                }
                if (mail.inReplyTo().isPresent()) {
                    // A draft with the thread id is how the connector adds the reply headers that keep the answer in its thread.
                    args.put("threadId", GoogleData.required(read(session, mail.inReplyTo().get(), "metadata"), "threadId"));
                    return sendDraft(session, args.buildOrThrow());
                }
                if (mail.forwarding().isPresent()) {
                    String original = mail.forwarding().get();
                    ImmutableList.Builder<Map<String, String>> attached = ImmutableList.builder();
                    for (GoogleAttachment file : attachments(read(session, original, "full"))) {
                        attached.add(ImmutableMap.of("filePath", download(session, original, file).toString(), "filename", file.name(), "mimeType", file.type()));
                    }
                    args.put("attachments", attached.build());
                    return sendDraft(session, args.buildOrThrow());
                }
                return sent(session.call("gmail_send", args.buildOrThrow()));
            }
            catch (GoogleCallException failure) {
                if (LOST.matcher(failure.google()).find()) {
                    throw new UnconfirmedMailException();
                }
                // Google answered with a refusal, so nothing was sent; its words say why.
                throw failure;
            }
            catch (RuntimeException failure) {
                throw new UnconfirmedMailException();
            }
        });
    }

    @Override
    public void archive(String profile, String messageId)
    {
        modify(profile, messageId, ImmutableMap.of("removeLabelIds", ImmutableList.of("INBOX")));
    }

    @Override
    public void star(String profile, String messageId, boolean starred)
    {
        modify(profile, messageId, ImmutableMap.of(starred ? "addLabelIds" : "removeLabelIds", ImmutableList.of("STARRED")));
    }

    @Override
    public void markUnread(String profile, String messageId)
    {
        modify(profile, messageId, ImmutableMap.of("addLabelIds", ImmutableList.of("UNREAD")));
    }

    private void modify(String profile, String messageId, Map<String, Object> change)
    {
        checkId(messageId);
        accounts.withAccount(profile, session -> session.call("gmail_modify", ImmutableMap.<String, Object>builder().put("messageId", messageId).putAll(change).buildOrThrow()));
    }

    private static GoogleSentMail sendDraft(WorkspaceConnector.Session session, Map<String, Object> args)
    {
        JsonNode draft = session.call("gmail_createDraft", args);
        return sent(session.call("gmail_sendDraft", ImmutableMap.of("draftId", GoogleData.required(draft, "id"))));
    }

    /** With its id a message is sent, whatever else the answer lacks. Gmail opens a thread by the id of any message in it, too. */
    private static GoogleSentMail sent(JsonNode answer)
    {
        String id = GoogleData.required(answer, "id");
        String thread = answer.path("threadId").asText("");
        return new GoogleSentMail(id, thread.isBlank() ? id : thread);
    }

    private static JsonNode read(WorkspaceConnector.Session session, String messageId, String format)
    {
        return read(session, ImmutableList.of(messageId), format).getFirst();
    }

    private static List<JsonNode> read(WorkspaceConnector.Session session, List<String> messageIds, String format)
    {
        List<JsonNode> messages = session.calls(messageIds.stream()
                .map(id -> new WorkspaceConnector.Session.Call("gmail_get", ImmutableMap.of("messageId", id, "format", format))).collect(toImmutableList()));
        checkState(messages.stream().map(message -> GoogleData.required(message, "id")).toList().equals(messageIds), "Gmail returned a different message.");
        return messages;
    }

    private Path download(WorkspaceConnector.Session session, String messageId, GoogleAttachment file)
    {
        Path target = folder().resolve(GoogleMime.safeName(file.name()));
        checkState(target.getParent().startsWith(files), "Attachment path escaped its folder.");
        session.call("gmail_downloadAttachment", ImmutableMap.of("messageId", messageId, "attachmentId", file.id(), "localPath", target.toString()));
        checkState(Files.isRegularFile(target, LinkOption.NOFOLLOW_LINKS), "Gmail did not save the attachment.");
        return target;
    }

    /** A new folder for one download, after removing those older than an hour; each holds one file under its own name. */
    private Path folder()
    {
        try {
            Files.createDirectories(files, PosixFilePermissions.asFileAttribute(PosixFilePermissions.fromString("rwx------")));
            FileTime stale = FileTime.from(Instant.now().minus(KEEP_FILES));
            try (Stream<Path> old = Files.list(files)) {
                for (Path folder : old.filter(path -> modified(path).compareTo(stale) < 0).collect(ImmutableList.toImmutableList())) {
                    MoreFiles.deleteRecursively(folder, RecursiveDeleteOption.ALLOW_INSECURE);
                }
            }
            return Files.createTempDirectory(files, "a");
        }
        catch (IOException failure) {
            throw new IllegalStateException("Shifting could not prepare a folder for the attachment.");
        }
    }

    private static FileTime modified(Path path)
    {
        try {
            return Files.getLastModifiedTime(path, LinkOption.NOFOLLOW_LINKS);
        }
        catch (IOException failure) {
            return FileTime.from(Instant.EPOCH);
        }
    }

    public void close()
    {
        try {
            if (Files.isDirectory(files, LinkOption.NOFOLLOW_LINKS)) {
                MoreFiles.deleteRecursively(files, RecursiveDeleteOption.ALLOW_INSECURE);
            }
        }
        catch (IOException ignored) {
            // The system clears its temporary folder; files left here hold nothing Shifting reads again.
        }
    }

    private static List<GoogleAttachment> attachments(JsonNode detail)
    {
        ImmutableList.Builder<GoogleAttachment> list = ImmutableList.builder();
        for (JsonNode file : detail.path("attachments")) {
            list.add(new GoogleAttachment(GoogleData.required(file, "attachmentId"), GoogleData.text(file, "filename"),
                    GoogleData.text(file, "mimeType"), file.path("size").asLong(0)));
        }
        return list.build();
    }

    private static List<GoogleMailAddress> addressList(String header)
    {
        return header.isBlank() ? ImmutableList.of() : Stream.of(header.split(",")).map(GoogleMime::address).collect(ImmutableList.toImmutableList());
    }

    private static Set<String> labels(JsonNode detail)
    {
        ImmutableSet.Builder<String> labels = ImmutableSet.builder();
        detail.path("labelIds").forEach(label -> labels.add(label.asText()));
        return labels.build();
    }

    private static Set<String> ids(JsonNode results)
    {
        ImmutableSet.Builder<String> ids = ImmutableSet.builder();
        results.path("messages").forEach(message -> ids.add(message.path("id").asText()));
        return ids.build();
    }

    private static void checkId(String messageId)
    {
        checkArgument(messageId != null && ID.matcher(messageId).matches(), "Unknown message.");
    }
}
