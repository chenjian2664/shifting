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

import com.google.common.collect.ImmutableSet;
import io.github.shiftinglabs.shifting.core.domain.CommitDay;
import io.github.shiftinglabs.shifting.core.domain.DoneActivity;
import io.github.shiftinglabs.shifting.core.domain.DoneItem;
import io.github.shiftinglabs.shifting.core.domain.UserCommitSummary;
import org.hamcrest.Matchers;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpMethod;
import org.springframework.http.MediaType;

import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.time.ZonedDateTime;
import java.util.Optional;

import static io.github.shiftinglabs.shifting.app.repository.github.GitHubReadScope.PUBLIC_ONLY;
import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.jsonPath;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.method;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.requestTo;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withSuccess;

class TestGitHubAccountClientDone
        extends AbstractGitHubClientTest
{
    private static final ZonedDateTime FROM = ZonedDateTime.of(2026, 11, 2, 0, 0, 0, 0, ZoneOffset.ofHours(8));
    private static final ZonedDateTime TO = FROM.plusDays(1).minusSeconds(1);

    /** An issue closed by hand counts as closed; one a merged change closed counts only as that merge. */
    @Test
    void sortsMergesReviewsAndIssuesIntoOneRowEach()
    {
        graphServer.expect(requestTo("https://api.github.test/graphql"))
                .andExpect(method(HttpMethod.POST))
                .andExpect(jsonPath("$.variables.authored").value("is:pr is:merged author:me merged:2026-11-02T00:00:00+08:00..2026-11-02T23:59:59+08:00 is:public"))
                .andExpect(jsonPath("$.variables.from").value("2026-11-01T16:00:00Z"))
                .andRespond(withSuccess("""
                        {"data": {
                          "authored": {"nodes": [
                            {"number": 1, "title": "Mine", "mergedAt": "2026-11-02T01:00:00Z", "author": {"login": "Me"}, "mergedBy": {"login": "lead"},
                             "repository": {"nameWithOwner": "acme/app", "visibility": "PUBLIC"}},
                            {}
                          ]},
                          "reviewed": {"nodes": [
                            {"number": 1, "title": "Mine", "mergedAt": "2026-11-02T01:00:00Z", "author": {"login": "me"}, "mergedBy": {"login": "lead"},
                             "repository": {"nameWithOwner": "acme/app", "visibility": "PUBLIC"}},
                            {"number": 2, "title": "Theirs I merged", "mergedAt": "2026-11-02T02:00:00Z", "author": {"login": "other"}, "mergedBy": {"login": "me"},
                             "repository": {"nameWithOwner": "acme/app", "visibility": "PUBLIC"}},
                            {"number": 3, "title": "Merged by someone else", "mergedAt": "2026-11-02T03:00:00Z", "author": {"login": "other"},
                             "mergedBy": {"login": "lead"}, "repository": {"nameWithOwner": "acme/app", "visibility": "PUBLIC"}}
                          ]},
                          "issues": {"nodes": [
                            {"number": 9, "title": "Closed bug", "closedAt": "2026-11-02T04:00:00Z", "repository": {"nameWithOwner": "acme/lib", "visibility": "PUBLIC"},
                             "timelineItems": {"nodes": [{"closer": null}]}},
                            {"number": 8, "title": "Fixed by Mine", "closedAt": "2026-11-02T01:00:00Z", "repository": {"nameWithOwner": "acme/app", "visibility": "PUBLIC"},
                             "timelineItems": {"nodes": [{"closer": {"number": 1}}]}}
                          ]},
                          "user": {"contributionsCollection": {"pullRequestReviewContributions": {"nodes": [
                            {"occurredAt": "2026-11-02T05:00:00Z", "pullRequestReview": {"state": "APPROVED"},
                             "pullRequest": {"number": 4, "title": "Reviewed", "author": {"login": "other"}, "repository": {"nameWithOwner": "acme/app", "visibility": "PUBLIC"}}},
                            {"occurredAt": "2026-11-02T06:00:00Z", "pullRequestReview": {"state": "COMMENTED"},
                             "pullRequest": {"number": 4, "title": "Reviewed", "author": {"login": "other"}, "repository": {"nameWithOwner": "acme/app", "visibility": "PUBLIC"}}},
                            {"occurredAt": "2026-11-02T01:30:00Z", "pullRequestReview": {"state": "APPROVED"},
                             "pullRequest": {"number": 2, "title": "Theirs I merged", "author": {"login": "other"}, "repository": {"nameWithOwner": "acme/app", "visibility": "PUBLIC"}}},
                            {"occurredAt": "2026-11-02T00:30:00Z", "pullRequestReview": {"state": "COMMENTED"},
                             "pullRequest": {"number": 1, "title": "Mine", "author": {"login": "me"}, "repository": {"nameWithOwner": "acme/app", "visibility": "PUBLIC"}}}
                          ]},
                          "commitContributionsByRepository": [
                            {"repository": {"nameWithOwner": "acme/app", "visibility": "PUBLIC"}, "contributions": {"nodes": [
                              {"occurredAt": "2026-11-02T08:00:00Z", "commitCount": 4}, {"occurredAt": "2026-11-01T08:00:00Z", "commitCount": 9}]}},
                            {"repository": {"nameWithOwner": "acme/lib", "visibility": "PUBLIC"}, "contributions": {"nodes": [{"occurredAt": "2026-11-02T08:00:00Z", "commitCount": 1}]}},
                            {"repository": null, "contributions": {"nodes": [{"occurredAt": "2026-11-02T08:00:00Z", "commitCount": 2}]}}
                          ]}}
                        }}
                        """, MediaType.APPLICATION_JSON));

        DoneActivity done = new GitHubAccountClient(restClient, graphQlClient).fetchDone("pat", "me", FROM, TO, PUBLIC_ONLY);

        assertThat(done.complete()).isTrue();
        assertThat(done.items()).containsExactly(
                DoneItem.github(DoneItem.Kind.APPROVED, "Reviewed", "acme/app", 4, Instant.parse("2026-11-02T05:00:00Z")).by(Optional.of("other")),
                DoneItem.github(DoneItem.Kind.ISSUE_CLOSED, "Closed bug", "acme/lib", 9, Instant.parse("2026-11-02T04:00:00Z")),
                DoneItem.github(DoneItem.Kind.MERGED_BY_YOU, "Theirs I merged", "acme/app", 2, Instant.parse("2026-11-02T02:00:00Z")).by(Optional.of("other")),
                DoneItem.github(DoneItem.Kind.MERGED, "Mine", "acme/app", 1, Instant.parse("2026-11-02T01:00:00Z")));
        // GitHub dates a day's count at that day's start in its own clock; a day outside the span is left out.
        assertThat(done.commits()).containsExactly(new CommitDay(LocalDate.parse("2026-11-02"), "acme/app", 4), new CommitDay(LocalDate.parse("2026-11-02"), "acme/lib", 1));
    }

    @Test
    void reviewsAndCommitsInPrivateRepositoriesCountOnlyWhileWatched()
    {
        String answer = """
                {"data": {"authored": {"nodes": []}, "reviewed": {"nodes": []}, "issues": {"nodes": []},
                  "user": {"contributionsCollection": {"pullRequestReviewContributions": {"nodes": [
                    {"occurredAt": "2026-11-02T05:00:00Z", "pullRequestReview": {"state": "APPROVED"}, "pullRequest": {"number": 4, "title": "Secret plan",
                     "author": {"login": "other"}, "repository": {"nameWithOwner": "Company/Secret", "visibility": "PRIVATE"}}},
                    {"occurredAt": "2026-11-02T04:00:00Z", "pullRequestReview": {"state": "APPROVED"}, "pullRequest": {"number": 5, "title": "Open work",
                     "author": {"login": "other"}, "repository": {"nameWithOwner": "acme/app", "visibility": "PUBLIC"}}}]},
                  "commitContributionsByRepository": [
                    {"repository": {"nameWithOwner": "Company/Secret", "visibility": "INTERNAL"},
                     "contributions": {"nodes": [{"occurredAt": "2026-11-02T08:00:00Z", "commitCount": 4}]}}]}}}}
                """;
        graphServer.expect(requestTo("https://api.github.test/graphql")).andRespond(withSuccess(answer, MediaType.APPLICATION_JSON));
        graphServer.expect(requestTo("https://api.github.test/graphql"))
                .andExpect(jsonPath("$.variables.issues").value(Matchers.endsWith("(is:public OR repo:company/secret)")))
                .andRespond(withSuccess(answer, MediaType.APPLICATION_JSON));
        GitHubAccountClient client = new GitHubAccountClient(restClient, graphQlClient);

        DoneActivity unwatched = client.fetchDone("pat", "me", FROM, TO, PUBLIC_ONLY);
        assertThat(unwatched.items()).extracting(DoneItem::title).containsExactly("Open work");
        assertThat(unwatched.commits()).isEmpty();

        DoneActivity watched = client.fetchDone("pat", "me", FROM, TO, new GitHubReadScope(ImmutableSet.of("company/secret")));
        assertThat(watched.items()).extracting(DoneItem::title).containsExactly("Secret plan", "Open work");
        assertThat(watched.commits()).containsExactly(new CommitDay(LocalDate.parse("2026-11-02"), "Company/Secret", 4));
    }

    @Test
    void searchesCommitsInPrivateRepositoriesOnlyWhileWatched()
    {
        server.expect(request -> assertThat(request.getURI().getQuery()).contains("q=author:me author-date:2026-11-02 is:public&"))
                .andRespond(withSuccess(commit("aaa", "acme/app", "2026-11-02T01:00:00Z"), MediaType.APPLICATION_JSON));
        server.expect(request -> assertThat(request.getURI().getQuery()).contains("q=author:me author-date:2026-11-02 repo:company/one repo:company/two&"))
                .andRespond(withSuccess(commit("bbb", "company/one", "2026-11-02T02:00:00Z"), MediaType.APPLICATION_JSON));
        GitHubAccountClient client = new GitHubAccountClient(restClient, graphQlClient);

        assertThat(client.fetchUserCommitsOnDate("pat", "me", "2026-11-02", new GitHubReadScope(ImmutableSet.of("company/two", "Company/One"))))
                .extracting(UserCommitSummary::sha).containsExactly("bbb", "aaa");
    }

    private static String commit(String sha, String repository, String at)
    {
        return """
                {"items": [{"sha": "%s", "html_url": "https://github.com/%s/commit/%s", "commit": {"message": "Change", "author": {"date": "%s"}},
                 "repository": {"full_name": "%s"}}]}
                """.formatted(sha, repository, sha, at, repository);
    }

    @Test
    void partialAnswerKeepsWhatCameBack()
    {
        graphServer.expect(requestTo("https://api.github.test/graphql"))
                .andRespond(withSuccess("""
                        {"data": {
                          "authored": {"nodes": [
                            {"number": 1, "title": "Mine", "mergedAt": "2026-11-02T01:00:00Z", "author": {"login": "me"}, "repository": {"nameWithOwner": "acme/app", "visibility": "PUBLIC"}}
                          ]},
                          "reviewed": {"nodes": []}, "issues": {"nodes": []}, "user": null},
                         "errors": [{"type": "FORBIDDEN", "message": "Resource not accessible by personal access token"}]}
                        """, MediaType.APPLICATION_JSON));

        DoneActivity done = new GitHubAccountClient(restClient, graphQlClient).fetchDone("pat", "me", FROM, TO, PUBLIC_ONLY);

        assertThat(done.complete()).isFalse();
        assertThat(done.items()).extracting(DoneItem::kind).containsExactly(DoneItem.Kind.MERGED);
        assertThat(done.commits()).isEmpty();
    }
}
