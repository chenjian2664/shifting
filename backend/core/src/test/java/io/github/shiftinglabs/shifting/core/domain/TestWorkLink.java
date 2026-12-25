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
package io.github.shiftinglabs.shifting.core.domain;

import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

class TestWorkLink
{
    @Test
    void aPageGoesByItsAddressAndWhatDidNotOpenByItsName()
    {
        assertThat(WorkLink.page("https://wiki.demo.example/Upload")).isEqualTo("PAGE:https://wiki.demo.example/Upload");
        assertThat(WorkLink.isPage(WorkLink.page("https://wiki.demo.example/Upload"))).isTrue();
        assertThat(WorkLink.isPage(WorkLink.unopened("https://wiki.demo.example/Upload"))).isFalse();
        assertThat(WorkLink.unopened("DEMO-9")).isEqualTo(WorkLink.unopened("demo-9"));
    }

    @Test
    void anEmailGoesByItsThreadInOneAccount()
    {
        assertThat(WorkLink.mail("p1", "t1")).isEqualTo("MAIL:p1:t1").isNotEqualTo(WorkLink.mail("p2", "t1"));
    }

    @Test
    void aLongAddressStillFitsAKey()
    {
        String address = "https://wiki.demo.example/" + "x".repeat(2000);
        assertThat(WorkLink.page(address)).hasSizeLessThan(100).isNotEqualTo(WorkLink.page(address + "y"));
    }
}
