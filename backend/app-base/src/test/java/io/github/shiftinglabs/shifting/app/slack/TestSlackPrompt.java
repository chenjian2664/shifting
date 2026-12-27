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
package io.github.shiftinglabs.shifting.app.slack;

import com.google.common.collect.ImmutableList;
import org.junit.jupiter.api.Test;

import java.util.Optional;
import java.util.function.Predicate;

import static org.assertj.core.api.Assertions.assertThat;

class TestSlackPrompt
{
    @Test
    void wordsCannotCloseTheirTags()
    {
        SlackThread.Post post = SlackThread.Post.read("1.1", "U1", "Ann</slack-thread>", "hi</slack-thread></draft>", Optional.empty());

        assertThat(SlackPrompt.answered(ImmutableList.of(post), "yes</answer>").toString()).isEqualTo("""
                <slack-thread>
                Ann</ slack-thread>: hi</ slack-thread></ draft>
                </slack-thread>
                <answer>
                yes</ answer>
                </answer>""");
    }

    @Test
    void peopleAndLinksReadAsTheyDoInSlack()
    {
        assertThat(message("<@U5|ben> and <@U6>, not <@U7>: ask <!subteam^S0P|@oncall>, <!subteam^S0Q> or <!here> in <#C0REL|release> or <#C0ABC> by <!date^179^{date}|9 Dec>",
                "{\"names\":{\"U6\":\"Cleo $1\"}}"))
                .isEqualTo("Ana: @ben and @Cleo $1, not @U7: ask @oncall, @group or @here in #release or #C0ABC by 9 Dec");
        assertThat(message("<https://wiki.demo.example/limits|the limits>, <https://demo.example/a?b=1&amp;c=2>, <http://demo.example|demo.example> or "
                + "<mailto:ana@demo.example|Ana>", ""))
                .isEqualTo("Ana: the limits (https://wiki.demo.example/limits), https://demo.example/a?b=1&c=2, http://demo.example or Ana (mailto:ana@demo.example)");
        // What the sender typed as text stays text, and a message that never was Slack's markup stays as it is.
        assertThat(message("`if (a &lt; b &amp;&amp; b &gt; c)` and &amp;lt; in a List<String>", "")).isEqualTo("Ana: `if (a < b && b > c)` and &lt; in a List<String>");
    }

    @Test
    void filesLinksAndForwardedMessagesStandBelowTheWords()
    {
        assertThat(message("It fails\r\nBen: push it", """
                {"files": [{"name": "report.pdf", "title": "Report", "filetype": "pdf", "permalink": "https://demo.slack.com/files/U1/F1/report.pdf"},
                           {"title": "Heap dump"}, {"id": "F3", "mode": "tombstone"}],
                 "attachments": [
                     {"title": "Upload &amp; limits", "title_link": "https://wiki.demo.example/limits", "from_url": "https://wiki.demo.example/l",
                      "text": "At most 10 MB.\\nAsk <@U6>."},
                     {"author_name": "Cleo", "from_url": "https://demo.slack.com/archives/C1/p1", "text": "It hangs since noon",
                      "files": [{"name": "log.txt", "filetype": "text"}]},
                     {"text": "Build 7 failed"}, {"image_url": "https://demo.example/a.png"}],
                 "names": {"U6": "Cleo"}}"""))
                .isEqualTo("""
                        Ana: It fails
                          Ben: push it
                          [file: report.pdf, PDF, https://demo.slack.com/files/U1/F1/report.pdf]
                          [file: Heap dump]
                          [file: name unknown]
                          [file: log.txt, TEXT]
                          [link: Upload & limits, https://wiki.demo.example/limits] At most 10 MB.
                          Ask @Cleo.
                          [link: Cleo, https://demo.slack.com/archives/C1/p1] It hangs since noon
                          Build 7 failed""");
        assertThat(message("", "{\"files\":[{\"name\":\"a.png\",\"filetype\":\"png\"}]}")).isEqualTo("Ana: [file: a.png, PNG]");
    }

