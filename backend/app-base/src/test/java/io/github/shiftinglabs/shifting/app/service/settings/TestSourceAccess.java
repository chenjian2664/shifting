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
package io.github.shiftinglabs.shifting.app.service.settings;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.google.common.collect.ImmutableList;
import io.github.shiftinglabs.shifting.app.service.InMemoryAppSettingsStore;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

import static io.github.shiftinglabs.shifting.app.service.settings.SourceLimit.Kind.JIRA;
import static io.github.shiftinglabs.shifting.app.service.settings.SourceLimit.Kind.WEB;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class TestSourceAccess
{
    private final InMemoryAppSettingsStore settings = new InMemoryAppSettingsStore();
    private final SourceAccess access = new SourceAccess(settings, new ObjectMapper());

    @Test
    void withoutALineEveryRepositoryMayUseASource()
    {
        assertThat(access.list()).isEmpty();
        assertThat(access.refusal("ws1", "cloud")).isEmpty();
        assertThat(access.pageRefusal("ws1", "https://wiki.demo.example/a")).isEmpty();
        assertThat(access.openSites("ws1")).accepts("cloud");
        // Nobody said that its pages are for everyone.
        assertThat(access.openToAll("https://wiki.demo.example/a")).isFalse();
    }

    @Test
    void aLimitedSiteIsForTheChosenRepositoriesOnly()
    {
        access.save(new SourceLimit(JIRA, "cloud", "demo.atlassian.net", false, ImmutableList.of("ws1", "ws2")));

        assertThat(access.refusal("ws1", "cloud")).isEmpty();
        assertThat(access.refusal("ws3", "cloud")).contains("demo.atlassian.net is not allowed in this repository");
        assertThat(access.refusal("ws3", "other")).isEmpty();
        assertThat(access.openSites("ws3")).rejects("cloud").accepts("other");
        assertThat(access.limited("ws3")).isTrue();
        assertThat(access.limited("ws1")).isFalse();
        // A page on the site itself follows it, whatever a web line says.
        access.save(new SourceLimit(WEB, "atlassian.net", "atlassian.net", true, ImmutableList.of()));
        assertThat(access.pageRefusal("ws3", "https://demo.atlassian.net/browse/DEMO-7")).isPresent();
        assertThat(access.pageRefusal("ws3", "https://other.atlassian.net/browse/OPS-1")).isEmpty();

        // The last one taken away leaves none, not all.
        access.save(new SourceLimit(JIRA, "cloud", "demo.atlassian.net", false, ImmutableList.of()));
        assertThat(access.list()).hasSize(2);
        assertThat(access.refusal("ws1", "cloud")).isPresent();
        access.remove(JIRA, "cloud");
        assertThat(access.refusal("ws1", "cloud")).isEmpty();
    }

    @Test
    void whatIsOnAJiraSiteStaysPrivateWhicheverRepositoriesMayUseIt()
    {
        access.save(new SourceLimit(JIRA, "cloud", "demo.atlassian.net", true, ImmutableList.of()));
        access.save(new SourceLimit(WEB, "atlassian.net", "atlassian.net", true, ImmutableList.of()));

        assertThat(access.openToAll("https://demo.atlassian.net/wiki/spaces/DOC/pages/12")).isFalse();
        assertThat(access.openToAll("https://demo.atlassian.net/browse/DEMO-7")).isFalse();
        assertThat(access.openToAll("https://support.atlassian.net/a")).isTrue();
    }

    @Test
    void theClosestDomainDecides()
    {
        access.save(new SourceLimit(WEB, "demo.example", "demo.example", false, ImmutableList.of("ws1")));
        access.save(new SourceLimit(WEB, "docs.demo.example", "docs.demo.example", true, ImmutableList.of()));

        assertThat(access.pageRefusal("ws1", "https://wiki.demo.example/a")).isEmpty();
        assertThat(access.pageRefusal("ws2", "https://wiki.demo.example/a")).contains("demo.example is not allowed in this repository");
        assertThat(access.pageRefusal("ws2", "https://docs.demo.example/a")).isEmpty();
        assertThat(access.openToAll("https://docs.demo.example/a")).isTrue();
        assertThat(access.openToAll("https://wiki.demo.example/a")).isFalse();
        assertThat(access.pageRefusal("ws2", "https://notdemo.example/a")).isEmpty();
        assertThat(access.pageRefusal("ws2", "https://demo.example.other.example/a")).isEmpty();
    }

    @ParameterizedTest
    @ValueSource(strings = {"https://demo.example", "https://WIKI.Demo.Example./a", "http://demo.example:8080/a?b#c", "https://other.example@demo.example/",
            "https://demo.example?a=|b|", "https://a_b.demo.example/", "https://demo.example\\@other.example/"})
    void noSpellingOfAnAddressGetsPastTheLimit(String address)
    {
        access.save(new SourceLimit(WEB, "demo.example", "demo.example", false, ImmutableList.of()));

        assertThat(access.pageRefusal("ws1", address)).isPresent();
    }

    @Test
    void anAddressNobodyCanReadIsClosedOnceAnythingIsLimited()
    {
        assertThat(access.pageRefusal("ws1", "about:blank")).isEmpty();
        access.save(new SourceLimit(WEB, "demo.example", "demo.example", false, ImmutableList.of()));
        assertThat(access.pageRefusal("ws1", "about:blank")).contains("Shifting can't tell which website this page is from, so it stays closed.");
        assertThat(access.pageRefusal("ws1", "https://demo.example@other.example/")).isEmpty();
        assertThat(SourceAccess.host("https://bücher.example/a")).contains("xn--bcher-kva.example");
        // The browser calls this one xn--strae-oqa.example, and Java would take it for strasse.example.
        assertThat(SourceAccess.host("https://stra\u00dfe.example/a")).isEmpty();
        assertThat(access.pageRefusal("ws1", "https://stra\u00dfe.example/a")).isPresent();
        assertThat(SourceAccess.host("https://xn--strae-oqa.example/a")).contains("xn--strae-oqa.example");
    }

    @Test
    void aBrokenListClosesEverySourceAndIsNeverOverwritten()
    {
        settings.put("sources.limits", "[{\"kind\":\"JIRA\"");

        assertThatThrownBy(access::list).isInstanceOf(IllegalStateException.class);
        // The iPhone shows no longer reason than this.
        assertThat(access.refusal("ws1", "cloud").orElseThrow()).contains("nothing opens", "Remove all limits in Settings").hasSizeLessThanOrEqualTo(100);
        assertThat(access.pageRefusal("ws1", "https://wiki.demo.example/a")).isPresent();
        assertThat(access.openSites("ws1")).rejects("cloud");
        assertThat(access.limited("ws1")).isTrue();
        assertThat(access.openToAll("https://wiki.demo.example/a")).isFalse();
        assertThatThrownBy(() -> access.save(new SourceLimit(JIRA, "cloud", "demo.atlassian.net", true, ImmutableList.of()))).isInstanceOf(IllegalStateException.class);
        assertThatThrownBy(() -> access.remove(JIRA, "cloud")).isInstanceOf(IllegalStateException.class);
        assertThat(settings.get("sources.limits").orElseThrow()).startsWith("[{");
    }

    @Test
    void removingEveryLimitIsTheWayOutOfABrokenList()
    {
        // A later version knew a source that this one does not.
        settings.put("sources.limits", "[{\"kind\":\"SLACK\",\"id\":\"T1\",\"host\":\"demo.slack.com\",\"allRepositories\":false,\"workspaceIds\":[]}]");
        assertThat(access.refusal("ws1", "cloud")).isPresent();

        assertThat(access.removeAll()).isEmpty();
        assertThat(access.list()).isEmpty();
        assertThat(access.refusal("ws1", "cloud")).isEmpty();
        assertThat(access.pageRefusal("ws1", "https://wiki.demo.example/a")).isEmpty();
        access.save(new SourceLimit(JIRA, "cloud", "demo.atlassian.net", false, ImmutableList.of()));
        assertThat(access.refusal("ws1", "cloud")).isPresent();
    }
}
