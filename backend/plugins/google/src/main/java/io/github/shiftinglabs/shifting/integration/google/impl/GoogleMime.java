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
import jakarta.mail.Address;
import jakarta.mail.BodyPart;
import jakarta.mail.Message;
import jakarta.mail.MessagingException;
import jakarta.mail.Multipart;
import jakarta.mail.Part;
import jakarta.mail.Session;
import jakarta.mail.internet.AddressException;
import jakarta.mail.internet.ContentType;
import jakarta.mail.internet.InternetAddress;
import jakarta.mail.internet.MailDateFormat;
import jakarta.mail.internet.MimeMessage;
import jakarta.mail.internet.MimeUtility;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.UnsupportedEncodingException;
import java.nio.charset.Charset;
import java.nio.charset.IllegalCharsetNameException;
import java.nio.charset.UnsupportedCharsetException;
import java.text.ParseException;
import java.time.Instant;
import java.util.Base64;
import java.util.Date;
import java.util.List;
import java.util.Optional;
import java.util.Properties;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import static java.nio.charset.StandardCharsets.UTF_8;

/** Reads a raw Gmail message: its addresses, its HTML and plain-text parts, and where its newest text ends and its quoted history starts. */
final class GoogleMime
{
    private static final Session SESSION = Session.getInstance(new Properties());
    private static final Pattern QUOTE_HEADER = Pattern.compile("(?m)^(?:On [^\\n]{3,300}?(?:\\n[^\\n]{0,160}?)?wrote:[ \\t]*$|-{2,}[ \\t]*Original Message[ \\t]*-{2,}[ \\t]*$)");
    // The parts of an HTML mail. Each goes over a text only once, whoever wrote it: what is not seen takes all up to its end, and a tag ends before the next one.
    private static final Pattern UNSEEN = Pattern.compile("(?is)<!--.*?(?:-->|\\z)|<(head|style|script)\\b.*?(?:</\\1\\s*+>|\\z)");
    private static final Pattern LINK = Pattern.compile("(?i)<a\\s([^<>]*+)>");
    private static final Pattern ADDRESS = Pattern.compile("(?i)\\bhref\\s*=\\s*[\"']?(https?://[^\"'\\s]++)");
    private static final Pattern LINE = Pattern.compile("(?i)</?(?:br|hr|p|div|tr|li|h[1-6]|blockquote|pre|table|ul|ol)\\b[^<>]*+>");
    private static final Pattern CELL_END = Pattern.compile("(?i)</t[dh]\\b[^<>]*+>");
    private static final Pattern TAG = Pattern.compile("</?[a-zA-Z!?][^<>]*+>");
    private static final Pattern CHARACTER = Pattern.compile("&#(?:(\\d{1,6})|[xX]([0-9a-fA-F]{1,5}));");
    private static final int DEPTH = 12;
    private static final int NAME_LIMIT = 120;

    private GoogleMime() {}

    record Parsed(GoogleMailAddress from, List<GoogleMailAddress> to, List<GoogleMailAddress> cc, List<GoogleMailAddress> replyTo, String subject,
            Optional<Instant> date, Optional<String> html, String text)
    {
        /** The same without its HTML, whose words are the text when the sender wrote no other. */
        Parsed inWords()
        {
            return new Parsed(from, to, cc, replyTo, subject, date, Optional.empty(), text.isBlank() ? html.map(GoogleMime::words).orElse("") : text);
        }
    }

    /** The newest text and the quoted history after it, which the reader folds. */
    record Split(String text, String quoted) {}

    static Parsed parse(String raw)
    {
        try {
            MimeMessage message = new MimeMessage(SESSION, new ByteArrayInputStream(Base64.getUrlDecoder().decode(raw)));
            Bodies bodies = new Bodies();
            walk(message, bodies, 0);
            List<GoogleMailAddress> from = addresses(message.getFrom());
            return new Parsed(from.isEmpty() ? new GoogleMailAddress("", "") : from.getFirst(),
                    addresses(message.getRecipients(Message.RecipientType.TO)), addresses(message.getRecipients(Message.RecipientType.CC)),
                    message.getHeader("Reply-To") == null ? ImmutableList.of() : addresses(message.getReplyTo()),
                    Optional.ofNullable(message.getSubject()).orElse(""), Optional.ofNullable(message.getSentDate()).map(Date::toInstant),
                    Optional.ofNullable(bodies.html), Optional.ofNullable(bodies.text).orElse(""));
        }
        catch (IllegalArgumentException | MessagingException | IOException failure) {
            throw new IllegalStateException("Gmail returned a message Shifting could not read. Open it in Gmail.");
        }
    }

    private static final class Bodies
    {
        private String html;
        private String text;
    }

    private static void walk(Part part, Bodies bodies, int depth)
            throws MessagingException, IOException
    {
        if (depth > DEPTH || Part.ATTACHMENT.equalsIgnoreCase(part.getDisposition())) {
            return;
        }
        if (part.isMimeType("multipart/*") && part.getContent() instanceof Multipart multipart) {
            for (int index = 0; index < multipart.getCount(); index++) {
                BodyPart child = multipart.getBodyPart(index);
                walk(child, bodies, depth + 1);
            }
        }
        else if (part.isMimeType("text/html") && bodies.html == null && part.getFileName() == null) {
            bodies.html = text(part);
        }
        else if (part.isMimeType("text/plain") && bodies.text == null && part.getFileName() == null) {
            bodies.text = text(part);
        }
    }