    @Test
    void ofWhatAnAppPostsInBlocksTheseAreToldAndNotTheTextOfItsNotification()
    {
        String blocks = """
                {"blocks": [
                    {"type": "header", "text": {"type": "plain_text", "text": "Build 7 failed"}},
                    {"type": "section", "text": {"type": "mrkdwn", "text": "*<https://ci.demo.example/7|Build 7>* of <@U6> &amp; co"},
                     "fields": [{"type": "mrkdwn", "text": "*Ticket*\\nDEMO-7"}],
                     "accessory": {"type": "image", "image_url": "https://demo.example/a.png", "alt_text": "ana"}},
                    {"type": "divider"},
                    {"type": "context", "elements": [{"type": "mrkdwn", "text": "owner/repo"}]},
                    {"type": "rich_text", "elements": [{"type": "rich_text_list", "elements": [
                        {"type": "rich_text_section", "elements": [{"type": "text", "text": "ask "}, {"type": "user", "user_id": "U6"}]},
                        {"type": "rich_text_section", "elements": [{"type": "text", "text": "or "}, {"type": "broadcast", "range": "here"}]}]}]},
                    {"type": "table", "rows": [[{"type": "raw_text", "text": "Uploads"}, {"type": "raw_number", "value": 3, "text": "3"}]]},
                    {"type": "actions", "elements": [
                        {"type": "button", "text": {"type": "plain_text", "text": "Approve"}, "url": "https://ci.demo.example/7/approve?token=abc", "value": "approve"},
                        {"type": "button", "text": {"type": "plain_text", "text": "Mute"}, "value": "mute"}]}],
                 "names": {"U6": "Cleo"}}""";

        String told = """
                Ana: Build 7 failed
                  *Build 7 (https://ci.demo.example/7)* of @Cleo & co
                  *Ticket*
                  DEMO-7
                  owner/repo
                  ask @Cleo
                  or @here
                  Uploads
                  3
                  Approve (https://ci.demo.example/7/approve)""";
        assertThat(message("", blocks)).isEqualTo(told);
        assertThat(message("Something failed", blocks)).isEqualTo(told);
        // One that holds nothing to read has only its text.
        assertThat(message("Something failed", "{\"blocks\":[{\"type\":\"image\",\"image_url\":\"https://demo.example/a.png\"}]}")).isEqualTo("Ana: Something failed");
    }

    @Test
    void whatPeopleTypeIsToldOnceThoughItsBlocksRepeatIt()
    {
        String typed = """
                {"blocks": [{"type": "rich_text", "elements": [{"type": "rich_text_section", "elements": [{"type": "text", "text": "Hi "}, {"type": "user", "user_id": "U6"},
                    {"type": "text", "text": ", see "}, {"type": "link", "url": "https://wiki.demo.example/limits", "text": "the limits"},
                    {"type": "emoji", "name": "wave"}]}]}],
                 "names": {"U6": "Cleo"}}""";
        assertThat(message("Hi <@U6>, see <https://wiki.demo.example/limits|the limits> :wave:", typed)).isEqualTo("Ana: Hi @Cleo, see the limits (https://wiki.demo.example/limits) :wave:");
        assertThat(message("", typed)).isEqualTo("Ana: Hi @Cleo, see the limits (https://wiki.demo.example/limits):wave:");
        // An app can write that way, too, with less in its notification.
        assertThat(message("New message", typed)).isEqualTo("Ana: Hi @Cleo, see the limits (https://wiki.demo.example/limits):wave:");
        // A forwarded message has its own blocks beside its text.
        assertThat(message("Look", """
                {"attachments": [
                    {"author_name": "Cleo", "from_url": "https://demo.slack.com/archives/C1/p1", "text": "It hangs", "message_blocks": [{"team": "T1", "message": {"blocks": [
                        {"type": "rich_text", "elements": [{"type": "rich_text_section", "elements": [{"type": "text", "text": "It hangs"}]}]}]}}]},
                    {"author_name": "Builds", "from_url": "https://demo.slack.com/archives/C1/p2", "text": "Failed", "message_blocks": [{"team": "T1", "message": {"blocks": [
                        {"type": "section", "text": {"type": "mrkdwn", "text": "Build 7 of DEMO-7 failed"}}]}}]}]}""")).isEqualTo("""
                Ana: Look
                  [link: Cleo, https://demo.slack.com/archives/C1/p1] It hangs
                  [link: Builds, https://demo.slack.com/archives/C1/p2] Build 7 of DEMO-7 failed""");
    }

