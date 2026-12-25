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

import com.google.common.collect.ImmutableList;
import io.github.shiftinglabs.shifting.integration.google.GoogleMailAddress;
import org.junit.jupiter.api.Test;

import java.time.Duration;
import java.time.Instant;
import java.util.Base64;

import static java.nio.charset.StandardCharsets.UTF_8;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.junit.jupiter.api.Assertions.assertTimeoutPreemptively;

class TestGoogleMime
{
    static final String MESSAGE = String.join("\r\n",
            "From: =?UTF-8?Q?Riley_Park_=E2=9C=93?= <riley@example.com>",
            "To: Jamie Lee <jamie@example.com>, sam@example.com",
            "Cc: \"Ortiz, Sam\" <sam.ortiz@example.com>",
            "Reply-To: releases@example.com",
            "Subject: =?UTF-8?B?UmVsZWFzZSBzeW5jIOKAlCBub3Rlcw==?=",
            "Date: Sun, 6 Dec 2026 10:42:00 +0800 (CST)",
            "MIME-Version: 1.0",
            "Content-Type: multipart/mixed; boundary=outer",
            "",
            "--outer",
            "Content-Type: multipart/alternative; boundary=inner",
            "",
            "--inner",
            "Content-Type: text/plain; charset=ISO-8859-1",
            "Content-Transfer-Encoding: quoted-printable",
            "",
            "Caf=E9 at ten.",
            "",
            "On Fri, Dec 5, 2026 at 17:20, Sam Ortiz <sam@example.com>",
            "wrote:",
            "> Pin the image tag?",
            "--inner",
            "Content-Type: text/html; charset=UTF-8",
            "Content-Transfer-Encoding: base64",
            "",
            Base64.getMimeEncoder().encodeToString("<p>Café at <b>ten</b>.</p>".getBytes(UTF_8)),
            "--inner--",
            "--outer",
            "Content-Type: application/pdf; name=notes.pdf",
            "Content-Disposition: attachment; filename=notes.pdf",
            "Content-Transfer-Encoding: base64",
            "",
            "JVBERi0xLjQK",
            "--outer--",
            "");

    static String raw(String message)
    {
        return Base64.getUrlEncoder().encodeToString(message.getBytes(UTF_8));
    }

    @Test
    void readsAddressesEncodedHeadersAndBothBodies()
    {
        GoogleMime.Parsed parsed = GoogleMime.parse(raw(MESSAGE));

        assertThat(parsed.from()).isEqualTo(new GoogleMailAddress("Riley Park ✓", "riley@example.com"));
        assertThat(parsed.to()).extracting(GoogleMailAddress::email).containsExactly("jamie@example.com", "sam@example.com");
        assertThat(parsed.cc()).containsExactly(new GoogleMailAddress("Ortiz, Sam", "sam.ortiz@example.com"));
        assertThat(parsed.replyTo()).extracting(GoogleMailAddress::email).containsExactly("releases@example.com");
        assertThat(parsed.subject()).isEqualTo("Release sync — notes");
        assertThat(parsed.date()).contains(Instant.parse("2026-12-06T02:42:00Z"));
        assertThat(parsed.html()).contains("<p>Café at <b>ten</b>.</p>");
        assertThat(parsed.text()).startsWith("Café at ten.");
    }

    @Test
    void leavesReplyToEmptyWhenTheSenderSetNone()
    {
        String plain = "From: riley@example.com\r\nSubject: Hi\r\nContent-Type: text/plain\r\n\r\nHello\r\n";
        GoogleMime.Parsed parsed = GoogleMime.parse(raw(plain));
        assertThat(parsed.replyTo()).isEmpty();
        assertThat(parsed.html()).isEmpty();
        assertThat(parsed.text()).isEqualTo("Hello\r\n");
    }

    @Test
    void aMailWithOnlyHtmlReadsAsItsWords()
    {
        String html = "From: ben@demo.example\r\nSubject: Hi\r\nContent-Type: text/html; charset=UTF-8\r\n\r\n"
                + "<!DOCTYPE html><html><head><title>Mail</title><style>p { color: red }</style></head><body><!-- [if mso]> Outlook <![endif] -->"
                + "Hi Ana,<div>uploads&nbsp;over <b>10</b> MB fail,\r\n see <a class=\"x\" href=\"https://wiki.demo.example/limits?a=1&amp;b=2\">the limits</a>.</div>"
                + "<table><tr><td>Plan</td><td>Free &#8212; &lt;10&#x20;MB&gt;</td></tr></table><script>alert(1)</script></body></html>";
        GoogleMime.Parsed parsed = GoogleMime.parse(raw(html)).inWords();

        assertThat(parsed.html()).isEmpty();
        assertThat(parsed.text()).isEqualTo("Hi Ana,\nuploads over 10 MB fail, see (https://wiki.demo.example/limits?a=1&b=2) the limits.\n\nPlan Free — <10 MB>");
        // The sender's own text stays as it is.
        assertThat(GoogleMime.parse(raw(MESSAGE)).inWords().text()).startsWith("Café at ten.");
    }

