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
package io.github.shiftinglabs.shifting.remote.protocol;

import com.fasterxml.jackson.annotation.JsonInclude;
import com.fasterxml.jackson.annotation.JsonProperty;
import com.fasterxml.jackson.annotation.JsonSubTypes;
import com.fasterxml.jackson.annotation.JsonTypeInfo;
import com.google.common.base.CharMatcher;
import com.google.common.collect.ImmutableList;

import java.util.List;
import java.util.Optional;
import java.util.OptionalInt;
import java.util.UUID;
import java.util.regex.Pattern;

import static com.google.common.base.Preconditions.checkArgument;
import static java.util.Objects.requireNonNull;

/**
 * What a person's devices and the server say about chat, inside a {@link ServerFrame.Chat}, named by {@code kind}: friends, requests
 * and settings, groups and their topics, and the messages of each conversation. People are the GitHub users an admin named for them; each app draws a
 * person's name and picture from GitHub itself. A device whose hello lists the {@code chat} feature hears its person's
 * {@link State} on connecting and whenever it changes, and each conversation's changes as they happen; it asks for what it missed
 * with {@link CatchUp}.
 */
@JsonTypeInfo(use = JsonTypeInfo.Id.NAME, property = "kind")
@JsonSubTypes({
        @JsonSubTypes.Type(value = ChatFrame.Repositories.class, name = "repositories"),
        @JsonSubTypes.Type(value = ChatFrame.Settings.class, name = "settings"),
        @JsonSubTypes.Type(value = ChatFrame.Find.class, name = "find"),
        @JsonSubTypes.Type(value = ChatFrame.Found.class, name = "found"),
        @JsonSubTypes.Type(value = ChatFrame.Ask.class, name = "ask"),
        @JsonSubTypes.Type(value = ChatFrame.Answer.class, name = "answer"),
        @JsonSubTypes.Type(value = ChatFrame.Cancel.class, name = "cancel"),
        @JsonSubTypes.Type(value = ChatFrame.Unfriend.class, name = "unfriend"),
        @JsonSubTypes.Type(value = ChatFrame.Block.class, name = "block"),
        @JsonSubTypes.Type(value = ChatFrame.Unblock.class, name = "unblock"),
        @JsonSubTypes.Type(value = ChatFrame.Report.class, name = "report"),
        @JsonSubTypes.Type(value = ChatFrame.Judge.class, name = "judge"),
        @JsonSubTypes.Type(value = ChatFrame.ListSuspensions.class, name = "listSuspensions"),
        @JsonSubTypes.Type(value = ChatFrame.Suspensions.class, name = "suspensions"),
        @JsonSubTypes.Type(value = ChatFrame.State.class, name = "state"),
        @JsonSubTypes.Type(value = ChatFrame.Send.class, name = "send"),
        @JsonSubTypes.Type(value = ChatFrame.Edit.class, name = "edit"),
        @JsonSubTypes.Type(value = ChatFrame.Share.class, name = "share"),
        @JsonSubTypes.Type(value = ChatFrame.Delete.class, name = "delete"),
        @JsonSubTypes.Type(value = ChatFrame.React.class, name = "react"),
        @JsonSubTypes.Type(value = ChatFrame.Read.class, name = "read"),
        @JsonSubTypes.Type(value = ChatFrame.Mute.class, name = "mute"),
        @JsonSubTypes.Type(value = ChatFrame.PinChat.class, name = "pinChat"),
        @JsonSubTypes.Type(value = ChatFrame.Pin.class, name = "pin"),
        @JsonSubTypes.Type(value = ChatFrame.Pins.class, name = "pins"),
        @JsonSubTypes.Type(value = ChatFrame.Search.class, name = "search"),
        @JsonSubTypes.Type(value = ChatFrame.Searched.class, name = "searched"),
        @JsonSubTypes.Type(value = ChatFrame.Pass.class, name = "pass"),
        @JsonSubTypes.Type(value = ChatFrame.Passed.class, name = "passed"),
        @JsonSubTypes.Type(value = ChatFrame.ListFiles.class, name = "listFiles"),
        @JsonSubTypes.Type(value = ChatFrame.ListedFiles.class, name = "listedFiles"),
        @JsonSubTypes.Type(value = ChatFrame.DropFile.class, name = "dropFile"),
        @JsonSubTypes.Type(value = ChatFrame.Accept.class, name = "accept"),
        @JsonSubTypes.Type(value = ChatFrame.Hide.class, name = "hide"),
        @JsonSubTypes.Type(value = ChatFrame.CatchUp.class, name = "catchUp"),
        @JsonSubTypes.Type(value = ChatFrame.Older.class, name = "older"),
        @JsonSubTypes.Type(value = ChatFrame.Conversation.class, name = "conversation"),
        @JsonSubTypes.Type(value = ChatFrame.Messages.class, name = "messages"),
        @JsonSubTypes.Type(value = ChatFrame.CaughtUp.class, name = "caughtUp"),
        @JsonSubTypes.Type(value = ChatFrame.Posted.class, name = "posted"),
        @JsonSubTypes.Type(value = ChatFrame.NewGroup.class, name = "newGroup"),
        @JsonSubTypes.Type(value = ChatFrame.NewTopic.class, name = "newTopic"),
        @JsonSubTypes.Type(value = ChatFrame.Rename.class, name = "rename"),
        @JsonSubTypes.Type(value = ChatFrame.AddPeople.class, name = "addPeople"),
        @JsonSubTypes.Type(value = ChatFrame.RemovePerson.class, name = "removePerson"),
        @JsonSubTypes.Type(value = ChatFrame.Admin.class, name = "admin"),
        @JsonSubTypes.Type(value = ChatFrame.Link.class, name = "link"),
        @JsonSubTypes.Type(value = ChatFrame.Unlink.class, name = "unlink"),
        @JsonSubTypes.Type(value = ChatFrame.Linked.class, name = "linked"),
        @JsonSubTypes.Type(value = ChatFrame.Look.class, name = "look"),
        @JsonSubTypes.Type(value = ChatFrame.Looked.class, name = "looked"),
        @JsonSubTypes.Type(value = ChatFrame.Join.class, name = "join"),
        @JsonSubTypes.Type(value = ChatFrame.Group.class, name = "group"),
        @JsonSubTypes.Type(value = ChatFrame.Gone.class, name = "gone")})