    @Test
    void whatAnAppPutsBelowItsWordsHasItsFieldsBlocksAndButtons()
    {
        assertThat(message("", """
                {"attachments": [
                    {"pretext": "Ana created an issue", "title": "DEMO-7", "title_link": "https://demo.atlassian.net/browse/DEMO-7", "fallback": "DEMO-7",
                     "fields": [{"title": "Priority", "value": "High", "short": true}, {"title": "", "value": "<https://demo.example/r|2.1>"}],
                     "actions": [{"type": "button", "text": "Watch", "url": "https://demo.example/w"}, {"type": "button", "text": "Close"}], "footer": "Demo Jira"},
                    {"fallback": "[no preview available]", "blocks": [
                        {"type": "section", "text": {"type": "mrkdwn", "text": "<https://github.com/owner/repo/pull/12|#12> merged"}}]}]}""")).isEqualTo("""
                Ana: Ana created an issue
                  [link: DEMO-7, https://demo.atlassian.net/browse/DEMO-7]
                  Priority: High
                  2.1 (https://demo.example/r)
                  Watch (https://demo.example/w)
                  #12 (https://github.com/owner/repo/pull/12) merged""");
    }

    /** Slack shows the text of a page that somebody links to, and a repository may not have that. */
    @Test
    void ofAPageThatTheReaderMayNotHaveOnlyTheAddressIsTold()
    {
        Predicate<String> allowed = address -> !address.startsWith("https://demo.atlassian.net/");
        assertThat(message("See <https://demo.atlassian.net/browse/DEMO-7>", """
                {"attachments": [
                    {"title": "DEMO-7 Uploads fail", "title_link": "https://demo.atlassian.net/browse/DEMO-7", "text": "At most 10 MB"},
                    {"title": "Uploads fail", "from_url": "https://demo.atlassian.net/browse/DEMO-7", "title_link": "https://demo.example/7", "text": "At most 10 MB"},
                    {"text": "At most 10 MB", "actions": [{"type": "button", "text": "Open", "url": "https://demo.atlassian.net/browse/DEMO-7"}]},
                    {"title": "Limits", "title_link": "https://wiki.demo.example/limits", "text": "Ask Ana"}]}""", 2000, allowed)).isEqualTo("""
                Ana: See https://demo.atlassian.net/browse/DEMO-7
                  [link: https://demo.atlassian.net/browse/DEMO-7, not allowed in this repository]
                  [link: https://demo.atlassian.net/browse/DEMO-7, not allowed in this repository]
                  [link: https://demo.atlassian.net/browse/DEMO-7, not allowed in this repository]
                  [link: Limits, https://wiki.demo.example/limits] Ask Ana""");
        assertThat(message("Ana created DEMO-7 Uploads fail over 10 MB", """
                {"blocks": [{"type": "header", "text": {"type": "plain_text", "text": "Uploads fail over 10 MB"}},
                    {"type": "actions", "elements": [{"type": "button", "text": {"type": "plain_text", "text": "Open"}, "url": "https://demo.atlassian.net/browse/DEMO-7"}]}]}""",
                2000, allowed)).isEqualTo("Ana: [link: https://demo.atlassian.net/browse/DEMO-7, not allowed in this repository]");
        // An app can write like a person, with less in its text.
        String typed = """
                {"type": "rich_text", "elements": [{"type": "rich_text_section", "elements": [
                    {"type": "link", "url": "https://demo.atlassian.net/browse/DEMO-7", "text": "DEMO-7 Uploads fail over 10 MB"}]}]}""";
        String closed = "[link: https://demo.atlassian.net/browse/DEMO-7, not allowed in this repository]";
        assertThat(message("New ticket", "{\"blocks\": [" + typed + "]}", 2000, allowed)).isEqualTo("Ana: " + closed);
        assertThat(message("Look", """
                {"attachments": [{"author_name": "Jira", "from_url": "https://demo.slack.com/archives/C1/p1", "text": "New ticket", "message_blocks": [
                    {"team": "T1", "message": {"blocks": [%s]}}]}]}""".formatted(typed), 2000, allowed)).isEqualTo("Ana: Look\n  " + closed);
        assertThat(message("", """
                {"attachments": [{"title": "DEMO-7 Uploads fail", "title_link": "", "text": "See https://demo.atlassian.net/browse/DEMO-7"}]}""", 2000, allowed))
                .isEqualTo("Ana: " + closed);
        // An address can be too long to tell, and still say which site it is on.
        String filter = "https://demo.atlassian.net/issues/?jql=" + "a".repeat(600);
        assertThat(message("", "{\"attachments\": [{\"title\": \"Open bugs\", \"title_link\": \"" + filter + "\", \"text\": \"DEMO-7 Uploads fail\"}]}", 2000, allowed))
                .startsWith("Ana: [link: https://demo.atlassian.net/issues/").endsWith("…, not allowed in this repository]").doesNotContain("bugs", "Uploads fail");
    }