    private static String text(Part part)
            throws MessagingException, IOException
    {
        try {
            Object content = part.getContent();
            if (content instanceof String text) {
                return text;
            }
        }
        catch (UnsupportedEncodingException failure) {
            // A charset Java does not know; UTF-8 shows most of it.
        }
        try (InputStream input = part.getInputStream()) {
            return new String(input.readAllBytes(), charset(part.getContentType()));
        }
    }

    private static Charset charset(String contentType)
    {
        try {
            String name = new ContentType(contentType).getParameter("charset");
            return name == null ? UTF_8 : Charset.forName(MimeUtility.javaCharset(name));
        }
        catch (MessagingException | IllegalCharsetNameException | UnsupportedCharsetException failure) {
            return UTF_8;
        }
    }

    private static List<GoogleMailAddress> addresses(Address[] addresses)
    {
        if (addresses == null) {
            return ImmutableList.of();
        }
        ImmutableList.Builder<GoogleMailAddress> list = ImmutableList.builder();
        for (Address address : addresses) {
            if (address instanceof InternetAddress internet && internet.getAddress() != null) {
                list.add(new GoogleMailAddress(Optional.ofNullable(internet.getPersonal()).orElse(""), internet.getAddress()));
            }
        }
        return list.build();
    }

    /** The first mailbox in a header value such as {@code Riley Park <riley@example.com>}; the whole value as the name when it is not one. */
    static GoogleMailAddress address(String header)
    {
        try {
            InternetAddress[] parsed = InternetAddress.parseHeader(decoded(header), false);
            if (parsed.length > 0 && parsed[0].getAddress() != null && parsed[0].getAddress().contains("@")) {
                return new GoogleMailAddress(Optional.ofNullable(parsed[0].getPersonal()).orElse(""), parsed[0].getAddress());
            }
        }
        catch (AddressException failure) {
            // Shown as written below.
        }
        return new GoogleMailAddress(decoded(header).strip(), "");
    }

    static Optional<Instant> date(String header)
    {
        if (header.isBlank()) {
            return Optional.empty();
        }
        try {
            return Optional.of(new MailDateFormat().parse(header).toInstant());
        }
        catch (ParseException failure) {
            return Optional.empty();
        }
    }

    private static String decoded(String header)
    {
        try {
            return MimeUtility.decodeText(header);
        }
        catch (UnsupportedEncodingException failure) {
            return header;
        }
    }

    /** Gmail's snippets come HTML-escaped. */
    static String unescape(String snippet)
    {
        return snippet.replace("&lt;", "<").replace("&gt;", ">").replace("&quot;", "\"").replace("&#39;", "'").replace("&amp;", "&");
    }

    /** The words of an HTML mail, its paragraphs and rows on lines of their own, and the address of a link before what the link is called. */
    static String words(String html)
    {
        String text = UNSEEN.matcher(html).replaceAll(" ").replaceAll("\\s+", " ");
        text = LINK.matcher(text).replaceAll(link -> ADDRESS.matcher(link.group(1)).results().findFirst()
                .map(address -> Matcher.quoteReplacement("(" + address.group(1) + ") ")).orElse(""));
        text = CELL_END.matcher(LINE.matcher(text).replaceAll("\n")).replaceAll(" ");
        text = CHARACTER.matcher(TAG.matcher(text).replaceAll("")).replaceAll(code -> Matcher.quoteReplacement(Character.toString(
                code.group(1) != null ? Integer.parseInt(code.group(1)) : Integer.parseInt(code.group(2), 16))));
        return unescape(text.replace("&nbsp;", " ")).replaceAll("[ \\u00a0]+", " ").replaceAll(" ?\n ?", "\n").replaceAll("\n{3,}", "\n\n").strip();
    }

    /**
     * Splits plain text where its quoted history starts: an "On … wrote:" or "Original Message" line, or else a trailing run of lines that
     * start with "&gt;". Quotes inside the newest text stay where they are.
     */
    static Split split(String text)
    {
        String normalized = text.replace("\r\n", "\n");
        Matcher header = QUOTE_HEADER.matcher(normalized);
        if (header.find()) {
            return new Split(normalized.substring(0, header.start()).stripTrailing(), normalized.substring(header.start()).strip());
        }
        String[] lines = normalized.split("\n", -1);
        int start = lines.length;
        boolean quoted = false;
        for (int index = lines.length - 1; index >= 0; index--) {
            String line = lines[index];
            if (line.startsWith(">")) {
                quoted = true;
                start = index;
            }
            else if (line.isBlank()) {
                start = quoted ? index : start;
            }
            else {
                break;
            }
        }
        if (!quoted || start == 0) {
            return new Split(normalized.strip(), "");
        }
        return new Split(String.join("\n", List.of(lines).subList(0, start)).stripTrailing(),
                String.join("\n", List.of(lines).subList(start, lines.length)).strip());
    }

    /** A file name that stays inside the folder it is written to. */
    static String safeName(String name)
    {
        String base = name.replaceAll("[\\p{Cntrl}/\\\\:]+", "_").replaceAll("^[.\\s]+", "").strip();
        if (base.isEmpty()) {
            return "attachment";
        }
        if (base.length() <= NAME_LIMIT) {
            return base;
        }
        int dot = base.lastIndexOf('.');
        String extension = dot > 0 && base.length() - dot <= 12 ? base.substring(dot) : "";
        return base.substring(0, NAME_LIMIT - extension.length()).strip() + extension;
    }
}