public sealed interface ChatFrame
{
    /** What a device's hello and the server's welcome list when they speak chat. */
    String FEATURE = "chat";
    /** What nobody sees: every kind of space, and marks that take no room. */
    CharMatcher BLANK = CharMatcher.whitespace().or(CharMatcher.anyOf("\u200b\u2060\ufeff"));
    int MAX_NOTE = 280;
    int MAX_TEXT = 8000;
    int MAX_REPOSITORIES = 1000;
    int MAX_FOUND = 20;
    int MAX_LISTED = 2000;
    /** Messages in one {@link Messages}: a conversation's newest, or an older page. */
    int MAX_PAGE = 50;
    /** Pinned messages in one conversation. */
    int MAX_PINS = 50;
    int MAX_SEARCH = 100;
    /** Messages in one {@link Searched}. */
    int MAX_HITS = 30;
    /** Messages before the reported one that a report shows. */
    int MAX_BEFORE = 5;
    /** Files in one message. */
    int MAX_FILES = 10;
    /** Bytes in one file. */
    long MAX_FILE = 20 * 1024 * 1024;
    int MAX_FILE_NAME = 255;
    /** Characters of a file's first lines that its message shows. */
    int MAX_START = 1000;
    /** Files in one {@link ListedFiles}. */
    int MAX_FILES_LISTED = 100;
    /** Characters of what's sealed in one message of a memo: enough for the longest words and ten files, and a page of them fits in a frame. */
    int MAX_SEALED = 64 * 1024;
    /** Review comments that one piece of work answers, and people it's for. */
    int MAX_WORK_FOR = 20;
    Pattern REPOSITORY = Pattern.compile("[a-z0-9_.-]{1,100}/[a-z0-9_.-]{1,100}");
    /** The start of a GitHub username. */
    Pattern QUERY = Pattern.compile("[A-Za-z0-9-]{1,39}");
    /** A reaction: an emoji, or a short word, without spaces. */
    Pattern EMOJI = Pattern.compile("[^\\p{Cc}\\p{Cs}\\p{Z}]{1,32}");
    /** The name of a group or a topic. */
    int MAX_NAME = 100;
    int MAX_PEOPLE = 200;
    int MAX_LINK_DAYS = 30;
    /** What a group's link carries. */
    Pattern CODE = Pattern.compile("[A-Za-z0-9_-]{22}");
    /** What lets a device send and get files. */
    Pattern TOKEN = Pattern.compile("[A-Za-z0-9_-]{43}");
    /** What a person's devices sealed for each other, in Base64. */
    Pattern SEALED = Pattern.compile("[A-Za-z0-9+/]+={0,2}");
    /** A pull request on GitHub, as people write it. */
    Pattern PULL = Pattern.compile("[A-Za-z0-9_.-]{1,100}/[A-Za-z0-9_.-]{1,100}#[1-9][0-9]{0,9}");
    Pattern COMMIT = Pattern.compile("[0-9a-f]{7,64}");
    /** A review comment on GitHub. */
    Pattern REVIEW_COMMENT = Pattern.compile("https://github\\.com/[A-Za-z0-9_.-]{1,100}/[A-Za-z0-9_.-]{1,100}/pull/[1-9][0-9]{0,9}#discussion_r[1-9][0-9]{0,18}");

    /** What only the server says; a device that says one is closed. */
    sealed interface FromServer
            extends ChatFrame {}

    /** What a device asks of a group itself, not of its messages. */
    sealed interface OfGroups
            extends ChatFrame {}

    /**
     * Device to server: the repositories its person works in, as its app watches them, by lowercase owner/name. The server counts the
     * ones two people share, for "people who share a repository".
     */
    record Repositories(List<String> repositories)
            implements ChatFrame
    {
        public Repositories
        {
            repositories = ImmutableList.copyOf(repositories);
            checkArgument(repositories.size() <= MAX_REPOSITORIES && repositories.stream().allMatch(name -> REPOSITORY.matcher(name).matches()), "Invalid repositories");
        }
    }

    /** Device to server: its person's privacy and notifications from now on. */
    record Settings(Privacy privacy, Notifications notifications)
            implements ChatFrame
    {
        public Settings
        {
            requireNonNull(privacy, "privacy is null");
            requireNonNull(notifications, "notifications is null");
        }
    }

    /**
     * Who may message a person, who may ask to be their friend, whether a search finds them, whether others see what they've read, and
     * whether offensive messages from people who aren't their friends are covered.
     */
    record Privacy(Who messages, Who requests, boolean findable, boolean receipts, boolean cover)
    {
        public static final Privacy DEFAULT = new Privacy(Who.SHARED, Who.ANYONE, true, true, true);

        public Privacy
        {
            requireNonNull(messages, "messages is null");
            checkArgument(requireNonNull(requests, "requests is null") != Who.FRIENDS, "Friends never ask to be friends");
        }

        /** Friends, people who share a repository with them, or anyone with a GitHub user on this server. */
        public enum Who
        {
            @JsonProperty("friends") FRIENDS,
            @JsonProperty("shared") SHARED,
            @JsonProperty("anyone") ANYONE
        }
    }

    /** Device to server: the people here whose GitHub usernames start with this, letter case aside. */
    record Find(String query)
            implements ChatFrame
    {
        public Find
        {
            checkArgument(query != null && QUERY.matcher(query).matches(), "Invalid query");
        }
    }

    /** Server to the device that searched: who it found, with the repositories they share, and whether they'd take a friend request. */
    record Found(String query, List<Match> people)
            implements FromServer
    {
        public Found
        {
            checkArgument(query != null && QUERY.matcher(query).matches(), "Invalid query");
            people = ImmutableList.copyOf(people);
            checkArgument(people.size() <= MAX_FOUND, "Too many people found");
        }

        public record Match(GitHubUser github, int shared, boolean askable)
        {
            public Match
            {
                requireNonNull(github, "github is null");
                checkArgument(shared >= 0, "Invalid shared count");
            }
        }
    }

    /**
     * What a person's phones are pushed while closed: direct messages; what reaches them in a group by naming or answering them, or in a
     * thread they're in, muted or not; every other message of the groups they didn't mute; and its text, or only "New message".
     */
    record Notifications(boolean direct, boolean mentions, boolean groups, boolean showText)
    {
        public static final Notifications DEFAULT = new Notifications(true, true, false, false);
    }

    /** Device to server: ask this GitHub user to be friends, with a note. */
    @JsonInclude(JsonInclude.Include.NON_ABSENT)
    record Ask(@JsonProperty("githubID") long githubId, Optional<String> note)
            implements ChatFrame
    {
        public Ask
        {
            checkArgument(githubId > 0, "Invalid GitHub user ID");
            checkNote(note);
        }
    }

    /** Device to server: accept or decline a friend request to its person. */
    record Answer(UUID request, Choice choice)
            implements ChatFrame
    {
        public Answer
        {
            requireNonNull(request, "request is null");
            requireNonNull(choice, "choice is null");
        }

        public enum Choice
        {
            @JsonProperty("accept") ACCEPT,
            @JsonProperty("decline") DECLINE
        }
    }

    /** Device to server: take back its person's friend request. */
    record Cancel(UUID request)
            implements ChatFrame
    {
        public Cancel
        {
            requireNonNull(request, "request is null");
        }
    }

    /** Device to server: stop being friends with this GitHub user. */
    record Unfriend(@JsonProperty("githubID") long githubId)
            implements ChatFrame
    {
        public Unfriend
        {
            checkArgument(githubId > 0, "Invalid GitHub user ID");
        }
    }

    /** Device to server: drop everything this GitHub user sends its person from now on, without telling them, and hide its person from their searches. */
    record Block(@JsonProperty("githubID") long githubId)
            implements ChatFrame
    {
        public Block
        {
            checkArgument(githubId > 0, "Invalid GitHub user ID");
        }
    }

