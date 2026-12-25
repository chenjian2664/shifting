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
import com.fasterxml.jackson.databind.ObjectMapper;
import com.google.common.collect.ImmutableList;
import io.github.shiftinglabs.shifting.core.store.AppSettingsStore;
import io.github.shiftinglabs.shifting.integration.google.GoogleAccount;
import io.github.shiftinglabs.shifting.integration.google.GoogleAccountsListener;
import io.github.shiftinglabs.shifting.integration.google.GoogleAttachment;
import io.github.shiftinglabs.shifting.integration.google.GoogleMailPage;
import io.github.shiftinglabs.shifting.integration.google.GoogleMailThread;
import io.github.shiftinglabs.shifting.integration.google.GoogleMessage;
import io.github.shiftinglabs.shifting.integration.google.GoogleOutgoingMail;
import io.github.shiftinglabs.shifting.integration.google.GoogleSentMail;
import io.github.shiftinglabs.shifting.integration.google.GoogleStatus;
import io.github.shiftinglabs.shifting.integration.google.UnconfirmedMailException;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.TimeUnit;
import java.util.stream.IntStream;

import static java.util.stream.Collectors.joining;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyList;
import static org.mockito.ArgumentMatchers.anyMap;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.argThat;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doReturn;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class TestDefaultGoogleMailbox
{
    private final ObjectMapper mapper = new ObjectMapper();
    private final WorkspaceConnector connector = mock(WorkspaceConnector.class);
    private final WorkspaceConnector.Session session = mock(WorkspaceConnector.Session.class);
    private final AppSettingsStore settings = mock(AppSettingsStore.class);
    private final DefaultGoogleWorkspace accounts = new DefaultGoogleWorkspace(connector, settings, mapper, GoogleAccountsListener.NONE);
    @TempDir
    private Path temporary;
    private DefaultGoogleMailbox mailbox;
    private String profile;

    @BeforeEach
    void setup()
            throws Exception
    {
        when(settings.get(anyString())).thenReturn(Optional.empty());
        when(connector.installed()).thenReturn(true);
        when(connector.open(anyString(), any(Boolean.class), any(Runnable.class))).thenReturn(session);
        when(session.alive()).thenReturn(true);
        when(session.calls(anyList())).thenAnswer(invocation -> invocation.<List<WorkspaceConnector.Session.Call>>getArgument(0).stream()
                .map(call -> session.call(call.tool(), call.arguments()))
                .toList());
        when(session.call(eq("people_getMe"), anyMap())).thenReturn(json("{\"resourceName\":\"people/one\",\"emailAddresses\":[{\"value\":\"jamie@example.com\"}]}"));
        accounts.addAccount();
        long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(5);
        while (accounts.status().accounts().isEmpty() && System.nanoTime() < deadline) {
            Thread.sleep(10);
        }
        GoogleStatus status = accounts.status();
        profile = status.accounts().getFirst().profile();
        mailbox = new DefaultGoogleMailbox(accounts, temporary.resolve("attachments"));
    }

    @AfterEach
    void cleanup()
    {
        mailbox.close();
        accounts.close();
    }

    @Test
    void listsAPageWithItsFlagsFromMetadataReads()
            throws Exception
    {
        when(session.call(eq("gmail_search"), argThat(args -> "in:inbox".equals(args.get("query")))))
                .thenReturn(json("{\"messages\":[{\"id\":\"m1\"},{\"id\":\"m2\"}],\"nextPageToken\":\"next\"}"));
        when(session.call(eq("gmail_search"), argThat(args -> "(in:inbox) has:attachment".equals(args.get("query")))))
                .thenReturn(json("{\"messages\":[{\"id\":\"m2\"}]}"));
        when(session.call(eq("gmail_get"), argThat(args -> "m1".equals(args.get("messageId"))))).thenReturn(json("""
                {"id":"m1","threadId":"t1","labelIds":["INBOX","UNREAD","STARRED"],"from":"Riley Park <riley@example.com>","subject":"Release sync",
                 "snippet":"It&#39;s on","date":"Sun, 6 Dec 2026 10:42:00 +0800"}"""));
        when(session.call(eq("gmail_get"), argThat(args -> "m2".equals(args.get("messageId"))))).thenReturn(json("""
                {"id":"m2","threadId":"t2","labelIds":["INBOX"],"from":"CI for owner/repo","subject":"Run failed","snippet":"","date":""}"""));

        GoogleMailPage page = mailbox.search(profile, "in:inbox", "");

        assertThat(page.nextPageToken()).contains("next");
        assertThat(page.mail()).extracting(row -> row.id() + " " + row.unread() + " " + row.starred() + " " + row.attachments())
                .containsExactly("m1 true true false", "m2 false false true");
        assertThat(page.mail().getFirst().snippet()).isEqualTo("It's on");
        assertThat(page.mail().getFirst().from().email()).isEqualTo("riley@example.com");
        verify(session, never()).call(eq("gmail_get"), argThat(args -> "full".equals(args.get("format"))));
        // The attachment search and both rows' reads go out together.
        verify(session).calls(argThat(calls -> calls.size() == 3));
    }

    @Test
    void opensAMessageFromItsRawFormAndMarksItRead()
            throws Exception
    {
        when(session.call(eq("gmail_get"), argThat(args -> "full".equals(args.get("format"))))).thenReturn(json("""
                {"id":"m1","threadId":"t1","labelIds":["UNREAD"],"attachments":[{"filename":"notes.pdf","mimeType":"application/pdf","attachmentId":"a1","size":9}]}"""));
        when(session.call(eq("gmail_get"), argThat(args -> "raw".equals(args.get("format")))))
                .thenReturn(json("{\"id\":\"m1\",\"raw\":\"" + TestGoogleMime.raw(TestGoogleMime.MESSAGE) + "\"}"));

        GoogleMessage message = mailbox.open(profile, "m1");

        assertThat(message.html()).isPresent();
        assertThat(message.text()).isEqualTo("Café at ten.");
        assertThat(message.quoted()).startsWith("On Fri, Dec 5");
        assertThat(message.cc()).hasSize(1);
        assertThat(message.attachments()).extracting(file -> file.name() + " " + file.size()).containsExactly("notes.pdf 9");
        verify(session).call(eq("gmail_modify"), argThat(args -> List.of("UNREAD").equals(args.get("removeLabelIds"))));
    }

    @Test
    void opensMailWhoseRawFormIsOverOneMebibyte()
            throws Exception
    {
        String body = "x".repeat(1024 * 1024);
        when(session.call(eq("gmail_get"), argThat(args -> "full".equals(args.get("format"))))).thenReturn(json("{\"id\":\"m1\",\"labelIds\":[]}"));
        when(session.call(eq("gmail_get"), argThat(args -> "raw".equals(args.get("format")))))
                .thenReturn(json("{\"id\":\"m1\",\"raw\":\"" + TestGoogleMime.raw("Subject: Photos\r\nContent-Type: text/plain\r\n\r\n" + body) + "\"}"));

        assertThat(mailbox.open(profile, "m1").text()).isEqualTo(body);
    }

    @Test
    void readsLargeMailWithoutItsRawForm()
            throws Exception
    {
        when(session.call(eq("gmail_get"), argThat(args -> "full".equals(args.get("format"))))).thenReturn(json("""
                {"id":"m1","threadId":"t1","labelIds":[],"from":"riley@example.com","to":"jamie@example.com","subject":"Video","body":"See attached.",
                 "attachments":[{"filename":"demo.mov","mimeType":"video/quicktime","attachmentId":"a1","size":20000000}]}"""));
        GoogleMessage message = mailbox.open(profile, "m1");
        assertThat(message.text()).isEqualTo("See attached.");
        assertThat(message.html()).isEmpty();
        verify(session, never()).call(eq("gmail_get"), argThat(args -> "raw".equals(args.get("format"))));
        verify(session, never()).call(eq("gmail_modify"), anyMap());
    }

    @Test
    void readsAMailWithItsAnswersAndLeavesThemUnread()
            throws Exception
    {
        when(session.call(eq("gmail_search"), anyMap())).thenReturn(json("""
                {"messages":[{"id":"m3","threadId":"t1"},{"id":"x1","threadId":"t9"},{"id":"d1","threadId":"t1"},{"id":"m2","threadId":"t1"},{"id":"t1","threadId":"t1"}]}"""));
        full("t1", "\"UNREAD\"", "[{\"filename\":\"notes.pdf\",\"mimeType\":\"application/pdf\",\"attachmentId\":\"a1\",\"size\":9}]");
        full("m2", "\"UNREAD\"", "[]");
        full("d1", "\"DRAFT\"", "[]");
        full("m3", "\"SENT\"", "[]");
        raw("t1", TestGoogleMime.MESSAGE);
        raw("m2", "From: ben@demo.example\r\nTo: jamie@example.com\r\nSubject: Re: Release sync\r\nContent-Type: text/html\r\n\r\n<p>At <b>eleven</b>.</p>");
        raw("m3", "From: jamie@example.com\r\nTo: ben@demo.example\r\nSubject: Re: Release sync\r\n\r\nFine.\r\n");

        GoogleMailThread thread = mailbox.thread(profile, "t1", "AW: Re[2]: Release \"sync\" — notes");

        // What stands before the subject differs from answer to answer.
        verify(session).call(eq("gmail_search"), argThat(args -> "subject:\"Release  sync  — notes\"".equals(args.get("query"))));
        assertThat(thread.leftOut()).isZero();
        assertThat(thread.messages()).extracting(message -> message.from().email() + ": " + message.text())
                .containsExactly("riley@example.com: Café at ten.", "ben@demo.example: At eleven.", "jamie@example.com: Fine.");
        assertThat(thread.messages().getFirst()).satisfies(first -> {
            assertThat(first.to()).hasSize(2);
            assertThat(first.cc()).hasSize(1);
            assertThat(first.subject()).isEqualTo("Release sync — notes");
            assertThat(first.date()).isPresent();
            assertThat(first.attachments()).extracting(GoogleAttachment::name).containsExactly("notes.pdf");
        });
        assertThat(thread.messages()).allSatisfy(message -> assertThat(message.html()).isEmpty());
        verify(session, never()).call(eq("gmail_modify"), anyMap());
    }

    @Test
    void readsTheFirstMailAndTheNewestAnswersOfALongThread()
            throws Exception
    {
        String ids = IntStream.rangeClosed(1, 40).mapToObj(number -> "{\"id\":\"m" + (41 - number) + "\",\"threadId\":\"t1\"}").collect(joining(","));
        when(session.call(eq("gmail_search"), anyMap())).thenReturn(json("{\"messages\":[" + ids + "]}"));
        when(session.call(eq("gmail_get"), anyMap())).thenAnswer(call -> {
            String id = (String) call.<Map<String, Object>>getArgument(1).get("messageId");
            // All of them together are more than the connector can carry.
            return json("{\"id\":\"" + id + "\",\"threadId\":\"t1\",\"from\":\"ben@demo.example\",\"body\":\"" + id + "\",\"raw\":\""
                    + TestGoogleMime.raw("Subject: a\r\n\r\nraw " + id) + "\",\"attachments\":[{\"filename\":\"a.png\",\"mimeType\":\"image/png\",\"attachmentId\":\"a1\","
                    + "\"size\":2000000}]}");
        });

        GoogleMailThread thread = mailbox.thread(profile, "t1", "Uploads");

        assertThat(thread.leftOut()).isEqualTo(15);
        assertThat(thread.messages()).hasSize(25).extracting(GoogleMessage::text).startsWith("m1", "m17", "m18").endsWith("m38", "raw m39", "raw m40");
    }

    @Test
    void aSubjectGmailCannotSearchForStillFindsARecentMail()
            throws Exception
    {
        when(session.call(eq("gmail_search"), anyMap())).thenReturn(json("{}"));
        doReturn(json("{\"messages\":[{\"id\":\"m2\",\"threadId\":\"t1\"},{\"id\":\"x1\",\"threadId\":\"t9\"},{\"id\":\"t1\",\"threadId\":\"t1\"}]}"))
                .when(session).call(eq("gmail_search"), argThat(args -> args != null && "".equals(args.get("query"))));
        full("t1", "", "[]");
        full("m2", "", "[]");
        raw("t1", "Subject: !!!\r\n\r\nHello");
        raw("m2", "Subject: Re: !!!\r\n\r\nYes?");

        assertThat(mailbox.thread(profile, "t1", "!!!").messages()).extracting(GoogleMessage::text).containsExactly("Hello", "Yes?");
    }

    @Test
    void aMailNoSearchFindsIsReadByTheIdOfItsThread()
            throws Exception
    {
        when(session.call(eq("gmail_search"), anyMap())).thenReturn(json("{}"));
        full("t1", "\"INBOX\"", "[]");
        raw("t1", "From: ben@demo.example\r\n\r\nHello");
        assertThat(mailbox.thread(profile, "t1", "Re: ").messages()).extracting(GoogleMessage::text).containsExactly("Hello");
        verify(session).call(eq("gmail_search"), argThat(args -> "".equals(args.get("query"))));

        // In the trash, or gone for good.
        full("t1", "\"TRASH\"", "[]");
        assertThat(mailbox.thread(profile, "t1", "").messages()).isEmpty();
        when(session.call(eq("gmail_get"), anyMap())).thenThrow(new GoogleCallException("gmail_get", "Requested entity was not found."));
        assertThat(mailbox.thread(profile, "t1", "").messages()).isEmpty();
        doThrow(new GoogleCallException("gmail_get", "Quota exceeded")).when(session).call(eq("gmail_get"), anyMap());
        assertThatThrownBy(() -> mailbox.thread(profile, "t1", "")).hasMessage("Google: Quota exceeded");
    }

    @Test
    void aMailThatCannotBeParsedDoesNotHideTheOthers()
            throws Exception
    {
        when(session.call(eq("gmail_search"), anyMap())).thenReturn(json("{\"messages\":[{\"id\":\"m2\",\"threadId\":\"t1\"},{\"id\":\"m1\",\"threadId\":\"t1\"}]}"));
        full("m1", "", "[]");
        full("m2", "", "[]");
        raw("m1", "Subject: a\r\n\r\nHello");
        raw("m2", "From: ben@@demo.example\r\n\r\nNever read");

        assertThat(mailbox.thread(profile, "t1", "a").messages()).extracting(GoogleMessage::text).containsExactly("Hello", "Body of m2");
        assertThatThrownBy(() -> mailbox.open(profile, "m2")).hasMessage("Gmail returned a message Shifting could not read. Open it in Gmail.");
    }

    @Test
    void searchesALongSubjectUpToAWholeWord()
            throws Exception
    {
        when(session.call(eq("gmail_search"), anyMap())).thenReturn(json("{}"));
        when(session.call(eq("gmail_get"), anyMap())).thenThrow(new GoogleCallException("gmail_get", "Requested entity was not found."));

        mailbox.thread(profile, "t1", "Uploads over ten megabytes ".repeat(20));

        verify(session).call(eq("gmail_search"), argThat(args -> ("subject:\"" + "Uploads over ten megabytes ".repeat(3) + "Uploads over ten\"").equals(args.get("query"))));
        assertThatThrownBy(() -> mailbox.thread(profile, "t1 OR from:ben", "a")).hasMessage("Unknown message.");
    }

    private void full(String id, String labels, String attachments)
            throws Exception
    {
        doReturn(json("{\"id\":\"" + id + "\",\"threadId\":\"t1\",\"labelIds\":[" + labels + "],\"from\":\"ben@demo.example\",\"body\":\"Body of " + id
                + "\",\"attachments\":" + attachments + "}")).when(session).call(eq("gmail_get"), argThat(args -> args != null && id.equals(args.get("messageId"))
                && "full".equals(args.get("format"))));
    }

    private void raw(String id, String message)
            throws Exception
    {
        doReturn(json("{\"id\":\"" + id + "\",\"raw\":\"" + TestGoogleMime.raw(message) + "\"}")).when(session).call(eq("gmail_get"), argThat(args -> args != null
                && id.equals(args.get("messageId")) && "raw".equals(args.get("format"))));
    }

    @Test
    void sendsARepliesInItsThreadAndNewMailDirectly()
            throws Exception
    {
        when(session.call(eq("gmail_get"), argThat(args -> "metadata".equals(args.get("format"))))).thenReturn(json("{\"id\":\"m1\",\"threadId\":\"t1\"}"));
        when(session.call(eq("gmail_createDraft"), anyMap())).thenReturn(json("{\"id\":\"d1\"}"));
        when(session.call(eq("gmail_sendDraft"), anyMap())).thenReturn(json("{\"id\":\"s1\",\"threadId\":\"t1\",\"status\":\"sent\"}"));
        when(session.call(eq("gmail_send"), anyMap())).thenReturn(json("{\"id\":\"s2\"}"));

        assertThat(mailbox.send(profile, new GoogleOutgoingMail(ImmutableList.of("riley@example.com"), ImmutableList.of("sam@example.com"), "Re: Release sync", "Thanks.",
                Optional.of("m1"), Optional.empty()))).isEqualTo(new GoogleSentMail("s1", "t1"));
        verify(session).call(eq("gmail_createDraft"), argThat(args -> "t1".equals(args.get("threadId")) && List.of("sam@example.com").equals(args.get("cc"))));
        verify(session).call(eq("gmail_sendDraft"), argThat(args -> "d1".equals(args.get("draftId"))));

        // A sent message is sent, also when Google does not name its thread.
        assertThat(mailbox.send(profile, new GoogleOutgoingMail(ImmutableList.of("riley@example.com"), ImmutableList.of(), "Hello", "Hi.", Optional.empty(), Optional.empty())))
                .isEqualTo(new GoogleSentMail("s2", "s2"));
        verify(session).call(eq("gmail_send"), argThat(args -> !args.containsKey("cc") && !args.containsKey("threadId")));
    }

    @Test
    void forwardsTheOriginalsAttachments()
            throws Exception
    {
        when(session.call(eq("gmail_get"), argThat(args -> "full".equals(args.get("format"))))).thenReturn(json("""
                {"id":"m1","threadId":"t1","attachments":[{"filename":"notes.pdf","mimeType":"application/pdf","attachmentId":"a1","size":9}]}"""));
        when(session.call(eq("gmail_downloadAttachment"), anyMap())).thenAnswer(call -> {
            Map<String, Object> args = call.getArgument(1);
            Files.writeString(Path.of((String) args.get("localPath")), "%PDF");
            return json("{\"message\":\"saved\"}");
        });
        when(session.call(eq("gmail_createDraft"), anyMap())).thenReturn(json("{\"id\":\"d1\"}"));
        when(session.call(eq("gmail_sendDraft"), anyMap())).thenReturn(json("{\"id\":\"s1\"}"));

        mailbox.send(profile, new GoogleOutgoingMail(ImmutableList.of("alex@example.com"), ImmutableList.of(), "Fwd: Notes", "FYI", Optional.empty(), Optional.of("m1")));

        verify(session).call(eq("gmail_createDraft"), argThat(args -> args.get("attachments") instanceof List<?> files && files.size() == 1
                && ((Map<?, ?>) files.getFirst()).get("filename").equals("notes.pdf")
                && ((String) ((Map<?, ?>) files.getFirst()).get("filePath")).startsWith(temporary.resolve("attachments").toString())));
    }

    @Test
    void saysWhyGoogleRefusedASendAndWhenASendIsUnconfirmed()
            throws Exception
    {
        GoogleOutgoingMail mail = new GoogleOutgoingMail(ImmutableList.of("riley@example.com"), ImmutableList.of(), "Hello", "Hi.", Optional.empty(), Optional.empty());
        when(session.call(eq("gmail_send"), anyMap())).thenThrow(new GoogleCallException("gmail_send", "Daily user sending limit exceeded."));
        assertThatThrownBy(() -> mailbox.send(profile, mail)).hasMessage("Google: Daily user sending limit exceeded.");

        when(session.call(eq("gmail_send"), anyMap())).thenThrow(new IllegalStateException("Google did not respond in time."));
        assertThatThrownBy(() -> mailbox.send(profile, mail)).isInstanceOf(UnconfirmedMailException.class)
                .hasMessage("Sending could not be confirmed. Check Sent mail and Drafts in Gmail before trying again.");
    }

    @ParameterizedTest
    @ValueSource(strings = {"request to https://gmail.googleapis.com/gmail/v1/users/me/messages/send failed, reason: socket hang up", "read ECONNRESET", "network timeout at: https://gmail.googleapis.com",
            "Request failed with status code 502", "Internal error encountered.", "The service is currently unavailable."})
    void aBrokenConnectionIsNoRefusal(String words)
    {
        GoogleOutgoingMail mail = new GoogleOutgoingMail(ImmutableList.of("riley@example.com"), ImmutableList.of(), "Hello", "Hi.", Optional.empty(), Optional.empty());
        when(session.call(eq("gmail_send"), anyMap())).thenThrow(new GoogleCallException("gmail_send", words));
        assertThatThrownBy(() -> mailbox.send(profile, mail)).isInstanceOf(UnconfirmedMailException.class);
    }

    @ParameterizedTest
    @ValueSource(strings = {"Invalid To header", "Recipient address required", "request to https://gmail.googleapis.com failed, reason: getaddrinfo ENOTFOUND gmail.googleapis.com"})
    void afterARefusalNothingWasSent(String words)
    {
        GoogleOutgoingMail mail = new GoogleOutgoingMail(ImmutableList.of("riley@example.com"), ImmutableList.of(), "Hello", "Hi.", Optional.empty(), Optional.empty());
        when(session.call(eq("gmail_send"), anyMap())).thenThrow(new GoogleCallException("gmail_send", words));
        assertThatThrownBy(() -> mailbox.send(profile, mail)).isNotInstanceOf(UnconfirmedMailException.class).hasMessage("Google: " + words);
    }

    @Test
    void aThreadOpensInTheAccountThatHasIt()
    {
        GoogleAccount account = new GoogleAccount("p1", "people/one", "ana+work@demo.example", "Ana", GoogleAccount.State.READY, Optional.empty());
        assertThat(account.threadPage("t1")).isEqualTo("https://mail.google.com/mail/?authuser=ana%2Bwork%40demo.example#all/t1");
    }

    @Test
    void refusesMailThatIsNotReadyToSend()
    {
        assertThatThrownBy(() -> mailbox.send(profile, new GoogleOutgoingMail(ImmutableList.of(), ImmutableList.of(), "Hi", "Hi.", Optional.empty(), Optional.empty())))
                .hasMessage("Add at least one recipient.");
        assertThatThrownBy(() -> mailbox.send(profile, new GoogleOutgoingMail(ImmutableList.of("riley@example.com>, x"), ImmutableList.of(), "Hi", "Hi.", Optional.empty(),
                Optional.empty()))).hasMessage("riley@example.com>, x is not an email address.");
        assertThatThrownBy(() -> mailbox.send(profile, new GoogleOutgoingMail(ImmutableList.of("riley@example.com"), ImmutableList.of(), "Hi\nBcc: x", "Hi.",
                Optional.empty(), Optional.empty()))).hasMessage("Enter a subject on one line.");
    }

    @Test
    void savesAnAttachmentUnderItsOwnNameInThePrivateFolder()
            throws Exception
    {
        when(session.call(eq("gmail_get"), argThat(args -> "full".equals(args.get("format"))))).thenReturn(json("""
                {"id":"m1","threadId":"t1","attachments":[{"filename":"../notes.pdf","mimeType":"application/pdf","attachmentId":"a1","size":9}]}"""));
        when(session.call(eq("gmail_downloadAttachment"), anyMap())).thenAnswer(call -> {
            Map<String, Object> args = call.getArgument(1);
            Files.writeString(Path.of((String) args.get("localPath")), "%PDF");
            return json("{}");
        });

        Path saved = mailbox.attachment(profile, "m1", "a1");
        assertThat(saved.getFileName().toString()).isEqualTo("_notes.pdf");
        assertThat(saved.getParent().getParent()).isEqualTo(temporary.resolve("attachments"));
        assertThatThrownBy(() -> mailbox.attachment(profile, "m1", "a2")).hasMessage("That attachment is no longer in this message.");
    }

    @Test
    void writesLabelsForArchiveStarAndUnread()
            throws Exception
    {
        when(session.call(eq("gmail_modify"), anyMap())).thenReturn(json("{}"));
        mailbox.archive(profile, "m1");
        mailbox.star(profile, "m1", true);
        mailbox.markUnread(profile, "m1");
        verify(session).call(eq("gmail_modify"), argThat(args -> List.of("INBOX").equals(args.get("removeLabelIds"))));
        verify(session).call(eq("gmail_modify"), argThat(args -> List.of("STARRED").equals(args.get("addLabelIds"))));
        verify(session).call(eq("gmail_modify"), argThat(args -> List.of("UNREAD").equals(args.get("addLabelIds"))));
    }

    private JsonNode json(String value)
            throws Exception
    {
        return mapper.readTree(value);
    }
}
