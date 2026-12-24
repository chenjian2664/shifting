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
package io.github.shiftinglabs.shifting.app.repository.github;

import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.client.ClientHttpRequestFactory;
import org.springframework.http.client.JdkClientHttpRequestFactory;
import org.springframework.web.client.RestClient;

import java.net.http.HttpClient;
import java.time.Duration;

import static io.github.shiftinglabs.shifting.app.config.HttpClients.FOLLOWS_REDIRECTS;
import static io.github.shiftinglabs.shifting.app.config.HttpClients.STAYS_ON_SERVER;

@Configuration
public class GitHubRestClients
{
    private static final String GITHUB_API_BASE_URL = "https://api.github.com";
    private static final String GITHUB_ACCEPT = "application/vnd.github+json";
    private static final String GITHUB_API_VERSION = "2022-11-28";
    private static final String USER_AGENT = "shifting-app";

    private static final String GITHUB_GRAPHQL_API_URL = "https://api.github.com/graphql";

    // Bound stuck GitHub calls caused by rate limits, dead connections, or
    // network blips. This stays below the frontend's one-minute request timeout.
    private static final Duration READ_TIMEOUT = Duration.ofSeconds(45);
    // GitHub ends a GraphQL query after ten seconds itself, and its answers are small, so a longer wait only holds a dead connection.
    private static final Duration GRAPHQL_READ_TIMEOUT = Duration.ofSeconds(20);

    @Bean
    public RestClient gitHubRestClient(GitHubRateLimitInterceptor rateLimit, @Qualifier(FOLLOWS_REDIRECTS) HttpClient http)
    {
        return RestClient.builder()
                .baseUrl(GITHUB_API_BASE_URL)
                .defaultHeader("Accept", GITHUB_ACCEPT)
                .defaultHeader("X-GitHub-Api-Version", GITHUB_API_VERSION)
                .defaultHeader("User-Agent", USER_AGENT)
                .requestInterceptor(rateLimit)
                // A renamed repository (old-owner/old-name -> owner/repository)
                // answers with 301; not following it parsed GitHub's
                // redirect envelope as an empty issue or pull request.
                // The redirect stays on api.github.com, so the PAT
                // survives - the JDK drops credentials only across
                // origins. Writes redirect with 307, which preserves the
                // method; a 301 would silently downgrade them to GET.
                .requestFactory(requestFactory(http, READ_TIMEOUT))
                .build();
    }

    @Bean
    public RestClient gitHubLogRestClient(@Qualifier(FOLLOWS_REDIRECTS) HttpClient http)
    {
        // The authenticated Actions endpoint returns a short-lived HTTPS URL.
        // This client follows storage redirects but has no GitHub defaults or
        // credentials, so the bearer token cannot cross the host boundary.
        return RestClient.builder()
                .requestFactory(requestFactory(http, READ_TIMEOUT))
                .build();
    }

    @Bean
    public RestClient gitHubGraphQLRestClient(GitHubRateLimitInterceptor rateLimit, @Qualifier(STAYS_ON_SERVER) HttpClient http)
    {
        // GraphQL takes one POST of { query, variables }; authorization is per request because the token differs by call site.
        return RestClient.builder()
                .baseUrl(GITHUB_GRAPHQL_API_URL)
                .defaultHeader("Accept", "application/json")
                .defaultHeader("Content-Type", "application/json")
                .defaultHeader("User-Agent", USER_AGENT)
                .requestInterceptor(rateLimit)
                .requestFactory(requestFactory(http, GRAPHQL_READ_TIMEOUT))
                .build();
    }

    static ClientHttpRequestFactory requestFactory(HttpClient http, Duration readTimeout)
    {
        // JdkClientHttpRequestFactory wraps the JDK 11+ HttpClient. We use it
        // instead of SimpleClientHttpRequestFactory because the latter is
        // backed by HttpURLConnection, whose setRequestMethod rejects PATCH —
        // breaking GitHub PR edits (PATCH /repos/{o}/{r}/pulls/{n}).
        JdkClientHttpRequestFactory factory = new JdkClientHttpRequestFactory(http);
        factory.setReadTimeout(readTimeout);
        return factory;
    }
}