    /** Device to server: stop blocking this GitHub user. */
    record Unblock(@JsonProperty("githubID") long githubId)
            implements ChatFrame
    {
        public Unblock
        {
            checkArgument(githubId > 0, "Invalid GitHub user ID");
        }
    }

    /**
     * Device to server: its person reports a message they see, or someone here, to the server's admins, who then read a copy of it and of
     * up to {@link #MAX_BEFORE} messages before it, or of the friend request that waits. Reports of one message are one to the admins.
     * With {@code block}, its person also blocks whoever it's about.
     */
    @JsonInclude(JsonInclude.Include.NON_ABSENT)
    record Report(Optional<UUID> message, @JsonProperty("githubID") Optional<Long> githubId, Reason reason, Optional<String> note, boolean block)
            implements ChatFrame
    {
        public Report
        {
            checkArgument(requireNonNull(message, "message is null").isPresent() != requireNonNull(githubId, "githubId is null").isPresent(),
                    "A report is about a message or a GitHub user");
            checkArgument(githubId.orElse(1L) > 0, "Invalid GitHub user ID");
            requireNonNull(reason, "reason is null");
            checkNote(note);
        }

        /** Spam or a scam; insults, threats or hate; sexual content; or something else. */
        public enum Reason
        {
            @JsonProperty("spam") SPAM,
            @JsonProperty("insult") INSULT,
            @JsonProperty("sexual") SEXUAL,
            @JsonProperty("other") OTHER
        }
    }

    /** An admin's device to server: what they decided on a report of someone else. Someone suspended is let back in by any report of them. */
    record Judge(UUID report, Verdict verdict)
            implements ChatFrame
    {
        public Judge
        {
            requireNonNull(report, "report is null");
            requireNonNull(verdict, "verdict is null");
        }

        /** Delete the message; suspend the account, which ends every report of it; dismiss the report; or let the account back in. */
        public enum Verdict
        {
            @JsonProperty("delete") DELETE,
            @JsonProperty("suspend") SUSPEND,
            @JsonProperty("dismiss") DISMISS,
            @JsonProperty("letIn") LET_IN
        }
    }

    /**
     * Server to each of a person's chat devices, on connecting and whenever it changes: their settings, their friends, the requests
     * waiting for their answer, the ones they asked that weren't accepted yet, and who they blocked. A request they asked stays
     * waiting to them for a week however it was answered, unless accepted. Then the GitHub user IDs of this server's {@code admins},
     * who judge reports; where to email them; the messages this person {@code reported} that are still there; for an admin, the
     * {@code reports}; how much {@code room} their files have, where the server takes files; their {@code memo}; after how many
     * {@code chatDays} what's said is deleted, unless it's kept for good; and whether the server takes {@link Work}.
     */
    record State(Privacy privacy, Notifications notifications, List<Person> friends, List<Request> incoming, List<Request> outgoing, List<Person> blocked,
            @JsonInclude(JsonInclude.Include.NON_EMPTY) List<Long> admins, @JsonInclude(JsonInclude.Include.NON_ABSENT) Optional<String> contact,
            @JsonInclude(JsonInclude.Include.NON_EMPTY) List<Reported> reported, @JsonInclude(JsonInclude.Include.NON_ABSENT) Optional<Reports> reports,
            @JsonInclude(JsonInclude.Include.NON_ABSENT) Optional<Room> room, @JsonInclude(JsonInclude.Include.NON_ABSENT) Optional<Memo> memo,
            @JsonInclude(JsonInclude.Include.NON_ABSENT) OptionalInt chatDays, boolean work)
            implements FromServer
    {
        public State
        {
            requireNonNull(privacy, "privacy is null");
            requireNonNull(notifications, "notifications is null");
            friends = ImmutableList.copyOf(friends);
            incoming = ImmutableList.copyOf(incoming);
            outgoing = ImmutableList.copyOf(outgoing);
            blocked = ImmutableList.copyOf(blocked);
            checkArgument(friends.size() <= MAX_LISTED && incoming.size() <= MAX_LISTED && outgoing.size() <= MAX_LISTED && blocked.size() <= MAX_LISTED,
                    "Too many people");
            admins = admins == null ? ImmutableList.of() : ImmutableList.copyOf(admins);
            requireNonNull(contact, "contact is null").ifPresent(ServerFrame::checkEmail);
            reported = reported == null ? ImmutableList.of() : ImmutableList.copyOf(reported);
            requireNonNull(reports, "reports is null");
            requireNonNull(room, "room is null");
            requireNonNull(memo, "memo is null");
            requireNonNull(chatDays, "chatDays is null");
        }
    }

    /**
     * A person's memo: a conversation with themself, which their devices alone hear and no {@link Conversation} tells of. All its messages
     * are {@code sealed}, with keys the server never has.
     */
    record Memo(UUID conversation, GitHubUser github)
    {
        public Memo
        {
            requireNonNull(conversation, "conversation is null");
            requireNonNull(github, "github is null");
        }
    }

    /** The bytes a person's files take on the server, and the most they may. */
    record Room(long used, long most)
    {
        public Room
        {
            checkArgument(used >= 0 && most > 0, "Invalid room");
        }
    }

    /** A message a person reported, and what an admin did: nothing yet, left it, or suspended whoever wrote it. */
    record Reported(UUID message, Standing standing)
    {
        public Reported
        {
            requireNonNull(message, "message is null");
            requireNonNull(standing, "standing is null");
        }

        public enum Standing
        {
            @JsonProperty("waiting") WAITING,
            @JsonProperty("left") LEFT,
            @JsonProperty("suspended") SUSPENDED
        }
    }

    /** An admin's device asks for the next suspensions after the last decision it heard, when the server says some remain. */
    record ListSuspensions(UUID after)
            implements ChatFrame
    {
        public ListSuspensions
        {
            requireNonNull(after, "after is null");
        }
    }

    /** Only to the admin's device that asked, one decision for each person still suspended and how many more there are. */
    record Suspensions(UUID after, List<Reports.Done> done, int remaining)
            implements FromServer
    {
        public Suspensions
        {
            requireNonNull(after, "after is null");
            done = ImmutableList.copyOf(done);
            checkArgument(done.size() <= Reports.MOST && done.stream().allMatch(Reports.Done::suspended), "Invalid suspensions");
            checkArgument(remaining >= 0, "Invalid remaining count");
        }
    }

    /** To an admin: waiting reports and recent decisions, then older active suspensions, newest first. None concern the admin themself. */
    record Reports(List<Waiting> waiting, List<Done> done, @JsonInclude(JsonInclude.Include.NON_ABSENT) OptionalInt remaining)
    {
        /** Each of the waiting reports, recent decisions and a page of older suspensions. */
        public static final int MOST = 100;

        public Reports
        {
            waiting = ImmutableList.copyOf(waiting);
            done = ImmutableList.copyOf(done);
            checkArgument(requireNonNull(remaining, "remaining is null").orElse(0) >= 0, "Invalid remaining count");
        }

