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

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.context.LifecycleAutoConfiguration;
import org.springframework.boot.autoconfigure.web.servlet.DispatcherServletAutoConfiguration;
import org.springframework.boot.autoconfigure.web.servlet.ServletWebServerFactoryAutoConfiguration;
import org.springframework.boot.autoconfigure.web.servlet.WebMvcAutoConfiguration;
import org.springframework.boot.web.servlet.context.ServletWebServerApplicationContext;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RestController;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.file.Path;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;

import static org.assertj.core.api.Assertions.assertThat;

class TestRefreshRequests
{
    @TempDir
    private Path temporaryDirectory;

    @Test
    void closingEndsAnOpenRefreshAndLetsAChangeFinish()
            throws Exception
    {
        SpringApplication application = new SpringApplication(ServletWebServerFactoryAutoConfiguration.class, DispatcherServletAutoConfiguration.class,
                WebMvcAutoConfiguration.class, LifecycleAutoConfiguration.class, RefreshRequests.class, Requests.class);
        application.setRegisterShutdownHook(false);
        try (HttpClient client = HttpClient.newHttpClient()) {
            ServletWebServerApplicationContext context = (ServletWebServerApplicationContext) application.run(
                    "--spring.config.location=optional:file:" + temporaryDirectory.resolve("unused.properties"),
                    "--spring.main.banner-mode=off",
                    "--spring.lifecycle.timeout-per-shutdown-phase=20s",
                    "--server.shutdown=graceful",
                    "--server.address=127.0.0.1",
                    "--server.port=0");
            Requests requests = context.getBean(Requests.class);
            CompletableFuture<HttpResponse<String>> change;
            try {
                String address = "http://127.0.0.1:" + context.getWebServer().getPort();
                client.sendAsync(post(address + "/api/workspaces/workspace/issues/refresh"), HttpResponse.BodyHandlers.ofString());
                change = client.sendAsync(post(address + "/prs/merge"), HttpResponse.BodyHandlers.ofString());
                assertThat(requests.open.await(20, TimeUnit.SECONDS)).isTrue();
            }
            finally {
                context.close();
            }
            // The change waits for the refresh to be cut off, so it shows both: the refresh ended early, and the change still got its answer out.
            assertThat(change.get(20, TimeUnit.SECONDS).body()).isEqualTo("merged after the refresh ended");
        }
    }

    private static HttpRequest post(String address)
    {
        return HttpRequest.newBuilder(URI.create(address)).POST(HttpRequest.BodyPublishers.noBody()).build();
    }

    @RestController
    static class Requests
    {
        private final CountDownLatch open = new CountDownLatch(2);
        private final CountDownLatch refreshEnded = new CountDownLatch(1);

        @PostMapping("/api/workspaces/{workspaceId}/issues/refresh")
        String refresh()
                throws InterruptedException
        {
            open.countDown();
            try {
                Thread.sleep(60_000);
                return "refreshed";
            }
            finally {
                refreshEnded.countDown();
            }
        }

        @PostMapping("/prs/merge")
        String merge()
                throws InterruptedException
        {
            open.countDown();
            return refreshEnded.await(10, TimeUnit.SECONDS) ? "merged after the refresh ended" : "the refresh was still open";
        }
    }
}