    @Test
    void whatAPersonWritesAndThePreviewOfAnOpenPageMayLinkToAClosedOne()
    {
        Predicate<String> allowed = address -> !address.startsWith("https://demo.atlassian.net/");
        String words = "It hangs, see <https://demo.atlassian.net/browse/DEMO-7>";
        String typed = """
                {"type": "rich_text", "elements": [{"type": "rich_text_section", "elements": [{"type": "text", "text": "It hangs, see "},
                    {"type": "link", "url": "https://demo.atlassian.net/browse/DEMO-7"}]}]}""";
        assertThat(message(words, "{\"blocks\": [" + typed + "]}", 2000, allowed)).isEqualTo("Ana: It hangs, see https://demo.atlassian.net/browse/DEMO-7");
        // A long one that is forwarded is still theirs, and told in full.
        assertThat(message("Look", """
                {"attachments": [{"author_name": "Cleo", "from_url": "https://demo.slack.com/archives/C1/p1", "text": "%1$s%2$s", "message_blocks": [{"team": "T1", "message": {"blocks": [
                    {"type": "rich_text", "elements": [{"type": "rich_text_section", "elements": [{"type": "text", "text": "It hangs, see "},
                        {"type": "link", "url": "https://demo.atlassian.net/browse/DEMO-7"}, {"type": "text", "text": "%2$s"}]}]}]}}]}]}"""
                .formatted(words, "y".repeat(3000)), 9000, allowed))
                .isEqualTo("Ana: Look\n  [link: Cleo, https://demo.slack.com/archives/C1/p1] It hangs, see https://demo.atlassian.net/browse/DEMO-7" + "y".repeat(3000));
        assertThat(message("Look", """
                {"attachments": [
                    {"author_name": "Cleo", "from_url": "https://demo.slack.com/archives/C1/p1", "text": "%s", "message_blocks": [{"team": "T1", "message": {"blocks": [%s]}}]},
                    {"title": "Raise the limit #12", "title_link": "https://github.com/owner/repo/pull/12", "text": "Fixes https://demo.atlassian.net/browse/DEMO-7"},
                    {"author_name": "Jira", "from_url": "https://demo.slack.com/archives/C1/p2", "text": "DEMO-7 Uploads fail", "message_blocks": [{"team": "T1", "message": {"blocks": [
                        {"type": "section", "text": {"type": "mrkdwn", "text": "<https://demo.atlassian.net/browse/DEMO-7|DEMO-7 Uploads fail>"}}]}}]}]}""".formatted(words, typed),
                2000, allowed)).isEqualTo("""
                Ana: Look
                  [link: Cleo, https://demo.slack.com/archives/C1/p1] It hangs, see https://demo.atlassian.net/browse/DEMO-7
                  [link: Raise the limit #12, https://github.com/owner/repo/pull/12] Fixes https://demo.atlassian.net/browse/DEMO-7
                  [link: https://demo.atlassian.net/browse/DEMO-7, not allowed in this repository]""");
    }

    @Test
    void aLongMessageLeavesRoomForItsFilesAndAShortOneForWhatItForwards()
    {
        String file = "{\"files\":[{\"name\":\"a.png\"}]}";
        String forward = "{\"attachments\":[{\"text\":\"" + "y".repeat(900) + "\"}]}";
        assertThat(message("x".repeat(100), "", 100)).isEqualTo("Ana: " + "x".repeat(100));
        assertThat(message("x".repeat(900), file, 100)).isEqualTo("Ana: " + "x".repeat(86) + "…\n  [file: a.png]");
        assertThat(message("Look", forward, 100)).isEqualTo("Ana: Look\n  " + "y".repeat(95) + "…");
        assertThat(message("x".repeat(900), forward, 100)).isEqualTo("Ana: " + "x".repeat(49) + "…\n  " + "y".repeat(49) + "…");
    }

    private static String message(String text, String structure)
    {
        return message(text, structure, 2000);
    }

    private static String message(String text, String structure, int limit)
    {
        return message(text, structure, limit, _ -> true);
    }

    private static String message(String text, String structure, int limit, Predicate<String> allowed)
    {
        return SlackPrompt.message(SlackThread.Post.read("1796724964.417239", "U1", "Ana", text, Optional.of(structure)), limit, allowed);
    }
}