        /**
         * One message, or one person, that people reported: who it's about, since when they're here, in how many groups, and whether they're
         * suspended already; the group and topic a message was in, unless it was direct; the words as they were, the reported ones last; and
         * who reported it, first come first.
         */
        @JsonInclude(JsonInclude.Include.NON_ABSENT)
        public record Waiting(UUID id, GitHubUser about, long joinedAt, int groups, boolean suspended, Subject subject, Optional<Where> where, List<Said> said, List<By> by)
        {
            public Waiting
            {
                requireNonNull(id, "id is null");
                requireNonNull(about, "about is null");
                requireNonNull(subject, "subject is null");
                requireNonNull(where, "where is null");
                said = ImmutableList.copyOf(said);
                checkArgument(said.size() <= MAX_BEFORE + 1, "Too many messages");
                by = ImmutableList.copyOf(by);
                checkArgument(!by.isEmpty(), "A report has someone behind it");
            }

            /** A message, one that's deleted since, a friend request with its note, or a person without any words of theirs. */
            public enum Subject
            {
                @JsonProperty("message") MESSAGE,
                @JsonProperty("deleted") DELETED,
                @JsonProperty("request") REQUEST,
                @JsonProperty("person") PERSON
            }
        }

        public record Where(String group, String topic)
        {
            public Where
            {
                checkName(group);
                checkName(topic);
            }
        }

        /** Words, and copies of the files that came with them: of a picture the small one alone, and of any other its name. */
        public record Said(GitHubUser from, String text, long sentAt, @JsonInclude(JsonInclude.Include.NON_EMPTY) List<File> files)
        {
            public Said
            {
                requireNonNull(from, "from is null");
                files = checkFiles(files);
                checkWords(text, files, Optional.empty());
            }
        }

        @JsonInclude(JsonInclude.Include.NON_ABSENT)
        public record By(GitHubUser github, Report.Reason reason, Optional<String> note, long at)
        {
            public By
            {
                requireNonNull(github, "github is null");
                requireNonNull(reason, "reason is null");
                checkNote(note);
            }
        }

        /** What an admin decided about whom, and whether that person is suspended now. */
        public record Done(UUID id, GitHubUser about, Judge.Verdict verdict, GitHubUser by, long at, boolean suspended)
        {
            public Done
            {
                requireNonNull(id, "id is null");
                requireNonNull(about, "about is null");
                checkArgument(requireNonNull(verdict, "verdict is null") != Judge.Verdict.LET_IN, "Letting someone in ends no report");
                requireNonNull(by, "by is null");
            }
        }
    }

    /** Someone with a GitHub user on this server, and how many repositories they share with the person hearing it. */
    record Person(GitHubUser github, int shared)
    {
        public Person
        {
            requireNonNull(github, "github is null");
            checkArgument(shared >= 0, "Invalid shared count");
        }
    }

    /** A friend request: from or to whom, depending on the list it's in, and whether its note may be {@code offensive}. */
    @JsonInclude(JsonInclude.Include.NON_ABSENT)
    record Request(UUID id, Person person, Optional<String> note, long askedAt, boolean offensive)
    {
        public Request
        {
            requireNonNull(id, "id is null");
            requireNonNull(person, "person is null");
            checkNote(note);
        }
    }

    /**
     * Device to server: a message, with the ID its app made, to a conversation, or to a GitHub user, which starts their direct
     * conversation. The same ID again is kept once. The device hears it back in {@link Messages}, with its number. In a group's topic it
     * may go in the {@code thread} under another message. Its {@code files} are on the server before it goes; with one, it needs no words.
     * One to a {@link Memo} has its words, and what its files are, {@code sealed} instead.
     */
    @JsonInclude(JsonInclude.Include.NON_ABSENT)
    record Send(UUID id, Optional<UUID> conversation, @JsonProperty("githubID") Optional<Long> githubId, String text, Optional<UUID> replyTo, Optional<UUID> thread,
            @JsonInclude(JsonInclude.Include.NON_EMPTY) List<File> files, Optional<String> sealed)
            implements ChatFrame
    {
        public Send
        {
            requireNonNull(id, "id is null");
            checkArgument(requireNonNull(conversation, "conversation is null").isPresent() != requireNonNull(githubId, "githubId is null").isPresent(),
                    "A message goes to a conversation or to a GitHub user");
            checkArgument(githubId.orElse(1L) > 0, "Invalid GitHub user ID");
            files = checkFiles(files);
            checkWords(text, files, sealed);
            requireNonNull(replyTo, "replyTo is null");
            requireNonNull(thread, "thread is null");
        }
    }

    /**
     * A file in a message, by the ID its sender's app sent it to the server under. One that's a picture has a small one beside it there for
     * the chat to show, and one that's words, such as a log, has the first of them here.
     */
    @JsonInclude(JsonInclude.Include.NON_ABSENT)
    record File(UUID id, String name, long size, Optional<Picture> picture, Optional<Words> words)
    {
        public File
        {
            requireNonNull(id, "id is null");
            checkArgument(name != null && !BLANK.matchesAllOf(name) && name.length() <= MAX_FILE_NAME && name.codePoints().noneMatch(File::isMisleading), "Invalid file name");
            checkArgument(size >= 1 && size <= MAX_FILE, "Invalid file size");
            requireNonNull(picture, "picture is null");
            checkArgument(requireNonNull(words, "words is null").isEmpty() || picture.isEmpty(), "A picture has no words");
        }

        public File withoutWords()
        {
            return new File(id, name, size, picture, Optional.empty());
        }

        /** A path, what can't be read, or marks that turn the reading order around, by which a program can pass for a picture. */
        private static boolean isMisleading(int point)
        {
            return point == '/' || point == '\\' || isUnreadable(point) || point == 0x061C || point == 0x200E || point == 0x200F ||
                    point >= 0x202A && point <= 0x202E || point >= 0x2066 && point <= 0x2069;
        }

        /** Its size in pixels. */
        public record Picture(int width, int height)
        {
            public Picture
            {
                checkArgument(width >= 1 && width <= 100_000 && height >= 1 && height <= 100_000, "Invalid picture");
            }
        }

        /** Its first lines, and how many it has. */
        public record Words(String start, int lines)
        {
            public Words
            {
                checkText(start, MAX_START);
                checkArgument(lines >= 1, "Invalid lines");
            }
        }
    }

    /** Device to server: may it send and get files? They go over HTTPS, not on this connection, as {@code /v1/files} on the server. */
    record Pass()
            implements ChatFrame {}

    /** Server to the device that asked: what it shows with each of those requests, for an hour. */
    record Passed(String token)
            implements FromServer
    {
        public Passed
        {
            checkArgument(token != null && TOKEN.matcher(token).matches(), "Invalid token");
        }
    }

