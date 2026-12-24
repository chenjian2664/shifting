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
package io.github.shiftinglabs.shifting.app.web;

import com.fasterxml.jackson.databind.ObjectMapper;
import io.github.shiftinglabs.shifting.app.slack.SlackCards;
import io.github.shiftinglabs.shifting.app.slack.SlackGroup;
import io.github.shiftinglabs.shifting.app.slack.SlackThread;
import io.github.shiftinglabs.shifting.app.slack.SlackThreads;
import io.github.shiftinglabs.shifting.core.store.SlackMessageStore;
import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.http.converter.json.MappingJackson2HttpMessageConverter;
import org.springframework.test.web.servlet.MockMvc;

import java.time.Clock;
import java.util.List;
import java.util.Optional;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;
import static org.springframework.test.web.servlet.setup.MockMvcBuilders.standaloneSetup;

class TestSlackGroupController
{
    private final SlackThreads threads = new SlackThreads(mock(SlackMessageStore.class), mock(SlackCards.class), Clock.systemUTC());
    private final MockMvc mvc = standaloneSetup(new SlackGroupController(mock(SlackGroup.class), threads))
            .setMessageConverters(new MappingJackson2HttpMessageConverter(new ObjectMapper().findAndRegisterModules()))
            .build();

    @Test
    void keepsWhatTheDesktopReadOfAThreadAndTakesOneThatSendsOnlyTheWords()
            throws Exception
    {
        mvc.perform(post("/api/slack/group/thread").contentType(MediaType.APPLICATION_JSON).content("""
                        {"team": "T0ACME", "threadTs": "1797079000.000001", "channelId": "C1", "posts": [
                            {"ts": "1797079000.000001", "authorId": "U3", "authorName": "Ana", "text": "See the log", "blocks": "{\\"files\\":[{\\"name\\":\\"build.log\\"}]}"},
                            {"ts": "1797079002.000001", "authorId": "B1", "authorName": "CI", "text": "Build passed", "blocks": null},
                            {"ts": "1797079003.000001", "authorId": "U3", "authorName": "Ana", "text": "Thanks"}]}"""))
                .andExpect(status().isOk());

        List<SlackThread.Post> posts = threads.read("T0ACME", "C1", "1797079000.000001").posts();
        assertThat(posts).extracting(SlackThread.Post::text).containsExactly("See the log", "Build passed", "Thanks");
        assertThat(posts.getFirst().structure().files()).singleElement().satisfies(file -> assertThat(file.name()).contains("build.log"));
        assertThat(posts.subList(1, 3)).containsExactly(SlackThread.Post.read("1797079002.000001", "B1", "CI", "Build passed", Optional.empty()),
                SlackThread.Post.read("1797079003.000001", "U3", "Ana", "Thanks", Optional.empty()));
    }
}
