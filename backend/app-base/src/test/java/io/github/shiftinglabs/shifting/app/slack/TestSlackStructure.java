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
import com.google.common.collect.ImmutableMap;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

import java.util.Optional;

import static java.util.Collections.nCopies;
import static org.assertj.core.api.Assertions.assertThat;

class TestSlackStructure
{
    @Test
    void readsFilesLinksAndNamesAndLeavesTheRestOut()
    {
        SlackStructure structure = read("""
                {"blocks": [{"type": "rich_text", "elements": [{"type": "user", "user_id": "U5"}]}],
                 "files": [{"id": "F1", "name": null, "title": "Report", "filetype": "pdf", "permalink": "https://demo.slack.com/files/U1/F1/report.pdf", "size": 12}],
                 "attachments": [{"id": 1, "title": "Limits", "title_link": "https://wiki.demo.example/limits", "text": "At most 10 MB.", "service_name": "Wiki"},
                                 {"author_name": "Ben", "from_url": "https://demo.slack.com/archives/C1/p1", "is_share": true, "files": [{"name": "log.txt"}]}],
                 "names": {"U5": "Ben"}}""");

        assertThat(structure.files()).containsExactly(new SlackStructure.File(Optional.empty(), Optional.of("Report"), Optional.of("pdf"),
                Optional.of("https://demo.slack.com/files/U1/F1/report.pdf")));
        assertThat(structure.attachments()).containsExactly(
                new SlackStructure.Attachment(Optional.of("Limits"), Optional.empty(), Optional.of("https://wiki.demo.example/limits"), Optional.empty(),
                        Optional.of("At most 10 MB."), ImmutableList.of()),
                new SlackStructure.Attachment(Optional.empty(), Optional.of("Ben"), Optional.empty(), Optional.of("https://demo.slack.com/archives/C1/p1"), Optional.empty(),
                        ImmutableList.of(new SlackStructure.File(Optional.of("log.txt"), Optional.empty(), Optional.empty(), Optional.empty()))));
        assertThat(structure.names()).isEqualTo(ImmutableMap.of("U5", "Ben"));
    }

    @Test
    void keepsTheFirstFewOfWhateverIsListedAndCutsWhatIsLong()
    {
        String file = "{\"name\":\"" + "n".repeat(900) + "\",\"permalink\":\"https://demo.slack.com/" + "p".repeat(900) + "\"}";
        String attachment = "{\"title\":\"One\\nline\",\"text\":\"" + "t".repeat(9000) + "\",\"files\":[" + String.join(",", nCopies(50, file)) + "]}";

        SlackStructure structure = read("{\"files\":[" + String.join(",", nCopies(50, file)) + "],\"attachments\":[" + String.join(",", nCopies(50, attachment)) + "]}");

        assertThat(structure.files()).hasSize(10);
        assertThat(structure.files().getFirst().name().orElseThrow()).hasSize(200).endsWith("…");
        // Half an address opens nothing.
        assertThat(structure.files().getFirst().permalink()).isEmpty();
        assertThat(structure.attachments()).hasSize(10);
        assertThat(structure.attachments().getFirst().title()).contains("One line");
        assertThat(structure.attachments().getFirst().text().orElseThrow()).hasSize(2000);
        assertThat(structure.attachments().getFirst().files()).hasSize(10);
    }

    @ParameterizedTest
    @ValueSource(strings = {"", "not json", "null", "7", "[1]", "{\"files\":3}", "{\"files\":[null]}", "{\"files\":[\"report.pdf\"]}", "{\"files\":[{\"name\":{\"en\":\"a\"}}]}",
            "{\"attachments\":{\"title\":\"a\"}}", "{\"names\":[\"U1\"]}", "{\"names\":{\"U1\":null}}", "{\"files\":[]}{\"files\":[]}"})
    void whatHasAnotherShapeThanSlacksIsLeftOut(String json)
    {
        assertThat(read(json)).isEqualTo(SlackStructure.read(Optional.empty()));
    }

    private static SlackStructure read(String json)
    {
        return SlackStructure.read(Optional.of(json));
    }
}