    /**
     * Device to server: the pictures, or the other files, {@code in} a conversation or in all of a group's topics, the newest first; or all
     * the files its person sent, the largest first. The first page is 0.
     */
    @JsonInclude(JsonInclude.Include.NON_ABSENT)
    record ListFiles(Which which, Optional<UUID> in, int page)
            implements ChatFrame
    {
        public ListFiles
        {
            checkArgument(requireNonNull(in, "in is null").isPresent() == (requireNonNull(which, "which is null") != Which.MINE), "Files are in a chat, or its person's");
            checkArgument(page >= 0 && page <= MAX_LISTED, "Invalid page");
        }

        public enum Which
        {
            @JsonProperty("pictures") PICTURES,
            @JsonProperty("others") OTHERS,
            @JsonProperty("mine") MINE
        }
    }

    /** Server to the device that asked: a page of those files, and how many there are. */
    @JsonInclude(JsonInclude.Include.NON_ABSENT)
    record ListedFiles(ListFiles.Which which, Optional<UUID> in, int page, List<Sent> files, int count)
            implements FromServer
    {
        public ListedFiles
        {
            requireNonNull(which, "which is null");
            requireNonNull(in, "in is null");
            files = ImmutableList.copyOf(files);
            checkArgument(files.size() <= MAX_FILES_LISTED, "Too many files");
        }

        /**
         * A file, and the message it's in: its ID, its number, who sent it when, for one in a thread the ID of the message whose thread it
         * is and the number that one is {@code under}, and for one of its person's own the name of the group or the person it went
         * {@code to}.
         */
        @JsonInclude(JsonInclude.Include.NON_ABSENT)
        public record Sent(File file, UUID conversation, UUID message, long number, Optional<UUID> thread, Optional<Long> under, GitHubUser from, long sentAt, Optional<String> to)
        {
            public Sent
            {
                requireNonNull(file, "file is null");
                requireNonNull(conversation, "conversation is null");
                requireNonNull(message, "message is null");
                requireNonNull(thread, "thread is null");
                requireNonNull(under, "under is null");
                requireNonNull(from, "from is null");
                requireNonNull(to, "to is null");
            }
        }
    }

    /** Device to server: take back one of its person's files, in a message or not in one yet. A message left with nothing goes with it. */
    record DropFile(UUID id)
            implements ChatFrame
    {
        public DropFile
        {
            requireNonNull(id, "id is null");
        }
    }

    /** Device to server: new words for one of its person's messages, {@code sealed} for one in a {@link Memo}. */
    @JsonInclude(JsonInclude.Include.NON_ABSENT)
    record Edit(UUID id, String text, Optional<String> sealed)
            implements ChatFrame
    {
        public Edit
        {
            requireNonNull(id, "id is null");
            checkWords(text, ImmutableList.of(), sealed);
        }
    }

    /**
     * Device to server: how far its person's work is, in a message of its own to a conversation, with the ID its app made. The same ID again
     * replaces what it said, and what's there already changes nothing.
     */
    record Share(UUID id, UUID conversation, Work work)
            implements ChatFrame
    {
        public Share
        {
            requireNonNull(id, "id is null");
            requireNonNull(conversation, "conversation is null");
            checkArgument(requireNonNull(work, "work is null").awaySince().isEmpty(), "Only the server says that a computer is away");
        }
    }

    /**
     * One piece of work on a pull request and how far it is: what kind it is, the review comments it answers, by their IDs on GitHub, whom it's
     * for, by their GitHub user IDs, who hear of its end; whether an {@code agent} does it, and for a review whether it's only of what changed since the
     * last one. Then its steps, what goes on {@code now} or how it ended, and since when the computer it runs on is away. None of it is
     * anybody's words, a command or the name of a file: each app says it in its own.
     */
    @JsonInclude(JsonInclude.Include.NON_ABSENT)
    record Work(Kind kind, String pull, List<Long> comments, List<Long> whom, boolean agent, boolean again, List<Step> steps, Optional<Now> now, Optional<End> end,
            Optional<Long> awaySince)
    {
        public Work
        {
            requireNonNull(kind, "kind is null");
            checkArgument(pull != null && PULL.matcher(pull).matches(), "Invalid pull request");
            comments = checkIds(comments);
            whom = checkIds(whom);
            steps = ImmutableList.copyOf(steps);
            checkArgument(!steps.isEmpty() && steps.getFirst().what() == What.START && steps.stream().map(Step::what).distinct().count() == steps.size(), "Invalid steps");
            checkArgument(requireNonNull(now, "now is null").isPresent() != requireNonNull(end, "end is null").isPresent(), "Work goes on or has ended");
            checkArgument(requireNonNull(awaySince, "awaySince is null").isEmpty() || now.isPresent(), "What has ended needs no computer");
        }

        public Work away(long since)
        {
            return new Work(kind, pull, comments, whom, agent, again, steps, now, end, Optional.of(since));
        }

        /** As far as it was when its person stopped showing it. */
        public Work unshared(long at)
        {
            return new Work(kind, pull, comments, whom, agent, again, steps, Optional.empty(), Optional.of(new End(End.How.UNSHARED, at)), Optional.empty());
        }

        private static List<Long> checkIds(List<Long> ids)
        {
            List<Long> checked = ImmutableList.copyOf(ids);
            checkArgument(checked.size() <= MAX_WORK_FOR && checked.stream().allMatch(id -> id > 0) && checked.stream().distinct().count() == checked.size(), "Invalid IDs");
            return checked;
        }

        /** Answers review comments, repairs a check that failed, reviews it, or does anything else on it. */
        public enum Kind
        {
            @JsonProperty("fix") FIX,
            @JsonProperty("check") CHECK,
            @JsonProperty("review") REVIEW,
            @JsonProperty("task") TASK
        }

        /**
         * What was done, or is: it started, read files, changed some, ran the tests or something else, waited for its person, checked what it found,
         * left the rest to its person, pushed commits, or posted a review.
         */
        public enum What
        {
            @JsonProperty("start") START,
            @JsonProperty("read") READ,
            @JsonProperty("change") CHANGE,
            @JsonProperty("test") TEST,
            @JsonProperty("run") RUN,
            @JsonProperty("wait") WAIT,
            @JsonProperty("check") CHECK,
            @JsonProperty("person") PERSON,
            @JsonProperty("push") PUSH,
            @JsonProperty("post") POST
        }

        /**
         * All that was done of one kind, since when: how many files, tests runs, waits, commits or comments, the lines added and removed, how
         * long it waited in milliseconds, whether the last tests passed, the last commit, or what the review said.
         */
        @JsonInclude(JsonInclude.Include.NON_ABSENT)
        public record Step(What what, long at, Optional<Integer> count, Optional<Integer> added, Optional<Integer> removed, Optional<Long> took, Optional<Boolean> passed,
                Optional<String> commit, Optional<Verdict> verdict)
        {
            public Step
            {
                requireNonNull(what, "what is null");
                checkArgument(at > 0, "Invalid time");
                checkArgument(requireNonNull(count, "count is null").orElse(1) > 0, "Invalid count");
                checkArgument(requireNonNull(added, "added is null").orElse(0) >= 0 && requireNonNull(removed, "removed is null").orElse(0) >= 0, "Invalid lines");
                checkArgument(requireNonNull(took, "took is null").orElse(0L) >= 0, "Invalid duration");
                requireNonNull(passed, "passed is null");
                checkArgument(requireNonNull(commit, "commit is null").filter(sha -> !COMMIT.matcher(sha).matches()).isEmpty(), "Invalid commit");
                requireNonNull(verdict, "verdict is null");
            }
        }

        public enum Verdict
        {
            @JsonProperty("approved") APPROVED,
            @JsonProperty("changes") CHANGES,
            @JsonProperty("commented") COMMENTED
        }

        public record Now(What what, long since)
        {
            public Now
            {
                requireNonNull(what, "what is null");
                checkArgument(since > 0, "Invalid time");
            }
        }

        public record End(How how, long at)
        {
            public End
            {
                requireNonNull(how, "how is null");
                checkArgument(at > 0, "Invalid time");
            }

            /** It's done, it couldn't finish, its person stopped it, or they only stopped showing it. */
            public enum How
            {
                @JsonProperty("done") DONE,
                @JsonProperty("failed") FAILED,
                @JsonProperty("stopped") STOPPED,
                @JsonProperty("unshared") UNSHARED
            }
        }
    }

