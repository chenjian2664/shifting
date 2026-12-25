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
import org.springframework.web.util.HtmlUtils;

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
import java.util.Locale;
import java.util.Optional;
import java.util.Properties;
import java.util.regex.MatchResult;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import static java.nio.charset.StandardCharsets.UTF_8;

/** Reads a raw Gmail message: its addresses, its HTML and plain-text parts, and where its newest text ends and its quoted history starts. */
final class GoogleMime
{
    private static final Session SESSION = Session.getInstance(new Properties());
    private static final Pattern QUOTE_HEADER = Pattern.compile("(?m)^(?:On [^\\n]{3,300}?(?:\\n[^\\n]{0,160}?)?wrote:[ \\t]*$|-{2,}[ \\t]*Original Message[ \\t]*-{2,}[ \\t]*$)");
    // What stands between the words of an HTML mail: a part that nobody sees, which takes all up to its end, or a tag, which ends before the next one. So no
    // mail takes long, whoever wrote it. The JDK's own parser takes minutes for one with many end tags that nothing opened.
    private static final Pattern MARKUP = Pattern.compile("(?is)<!--.*?(?:-->|\\z)|<(title|style|script)\\b.*?(?:</\\1\\s*+>|\\z)"
            + "|</?([a-z!?][a-z0-9]*+)((?:[^<>\"']++|\"[^\"<]*+\"|'[^'<]*+')*+|[^<>]*+)>");
    private static final Pattern ADDRESS = Pattern.compile("(?i)\\bhref\\s*=\\s*[\"']?(https?://[^\"'\\s]++)");
    private static final Pattern HTML = Pattern.compile("(?i)\\s*+<(?:!|[a-z][a-z0-9]*+[\\s/>])");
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

    /** Whether a text of unknown kind is an HTML mail. A plain one may begin with an address between "&lt;" and "&gt;". */
    static boolean isHtml(String text)
    {
        return HTML.matcher(text).lookingAt();
    }

    /** The words of an HTML mail, its paragraphs and rows on lines of their own, and the address of a link before what the link is called. */
    static String words(String html)
    {
        String text = MARKUP.matcher(html.replaceAll("\\s+", " ")).replaceAll(markup -> Matcher.quoteReplacement(between(markup)));
        // A number may stand for half a character, such as "&#55357;", which no message could carry on, or for one that nobody sees.
        return HtmlUtils.htmlUnescape(text.replace("&apos;", "'")).replaceAll("[\\p{Cs}\\p{Cc}&&[^\\n\\t]]", "")
                .replaceAll("[ \\t\\u00a0]+", " ").replaceAll(" ?\n ?", "\n").replaceAll("\n{3,}", "\n\n").strip();
    }

    private static String between(MatchResult markup)
    {
        return switch (markup.group(2) == null ? "" : markup.group(2).toLowerCase(Locale.ROOT)) {
            case "br", "hr", "p", "div", "tr", "li", "h1", "h2", "h3", "h4", "h5", "h6", "blockquote", "pre", "table", "ul", "ol" -> "\n";
            case "", "td", "th" -> " ";
            case "a" -> ADDRESS.matcher(markup.group(3)).results().findFirst().map(address -> "(" + address.group(1) + ") ").orElse("");
            default -> "";
        };
    }

    /**
     * Splits plain text where its quoted history starts: an "On … wrote:" or "Original Message" line, or else a trailing run of lines that
     * start with "&gt;". Quotes inside the newest text stay where they are.
     */
    static Split split(String text)
    {
        String normalized = text.replace("\r\n", "\n");
        Matcher header = QUOTE_HEADER.matcher(normalized);
        // With nothing before the quote, what somebody wrote stands below it.
        if (header.find() && !normalized.substring(0, header.start()).isBlank()) {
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
