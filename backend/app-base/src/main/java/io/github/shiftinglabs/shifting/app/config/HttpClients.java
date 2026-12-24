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

import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

import java.net.http.HttpClient;
import java.time.Duration;
import java.util.concurrent.Executor;

import static io.github.shiftinglabs.shifting.app.config.AsyncConfig.IO_EXECUTOR;

/** The two clients every remote service is asked through. A client keeps a thread and its own open connections, so a service gets no other. */
@Configuration
public class HttpClients
{
    /** Follows a redirect, such as a renamed repository's or a download's into storage. */
    public static final String FOLLOWS_REDIRECTS = "redirectingHttpClient";
    /** Never follows a redirect, so a request's token stays with the server it was sent to. */
    public static final String STAYS_ON_SERVER = "directHttpClient";

    private static final Duration CONNECT_TIMEOUT = Duration.ofSeconds(15);

    @Bean(name = FOLLOWS_REDIRECTS, destroyMethod = "shutdownNow")
    HttpClient redirectingHttpClient(@Qualifier(IO_EXECUTOR) Executor executor)
    {
        return client(HttpClient.Redirect.NORMAL, executor);
    }

    @Bean(name = STAYS_ON_SERVER, destroyMethod = "shutdownNow")
    HttpClient directHttpClient(@Qualifier(IO_EXECUTOR) Executor executor)
    {
        return client(HttpClient.Redirect.NEVER, executor);
    }

    private static HttpClient client(HttpClient.Redirect redirects, Executor executor)
    {
        return HttpClient.newBuilder()
                // HTTP/2 puts every request on one connection and keeps it after a timeout, so a connection
                // the network silently dropped stalled all GitHub calls for minutes. HTTP/1.1 closes it on timeout.
                .version(HttpClient.Version.HTTP_1_1)
                .connectTimeout(CONNECT_TIMEOUT)
                .followRedirects(redirects)
                .executor(executor)
                .build();
    }
}
