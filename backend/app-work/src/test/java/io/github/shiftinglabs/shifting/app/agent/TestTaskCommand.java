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
package io.github.shiftinglabs.shifting.app.agent;

import org.junit.jupiter.api.Test;

import java.util.Optional;

import static io.github.shiftinglabs.shifting.app.agent.TaskCommand.CAPABILITY;
import static io.github.shiftinglabs.shifting.app.agent.TaskCommand.FOCUSES;
import static io.github.shiftinglabs.shifting.app.agent.TaskCommand.contribute;
import static io.github.shiftinglabs.shifting.app.agent.TaskCommand.expand;
import static io.github.shiftinglabs.shifting.app.agent.TaskCommand.series;
import static org.assertj.core.api.Assertions.assertThat;

class TestTaskCommand
{
    @Test
    void replacesLeadingCommandWithBriefAndKeepsTheUsersWords()
    {
        String any = contribute(Optional.empty());
        assertThat(expand("/contribute")).isEqualTo(any.strip());
        assertThat(expand("  /Contribute  look at the Warehouse connector")).isEqualTo(any + "\nlook at the Warehouse connector");
        assertThat(any).contains("read the source and tests yourself").contains(FOCUSES.values());
    }

    @Test
    void leadingFocusWordNarrowsTheContributionToOneKind()
    {
        assertThat(expand("/contribute Performance in the CSV reader"))
                .isEqualTo(contribute(Optional.of(FOCUSES.get("performance"))) + "\nin the CSV reader")
                .contains("Look only for this kind of change:\n- A performance improvement")
                .doesNotContain(FOCUSES.get("cleanup"));
        assertThat(expand("/contribute cleanup")).isEqualTo(contribute(Optional.of(FOCUSES.get("cleanup"))).strip());
        assertThat(expand("/contribute performances")).isEqualTo(contribute(Optional.empty()) + "\nperformances");
    }

    @Test
    void seriesLooksForOneGoalAndLetsTheUserChooseIt()
    {
        String any = series(Optional.empty());
        assertThat(expand("/contribute series")).isEqualTo(any.strip());
        assertThat(expand("/Contribute  Series metadata listing in the connectors")).isEqualTo(any + "\nmetadata listing in the connectors");
        assertThat(any).contains("Until I choose, commit nothing").contains(FOCUSES.values()).contains(CAPABILITY);
        assertThat(contribute(Optional.empty())).doesNotContain(CAPABILITY);

        assertThat(expand("/contribute series performance in the CSV reader"))
                .isEqualTo(series(Optional.of(FOCUSES.get("performance"))) + "\nin the CSV reader")
                .contains("Every change in it is of this kind:\n- A performance improvement")
                .doesNotContain(FOCUSES.get("cleanup"), CAPABILITY);
        assertThat(expand("/contribute seriesly")).isEqualTo(contribute(Optional.empty()) + "\nseriesly");
    }

    @Test
    void leavesOtherMessagesAlone()
    {
        assertThat(expand("Fix the flaky test")).isEqualTo("Fix the flaky test");
        assertThat(expand("Please /contribute here")).isEqualTo("Please /contribute here");
        assertThat(expand("/contributed nothing")).isEqualTo("/contributed nothing");
        assertThat(expand("@contribute the old way")).isEqualTo("@contribute the old way");
        assertThat(expand("@fix https://github.com/owner/repo/issues/12")).isEqualTo("@fix https://github.com/owner/repo/issues/12");
    }
}