    /** Device to server: take back one of its person's messages, or any in a group they're an admin of; it stays in its place as deleted. */
    record Delete(UUID id)
            implements ChatFrame
    {
        public Delete
        {
            requireNonNull(id, "id is null");
        }
    }

    /** Device to server: add or take back its person's reaction to a message. */
    record React(UUID id, String emoji, boolean on)
            implements ChatFrame
    {
        public React
        {
            requireNonNull(id, "id is null");
            checkArgument(emoji != null && EMOJI.matcher(emoji).matches(), "Invalid emoji");
        }
    }

    /**
     * Device to server: its person read a conversation up to this message number. Their other devices hear it, and the others in it
     * only when they show read receipts.
     */
    record Read(UUID conversation, long number)
            implements ChatFrame
    {
        public Read
        {
            requireNonNull(conversation, "conversation is null");
            checkArgument(number >= 1, "Invalid message number");
        }
    }

    /** Device to server: push nothing of a direct conversation, or of a whole group but what reaches its person, or push it again. */
    record Mute(UUID conversation, boolean muted)
            implements ChatFrame
    {
        public Mute
        {
            requireNonNull(conversation, "conversation is null");
        }
    }

    /** Device to server: keep a direct conversation, or a group, at the top of its person's own list, or no more. */
    record PinChat(UUID conversation, boolean pinned)
            implements ChatFrame
    {
        public PinChat
        {
            requireNonNull(conversation, "conversation is null");
        }
    }

    /** Device to server: pin a message for everyone in its conversation, or unpin it, whoever pinned it. One in a thread can't be. */
    record Pin(UUID id, boolean pinned)
            implements ChatFrame
    {
        public Pin
        {
            requireNonNull(id, "id is null");
        }
    }

    /**
     * Server to a person's devices: all of a conversation's pinned messages, the last pinned first, whenever one is pinned or unpinned,
     * and as a device catches up. One edited or deleted since comes in {@link Messages} only; a deleted one is pinned no more.
     */
    record Pins(UUID conversation, List<Pinned> pins)
            implements FromServer
    {
        public Pins
        {
            requireNonNull(conversation, "conversation is null");
            pins = ImmutableList.copyOf(pins);
            checkArgument(pins.size() <= MAX_PINS, "Too many pinned messages");
        }

        /** A pinned message, and who pinned it when. */
        public record Pinned(Message message, GitHubUser by, long at)
        {
            public Pinned
            {
                requireNonNull(message, "message is null");
                requireNonNull(by, "by is null");
            }
        }
    }

    /**
     * Device to server: the messages that hold every word of the query, letter case aside, in every conversation on its person's list, or
     * {@code in} one of them or in all of a group's topics. The first page is 0.
     */
    @JsonInclude(JsonInclude.Include.NON_ABSENT)
    record Search(String query, Optional<UUID> in, int page)
            implements ChatFrame
    {
        public Search
        {
            checkText(query, MAX_SEARCH);
            requireNonNull(in, "in is null");
            checkArgument(page >= 0 && page <= MAX_LISTED, "Invalid page");
        }
    }

    /** Server to the device that searched: a page of what it found, the newest first, and whether there are more. */
    @JsonInclude(JsonInclude.Include.NON_ABSENT)
    record Searched(String query, Optional<UUID> in, int page, List<Hit> hits, boolean more)
            implements FromServer
    {
        public Searched
        {
            checkText(query, MAX_SEARCH);
            requireNonNull(in, "in is null");
            hits = ImmutableList.copyOf(hits);
            checkArgument(hits.size() <= MAX_HITS, "Too many messages found");
        }

        /** A message, where it is, and for one in a thread the number of the message it's {@code under}. */
        @JsonInclude(JsonInclude.Include.NON_ABSENT)
        public record Hit(UUID conversation, Message message, Optional<Long> under)
        {
            public Hit
            {
                requireNonNull(conversation, "conversation is null");
                requireNonNull(message, "message is null");
                requireNonNull(under, "under is null");
            }
        }
    }

    /** Device to server: accept a message request, so both may write. */
    record Accept(UUID conversation)
            implements ChatFrame
    {
        public Accept
        {
            requireNonNull(conversation, "conversation is null");
        }
    }

    /** Device to server: take a conversation off its person's list until a new message comes; a hidden request stays waiting to its sender. */
    record Hide(UUID conversation)
            implements ChatFrame
    {
        public Hide
        {
            requireNonNull(conversation, "conversation is null");
        }
    }

    /**
     * Device to server, once connected: the latest change it holds of each conversation, however many. It hears each conversation on its
     * person's list, what changed since, or the newest messages of one it doesn't hold, then {@link CaughtUp}.
     */
    record CatchUp(List<Seen> seen)
            implements ChatFrame
    {
        public CatchUp
        {
            seen = ImmutableList.copyOf(seen);
        }

        public record Seen(UUID conversation, long change)
        {
            public Seen
            {
                requireNonNull(conversation, "conversation is null");
                checkArgument(change >= 0, "Invalid change");
            }
        }
    }

    /** Device to server: the page of messages before this number in a conversation, or in one of its threads. */
    @JsonInclude(JsonInclude.Include.NON_ABSENT)
    record Older(UUID conversation, Optional<UUID> thread, long before)
            implements ChatFrame
    {
        public Older
        {
            requireNonNull(conversation, "conversation is null");
            requireNonNull(thread, "thread is null");
            checkArgument(before >= 1, "Invalid message number");
        }
    }

