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

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.google.common.collect.ImmutableList;
import io.github.shiftinglabs.shifting.app.slack.SlackCards;
import io.github.shiftinglabs.shifting.app.slack.SlackFailure;
import io.github.shiftinglabs.shifting.app.slack.SlackGroup;
import io.github.shiftinglabs.shifting.app.slack.SlackThread;
import io.github.shiftinglabs.shifting.app.slack.SlackThreads;
import io.github.shiftinglabs.shifting.app.slack.SlackWindow;
import io.github.shiftinglabs.shifting.core.store.SlackMessageStore;
import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.http.converter.json.MappingJackson2HttpMessageConverter;
import org.springframework.test.web.servlet.MockMvc;

import java.time.Clock;
import java.util.List;
import java.util.Optional;
import java.util.concurrent.Callable;
import java.util.concurrent.FutureTask;
import java.util.concurrent.TimeUnit;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;
import static org.springframework.test.web.servlet.setup.MockMvcBuilders.standaloneSetup;

class TestSlackGroupController
{
    private final ObjectMapper json = new ObjectMapper().findAndRegisterModules();
    private final SlackGroup group = mock(SlackGroup.class);
    private final SlackThreads threads = new SlackThreads(mock(SlackMessageStore.class), mock(SlackCards.class), Clock.systemUTC());
    private final SlackWindow window = new SlackWindow(group, threads, Clock.systemUTC());
    private final MockMvc mvc = standaloneSetup(new SlackGroupController(group, threads, window)).setMessageConverters(new MappingJackson2HttpMessageConverter(json)).build();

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

    @Test
    void theDesktopHearsWhatTheBackendAsksOfSlackAndAnswersIt()
            throws Exception
    {
        assertThat(asked(-1)).isEqualTo(json.readTree("{\"version\": 0, \"requests\": []}"));

        FutureTask<SlackWindow.Posted> posted = ask(() -> window.post("T1", "C1", Optional.of("1797079000.000001"), "It is merged"));
        JsonNode request = asked(0).path("requests").path(0);
        assertThat(request.path("expiresAt").isIntegralNumber()).isTrue();
        assertThat(request).isEqualTo(json.readTree("""
                {"id": %s, "action": "POST", "team": "T1", "channel": "C1", "ts": "1797079000.000001", "text": "It is merged", "expiresAt": %s}"""
                .formatted(request.path("id"), request.path("expiresAt"))));
        answer(request, "{\"posted\": {\"permalink\": \"https://demo.slack.com/archives/C1/p1797080001000100\", \"ts\": \"1797080001.000100\"}}");
        assertThat(posted.get(5, TimeUnit.SECONDS)).isEqualTo(new SlackWindow.Posted("https://demo.slack.com/archives/C1/p1797080001000100", "1797080001.000100"));

        FutureTask<List<SlackWindow.Channel>> channels = ask(() -> window.channels("T1"));
        request = asked(1).path("requests").path(0);
        assertThat(request.path("channel").isNull()).isTrue();
        answer(request, "{\"channels\": [{\"id\": \"C2\", \"name\": \"release\", \"private\": true}]}");
        assertThat(channels.get(5, TimeUnit.SECONDS)).containsExactly(new SlackWindow.Channel("C2", "release", true));

        FutureTask<SlackThread> thread = ask(() -> window.thread("T1", "C1", "1797079000.000001"));
        answer(asked(2).path("requests").path(0), """
                {"thread": {"channelId": "C1", "channelName": "#platform", "posts": [
                    {"ts": "1797079000.000001", "authorId": "U3", "authorName": "ben", "text": "Uploads fail", "blocks": null}]}}""");
        assertThat(thread.get(5, TimeUnit.SECONDS)).isEqualTo(new SlackThread("C1", Optional.of("#platform"),
                ImmutableList.of(SlackThread.Post.read("1797079000.000001", "U3", "ben", "Uploads fail", Optional.empty()))));

        FutureTask<SlackThread> gone = ask(() -> window.thread("T1", "C1", "1797079000.000001"));
        answer(asked(3).path("requests").path(0), "{\"failure\": \"REFUSED\", \"reason\": \"thread_not_found\"}");
        assertThatThrownBy(() -> gone.get(5, TimeUnit.SECONDS)).hasCauseInstanceOf(SlackFailure.class).hasRootCauseMessage("Slack says the message is gone");
    }

    private JsonNode asked(long after)
            throws Exception
    {
        return json.readTree(mvc.perform(get("/api/slack/group/requests").param("after", Long.toString(after))).andExpect(status().isOk()).andReturn().getResponse()
                .getContentAsString());
    }

    private void answer(JsonNode request, String body)
            throws Exception
    {
        mvc.perform(post("/api/slack/group/requests/" + request.path("id").asText()).contentType(MediaType.APPLICATION_JSON).content(body)).andExpect(status().isOk());
    }

    private static <T> FutureTask<T> ask(Callable<T> call)
    {
        FutureTask<T> asked = new FutureTask<>(call);
        Thread.ofVirtual().start(asked);
        return asked;
    }
}
