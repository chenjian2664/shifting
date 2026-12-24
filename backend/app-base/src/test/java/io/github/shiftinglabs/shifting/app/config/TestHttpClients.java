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
package io.github.shiftinglabs.shifting.app.config;

import com.sun.net.httpserver.HttpServer;
import org.junit.jupiter.api.Test;
import org.springframework.context.annotation.AnnotationConfigApplicationContext;

import java.net.InetSocketAddress;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.TimeUnit;

import static com.google.common.util.concurrent.Uninterruptibles.awaitUninterruptibly;
import static io.github.shiftinglabs.shifting.app.config.HttpClients.FOLLOWS_REDIRECTS;
import static io.github.shiftinglabs.shifting.app.config.HttpClients.STAYS_ON_SERVER;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class TestHttpClients
{
    @Test
    void oneFollowsRedirectsAndClosingEndsAnOpenRequest()
            throws Exception
    {
        CountDownLatch asked = new CountDownLatch(1);
        CountDownLatch release = new CountDownLatch(1);
        CountDownLatch answered = new CountDownLatch(1);
        HttpServer server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/moved", exchange -> {
            exchange.getResponseHeaders().add("Location", "/here");
            exchange.sendResponseHeaders(302, -1);
            exchange.close();
        });
        server.createContext("/here", exchange -> {
            exchange.sendResponseHeaders(204, -1);
            exchange.close();
        });
        server.createContext("/slow", exchange -> {
            asked.countDown();
            awaitUninterruptibly(release, 10, TimeUnit.SECONDS);
            answered.countDown();
            exchange.close();
        });
        server.start();
        try {
            CompletableFuture<HttpResponse<Void>> open;
            try (AnnotationConfigApplicationContext context = new AnnotationConfigApplicationContext(AsyncConfig.class, HttpClients.class)) {
                HttpClient direct = context.getBean(STAYS_ON_SERVER, HttpClient.class);
                assertThat(send(context.getBean(FOLLOWS_REDIRECTS, HttpClient.class), server, "/moved").get(5, TimeUnit.SECONDS).statusCode()).isEqualTo(204);
                assertThat(send(direct, server, "/moved").get(5, TimeUnit.SECONDS).statusCode()).isEqualTo(302);
                open = send(direct, server, "/slow");
                assertThat(asked.await(5, TimeUnit.SECONDS)).isTrue();
            }
            assertThat(answered.getCount()).isOne();
            assertThatThrownBy(() -> open.get(5, TimeUnit.SECONDS)).isInstanceOf(ExecutionException.class);
        }
        finally {
            release.countDown();
            server.stop(0);
        }
    }

    private static CompletableFuture<HttpResponse<Void>> send(HttpClient client, HttpServer server, String path)
    {
        URI uri = URI.create("http://127.0.0.1:" + server.getAddress().getPort() + path);
        return client.sendAsync(HttpRequest.newBuilder(uri).build(), HttpResponse.BodyHandlers.discarding());
    }
}