    /**
     * Server to a person's devices: a conversation as it stands for them, whenever that changes. Read marks show for them, and for
     * the other of a direct one who shows read receipts. A group's {@code topic} names only them as a member; {@link Group} names
     * everyone. {@code mentions} are the unread messages that reach them, which {@code unread} counts too. A topic is muted and pinned as
     * its group is. A direct one whose other person left the server is over: hidden, with no members.
     */
    @JsonInclude(JsonInclude.Include.NON_ABSENT)
    record Conversation(UUID id, Status status, List<Member> members, Optional<Topic> topic, int unread, int mentions, boolean muted, boolean pinned)
            implements FromServer
    {
        public Conversation
        {
            requireNonNull(id, "id is null");
            requireNonNull(status, "status is null");
            members = ImmutableList.copyOf(members);
            requireNonNull(topic, "topic is null");
            checkArgument(unread >= 0 && mentions >= 0, "Invalid unread count");
        }

        /** Whose topic it is, its name, a subject, or a pull request or issue as owner/repo#12, and the number of its last message, in a thread or not. */
        public record Topic(UUID group, String name, long last)
        {
            public Topic
            {
                requireNonNull(group, "group is null");
                checkName(name);
            }
        }

        /** Open; a message request for them to accept; their own request, waiting on the other; or off their list. */
        public enum Status
        {
            @JsonProperty("open") OPEN,
            @JsonProperty("request") REQUEST,
            @JsonProperty("waiting") WAITING,
            @JsonProperty("hidden") HIDDEN
        }

        @JsonInclude(JsonInclude.Include.NON_ABSENT)
        public record Member(GitHubUser github, Optional<Long> read)
        {
            public Member
            {
                requireNonNull(github, "github is null");
                requireNonNull(read, "read is null");
            }
        }
    }

    /**
     * Server to a person's devices: messages of one conversation, oldest first: one as it's sent or changed, what changed since a
     * catch-up, or with {@code before} the page the device asked for. A device keeps each message's latest change. With {@code gap},
     * messages just before these may be missing, so the device drops what it holds older than the first. Messages in threads come as
     * they're sent or changed; the rest of a {@code thread} comes when a device asks for it.
     */
    @JsonInclude(JsonInclude.Include.NON_ABSENT)
    record Messages(UUID conversation, Optional<UUID> thread, List<Message> messages, boolean gap, Optional<Long> before)
            implements FromServer
    {
        public Messages
        {
            requireNonNull(conversation, "conversation is null");
            requireNonNull(thread, "thread is null");
            messages = ImmutableList.copyOf(messages);
            checkArgument(messages.size() <= MAX_PAGE, "Too many messages");
            requireNonNull(before, "before is null");
        }
    }

    /**
     * A message as it stands: its number in its conversation, the conversation's change that last touched it, and who reacted how. In a
     * group's topic also the message whose {@code thread} it's in, the {@code replies} in its own, the GitHub user IDs of the people it
     * {@code reaches} by naming or answering them or in a thread they're in, the review comment its sender {@code posted} it as on GitHub,
     * and the {@code event} it tells of, or the {@code work} it shows, instead of words. One whose words may be {@code offensive} is covered by an app
     * whose person wants that and isn't its sender's friend, and so are the pictures in it, whatever its words. One in a {@link Memo} is as it was
     * {@code sealed}.
     */
    @JsonInclude(JsonInclude.Include.NON_ABSENT)
    record Message(UUID id, long number, long change, GitHubUser from, String text, boolean offensive, Optional<UUID> replyTo, Optional<UUID> thread,
            Optional<Replies> replies, List<Long> reaches, Optional<String> posted, Optional<Event> event, long sentAt, Optional<Long> editedAt, boolean deleted,
            List<Reaction> reactions, @JsonInclude(JsonInclude.Include.NON_EMPTY) List<File> files, Optional<String> sealed, Optional<Work> work)
    {
        public Message
        {
            requireNonNull(id, "id is null");
            checkArgument(number >= 1 && change >= 1, "Invalid message number or change");
            requireNonNull(from, "from is null");
            requireNonNull(event, "event is null");
            files = checkFiles(files);
            requireNonNull(sealed, "sealed is null");
            requireNonNull(work, "work is null");
            if (deleted) {
                checkArgument("".equals(text) && files.isEmpty() && sealed.isEmpty() && work.isEmpty(), "A deleted message has nothing in it");
            }
            else if (work.isPresent()) {
                checkArgument("".equals(text) && files.isEmpty() && sealed.isEmpty(), "A message that shows work has nothing else in it");
            }
            else if (event.isEmpty() || !"".equals(text)) {
                checkWords(text, files, sealed);
            }
            requireNonNull(replyTo, "replyTo is null");
            requireNonNull(thread, "thread is null");
            requireNonNull(replies, "replies is null");
            reaches = ImmutableList.copyOf(reaches);
            checkPosted(requireNonNull(posted, "posted is null"));
            requireNonNull(editedAt, "editedAt is null");
            reactions = ImmutableList.copyOf(reactions);
        }

        /** How many replies a message's thread has, its last one, and the people who wrote the latest, last first. */
        public record Replies(int count, long lastNumber, long lastAt, List<GitHubUser> people)
        {
            public Replies
            {
                checkArgument(count >= 1 && lastNumber >= 1, "Invalid replies");
                people = ImmutableList.copyOf(people);
            }
        }

        /**
         * What {@code from} did: joined the group by a link of the person in {@code text}, or, between two people, came with the other's
         * invite; added or removed them, left, renamed it so, or pinned the message in {@code replyTo}.
         */
        public enum Event
        {
            @JsonProperty("joined") JOINED,
            @JsonProperty("added") ADDED,
            @JsonProperty("left") LEFT,
            @JsonProperty("removed") REMOVED,
            @JsonProperty("renamed") RENAMED,
            @JsonProperty("pinned") PINNED
        }

        public record Reaction(String emoji, List<GitHubUser> people)
        {
            public Reaction
            {
                checkArgument(emoji != null && EMOJI.matcher(emoji).matches(), "Invalid emoji");
                people = ImmutableList.copyOf(people);
                checkArgument(!people.isEmpty(), "A reaction has someone behind it");
            }
        }
    }

    /** Server to the device that caught up: everything it missed has come. */
    record CaughtUp()
            implements FromServer {}

    /** Device to server: its person's message in a thread also went to GitHub, as this review comment. */
    record Posted(UUID id, String url)
            implements ChatFrame
    {
        public Posted
        {
            requireNonNull(id, "id is null");
            checkPosted(Optional.of(url));
        }
    }

    /** Device to server: start a group with its person as admin, a General topic, and these friends of theirs. */
    record NewGroup(UUID id, String name, @JsonProperty("githubIDs") List<Long> githubIds)
            implements OfGroups
    {
        public NewGroup
        {
            requireNonNull(id, "id is null");
            checkName(name);
            githubIds = checkPeople(githubIds, 0);
        }
    }

    /** Device to server: start a topic in a group its person is in, with this ID, or list the one that has this name again. */
    record NewTopic(UUID id, UUID group, String name)
            implements OfGroups
    {
        public NewTopic
        {
            requireNonNull(id, "id is null");
            requireNonNull(group, "group is null");
            checkName(name);
        }
    }

    /** An admin's device to server: a new name for a group, or for one of its topics, by either's ID. */
    record Rename(UUID id, String name)
            implements OfGroups
    {
        public Rename
        {
            requireNonNull(id, "id is null");
            checkName(name);
        }
    }

