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

import com.fasterxml.jackson.annotation.JsonProperty;
import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.DeserializationFeature;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.google.common.collect.ImmutableList;
import com.google.common.collect.ImmutableMap;
import io.github.shiftinglabs.shifting.support.JsonContracts;

import java.util.List;
import java.util.Map;
import java.util.Optional;

import static com.google.common.collect.ImmutableList.toImmutableList;
import static io.github.shiftinglabs.shifting.app.utils.ContextText.clip;
import static io.github.shiftinglabs.shifting.app.utils.ContextText.ellipsize;

/**
 * What Slack keeps of a message beside its words, under Slack's own names: its files, the previews of its links and the messages it
 * forwards, and the names of the people it mentions. Of all that Slack sends it keeps the few fields a prompt tells, each cut to size.
 */
public record SlackStructure(List<File> files, List<Attachment> attachments, Map<String, String> names)
{
    private static final SlackStructure NONE = new SlackStructure(ImmutableList.of(), ImmutableList.of(), ImmutableMap.of());
    private static final ObjectMapper JSON = JsonContracts.mapper().disable(DeserializationFeature.FAIL_ON_UNKNOWN_PROPERTIES);
    private static final int MOST = 10;
    private static final int LINE = 200;
    private static final int ADDRESS = 500;
    private static final int TEXT = 2_000;

    public SlackStructure
    {
        files = first(files);
        attachments = first(attachments);
        names = names == null ? ImmutableMap.of() : ImmutableMap.copyOf(names);
    }

    /** A file, without its contents: those open only in a page that is signed in to Slack. */
    public record File(Optional<String> name, Optional<String> title, Optional<String> filetype, Optional<String> permalink)
    {
        public File
        {
            name = line(name);
            title = line(title);
            filetype = line(filetype);
            permalink = address(permalink);
        }
    }

    /** The preview of a link, or a forwarded message, which has an author and no title. */
    public record Attachment(Optional<String> title, @JsonProperty("author_name") Optional<String> authorName, @JsonProperty("title_link") Optional<String> titleLink,
            @JsonProperty("from_url") Optional<String> fromUrl, Optional<String> text, List<File> files)
    {
        public Attachment
        {
            title = line(title);
            authorName = line(authorName);
            titleLink = address(titleLink);
            fromUrl = address(fromUrl);
            text = text.map(words -> ellipsize(words, TEXT));
            files = first(files);
        }
    }

    /** Reads what the desktop kept of a message as JSON. A message with none, or with another shape than Slack's, has only its words. */
    static SlackStructure read(Optional<String> json)
    {
        try {
            return json.isEmpty() ? NONE : Optional.ofNullable(JSON.readValue(json.orElseThrow(), SlackStructure.class)).orElse(NONE);
        }
        catch (JsonProcessingException _) {
            return NONE;
        }
    }

    /** The first of what Slack lists; it leaves out a list that would be empty. */
    private static <T> List<T> first(List<T> listed)
    {
        return listed == null ? ImmutableList.of() : listed.stream().limit(MOST).collect(toImmutableList());
    }

    private static Optional<String> line(Optional<String> text)
    {
        return text.map(value -> clip(value, LINE)).filter(value -> !value.isEmpty());
    }

    /** One that is too long is left out, since half an address opens nothing. */
    private static Optional<String> address(Optional<String> url)
    {
        return url.filter(value -> !value.isBlank() && value.length() <= ADDRESS);
    }
}
