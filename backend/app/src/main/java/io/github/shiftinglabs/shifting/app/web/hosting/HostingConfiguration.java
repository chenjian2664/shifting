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
package io.github.shiftinglabs.shifting.app.web.hosting;

import com.fasterxml.jackson.databind.ObjectMapper;
import io.github.shiftinglabs.shifting.app.repository.github.GitHubActionsClient;
import io.github.shiftinglabs.shifting.app.repository.github.GitHubHostingTransport;
import io.github.shiftinglabs.shifting.app.repository.github.GitHubPullRequestWriter;
import io.github.shiftinglabs.shifting.app.repository.github.GitHubTeamActivityClient;
import io.github.shiftinglabs.shifting.app.service.hosting.GitHubIssueClient;
import io.github.shiftinglabs.shifting.app.service.hosting.GitHubPullRequestContentReader;
import io.github.shiftinglabs.shifting.app.service.hosting.GitHubPullRequestDiscovery;
import io.github.shiftinglabs.shifting.app.service.hosting.HostingPublication;
import io.github.shiftinglabs.shifting.core.hosting.HostingIntegration;
import io.github.shiftinglabs.shifting.integration.github.GitHubIntegration;
import io.github.shiftinglabs.shifting.integration.gitlab.GitLabIntegration;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

import java.net.http.HttpClient;

import static io.github.shiftinglabs.shifting.app.config.HttpClients.STAYS_ON_SERVER;
import static java.util.Objects.requireNonNull;

@Configuration
public class HostingConfiguration
{
    private final HostingPublication publication;

    public HostingConfiguration(HostingPublication publication)
    {
        this.publication = requireNonNull(publication, "publication is null");
    }

    @Bean
    HostingIntegration gitHubHostingIntegration(GitHubHostingTransport transport, ObjectMapper mapper, GitHubPullRequestContentReader contents,
            GitHubPullRequestWriter writer, GitHubIssueClient issues, GitHubPullRequestDiscovery discovery, GitHubActionsClient actions, GitHubTeamActivityClient team)
    {
        return publication.guard(GitHubIntegration.create(transport, mapper, contents, writer, issues, issues, discovery, actions, team));
    }

    @Bean
    HostingIntegration gitLabHostingIntegration(@Qualifier(STAYS_ON_SERVER) HttpClient http, ObjectMapper mapper)
    {
        return publication.guard(GitLabIntegration.create(http, mapper));
    }

    /** Servers before GitLab 16.11; the registry picks it from the release read when an account is verified. */
    @Bean
    HostingIntegration gitLabLegacyHostingIntegration(@Qualifier(STAYS_ON_SERVER) HttpClient http, ObjectMapper mapper)
    {
        return publication.guard(GitLabIntegration.createLegacy(http, mapper));
    }
}