    /** An admin's device to server: these friends of its person are in the group from now on. */
    record AddPeople(UUID group, @JsonProperty("githubIDs") List<Long> githubIds)
            implements OfGroups
    {
        public AddPeople
        {
            requireNonNull(group, "group is null");
            githubIds = checkPeople(githubIds, 1);
        }
    }

    /** Device to server: its person leaves a group, or, from an admin, someone else is out of it, which also stops its link. */
    record RemovePerson(UUID group, @JsonProperty("githubID") long githubId)
            implements OfGroups
    {
        public RemovePerson
        {
            requireNonNull(group, "group is null");
            checkArgument(githubId > 0, "Invalid GitHub user ID");
        }
    }

    /** An admin's device to server: someone in the group is an admin too, or no more. */
    record Admin(UUID group, @JsonProperty("githubID") long githubId, boolean on)
            implements OfGroups
    {
        public Admin
        {
            requireNonNull(group, "group is null");
            checkArgument(githubId > 0, "Invalid GitHub user ID");
        }
    }

    /** An admin's device to server: make the group's link, in place of the one before, for this many days and people. */
    @JsonInclude(JsonInclude.Include.NON_ABSENT)
    record Link(UUID group, int days, Optional<Integer> uses)
            implements OfGroups
    {
        public Link
        {
            requireNonNull(group, "group is null");
            checkArgument(days >= 1 && days <= MAX_LINK_DAYS, "Invalid days");
            checkArgument(uses.orElse(1) >= 1 && uses.orElse(1) <= MAX_PEOPLE, "Invalid uses");
        }
    }

    /** An admin's device to server: the group's link works no more. */
    record Unlink(UUID group)
            implements OfGroups
    {
        public Unlink
        {
            requireNonNull(group, "group is null");
        }
    }

    /** Server to the device that made a group's link: its code, which the server keeps only the hash of. */
    record Linked(UUID group, String code)
            implements FromServer
    {
        public Linked
        {
            requireNonNull(group, "group is null");
            checkCode(code);
        }
    }

    /** Device to server: what does this link join? */
    record Look(String code)
            implements OfGroups
    {
        public Look
        {
            checkCode(code);
        }
    }

    /** Server to the device that looked, or whose join the link no longer allows: the group behind a link, or nothing where it doesn't work. */
    @JsonInclude(JsonInclude.Include.NON_ABSENT)
    record Looked(String code, Optional<Invite> invite)
            implements FromServer
    {
        public Looked
        {
            checkCode(code);
            requireNonNull(invite, "invite is null");
        }

        /** The group, how many people are in it, which of them are the reader's friends, who made the link, and whether the reader is in it already. */
        public record Invite(UUID group, String name, int people, List<GitHubUser> friends, List<GitHubUser> admins, GitHubUser from, long expiresAt, boolean joined)
        {
            public Invite
            {
                requireNonNull(group, "group is null");
                checkName(name);
                checkArgument(people >= 1, "Invalid people count");
                friends = ImmutableList.copyOf(friends);
                admins = ImmutableList.copyOf(admins);
                requireNonNull(from, "from is null");
            }
        }
    }

    /** Device to server: its person joins the group behind this link. */
    record Join(String code)
            implements OfGroups
    {
        public Join
        {
            checkCode(code);
        }
    }

    /**
     * Server to a person's devices: a group they're in, whenever it changes, with everyone in it, first come first. Admins hear of its
     * link. Its topics are {@link Conversation}s.
     */
    @JsonInclude(JsonInclude.Include.NON_ABSENT)
    record Group(UUID id, String name, UUID general, List<Member> people, boolean muted, boolean pinned, Optional<Link> link)
            implements FromServer
    {
        public Group
        {
            requireNonNull(id, "id is null");
            checkName(name);
            requireNonNull(general, "general is null");
            people = ImmutableList.copyOf(people);
            requireNonNull(link, "link is null");
        }

        public record Member(GitHubUser github, boolean admin)
        {
            public Member
            {
                requireNonNull(github, "github is null");
            }
        }

        /** Until when a group's link works, and for how many more people. */
        @JsonInclude(JsonInclude.Include.NON_ABSENT)
        public record Link(GitHubUser from, long expiresAt, Optional<Integer> uses)
        {
            public Link
            {
                requireNonNull(from, "from is null");
                requireNonNull(uses, "uses is null");
            }
        }
    }

    /** Server to a person's devices: they aren't in this group any more. */
    record Gone(UUID group)
            implements FromServer
    {
        public Gone
        {
            requireNonNull(group, "group is null");
        }
    }

    private static List<Long> checkPeople(List<Long> githubIds, int least)
    {
        List<Long> people = ImmutableList.copyOf(githubIds);
        checkArgument(people.size() >= least && people.size() <= MAX_PEOPLE && people.stream().allMatch(id -> id > 0), "Invalid people");
        return people;
    }

    /** One line, without space at its ends. */
    private static void checkName(String name)
    {
        checkArgument(name != null && !name.isEmpty() && name.length() <= MAX_NAME && name.equals(BLANK.trimFrom(name)) && name.codePoints().noneMatch(ChatFrame::isUnreadable),
                "Invalid name");
    }

    private static void checkCode(String code)
    {
        checkArgument(code != null && CODE.matcher(code).matches(), "Invalid code");
    }

    private static void checkPosted(Optional<String> url)
    {
        checkArgument(url.isEmpty() || REVIEW_COMMENT.matcher(url.get()).matches(), "Invalid review comment");
    }

    private static void checkNote(Optional<String> note)
    {
        requireNonNull(note, "note is null");
        note.ifPresent(text -> checkText(text, MAX_NOTE));
    }

    private static List<File> checkFiles(List<File> files)
    {
        if (files == null) {
            return ImmutableList.of();
        }
        checkArgument(files.size() <= MAX_FILES && files.stream().map(File::id).distinct().count() == files.size(), "Invalid files");
        return ImmutableList.copyOf(files);
    }

    /** What a message says; one with files needs no words, and one that's sealed has none to read. */
    private static void checkWords(String text, List<File> files, Optional<String> sealed)
    {
        requireNonNull(sealed, "sealed is null");
        if (sealed.isPresent()) {
            checkArgument("".equals(text) && sealed.get().length() <= MAX_SEALED && SEALED.matcher(sealed.get()).matches(), "Invalid sealed message");
        }
        else if (files.isEmpty() || !"".equals(text)) {
            checkText(text, MAX_TEXT);
        }
    }

    /** Words a person wrote: not blank, and no control characters but line breaks and tabs. */
    private static void checkText(String text, int most)
    {
        checkArgument(text != null && !BLANK.matchesAllOf(text) && text.length() <= most &&
                text.codePoints().allMatch(point -> !isUnreadable(point) || point == '\n' || point == '\t'), "Invalid text");
    }

    /** A control character, or half of a pair: with one of those in it, an iPhone or Mac can't read a frame at all. */
    private static boolean isUnreadable(int point)
    {
        return Character.isISOControl(point) || Character.getType(point) == Character.SURROGATE;
    }
}