    @Test
    void readsTheCharactersAndTagsThatAnHtmlMailWritesInItsOwnWay()
    {
        assertThat(GoogleMime.words("M&uuml;ller &ndash; it&rsquo;s &euro;5, isn&apos;t it&#63; &#128512;&#x1F600;")).isEqualTo("Müller – it’s €5, isn't it? 😀😀");
        // A tag does not end inside a value, unless nothing ends the value.
        assertThat(GoogleMime.words("See <a title=\"Home > Limits\" href='https://demo.example/x'>the limits</a>")).isEqualTo("See (https://demo.example/x) the limits");
        assertThat(GoogleMime.words("<p title=\"left open>Uploads</p><P title=Ana's>3 < 4</P>")).isEqualTo("Uploads\n\n3 < 4");
        // The end tag of a head may be missing.
        assertThat(GoogleMime.words("<html><head><title>Mail</title><meta charset=utf-8><body>Hi")).isEqualTo("Hi");
        // Half a character could not be sent on.
        assertThat(GoogleMime.words("Up&#55357;loads&#0;&#27; fail")).isEqualTo("Uploads fail");
    }

    @Test
    void knowsAnHtmlMailByTheTagItBeginsWith()
    {
        assertThat(ImmutableList.of("<!DOCTYPE html><html>", " \n<html>", "<div dir=\"ltr\">Hi", "<br/>Hi", "<!-- Outlook --><p>")).allMatch(GoogleMime::isHtml);
        assertThat(ImmutableList.of("Hi <b>Ana</b>", "<https://demo.example/limits> is down", "<ben@demo.example> wrote", "< 10 MB", "")).noneMatch(GoogleMime::isHtml);
    }

    @Test
    void aMailMadeToTakeLongReadsAsFastAsAnyOther()
    {
        for (String part : ImmutableList.of("<a href=\"https://demo.example/", "<a ", "<style>", "</style ", "<!--", "&#", "<div ", "</i>", "<a \"", "<a b='", "<a b=\"c\" ", "\"'", "&")) {
            assertTimeoutPreemptively(Duration.ofSeconds(20), () -> GoogleMime.words(part.repeat(2_000_000 / part.length())));
        }
    }

    @Test
    void refusesWhatIsNotAMessage()
    {
        assertThatThrownBy(() -> GoogleMime.parse("not base64 !")).hasMessage("Gmail returned a message Shifting could not read. Open it in Gmail.");
    }

    @Test
    void splitsTheNewestTextFromItsQuotedHistory()
    {
        GoogleMime.Split wrote = GoogleMime.split("Sounds good.\n\nOn Fri, Dec 5, 2026 at 17:20, Sam Ortiz <sam@example.com>\nwrote:\n> Pin the tag?\n");
        assertThat(wrote.text()).isEqualTo("Sounds good.");
        assertThat(wrote.quoted()).startsWith("On Fri, Dec 5").endsWith("> Pin the tag?");

        GoogleMime.Split trailing = GoogleMime.split("> earlier point\nMy answer.\n\n> older\n> history\n");
        assertThat(trailing.text()).isEqualTo("> earlier point\nMy answer.");
        assertThat(trailing.quoted()).isEqualTo("> older\n> history");

        String below = "On Fri, Dec 5, 2026 at 17:20, Sam Ortiz wrote:\n> Pin the tag?\n\nSounds good.";
        assertThat(GoogleMime.split("\n" + below)).isEqualTo(new GoogleMime.Split(below, ""));

        assertThat(GoogleMime.split("No history here.").quoted()).isEmpty();
        assertThat(GoogleMime.split("> all quoted\n> only").quoted()).isEmpty();
    }

    @Test
    void readsListHeadersAndDates()
    {
        assertThat(GoogleMime.address("Riley Park <riley@example.com>")).isEqualTo(new GoogleMailAddress("Riley Park", "riley@example.com"));
        assertThat(GoogleMime.address("CI for owner/repo")).isEqualTo(new GoogleMailAddress("CI for owner/repo", ""));
        assertThat(GoogleMime.date("Fri, 9 Oct 2026 09:15:00 +0800")).contains(Instant.parse("2026-10-09T01:15:00Z"));
        assertThat(GoogleMime.date("someday")).isEmpty();
    }

    @Test
    void keepsAttachmentNamesInsideTheirFolder()
    {
        assertThat(GoogleMime.safeName("../../etc/passwd")).isEqualTo("_.._etc_passwd").doesNotContain("/");
        assertThat(GoogleMime.safeName(".hidden")).isEqualTo("hidden");
        assertThat(GoogleMime.safeName("")).isEqualTo("attachment");
        assertThat(GoogleMime.safeName("a".repeat(200) + ".pdf")).hasSize(120).endsWith(".pdf");
    }
}
