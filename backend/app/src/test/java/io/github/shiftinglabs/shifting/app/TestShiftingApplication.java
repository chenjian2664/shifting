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
package io.github.shiftinglabs.shifting.app;

import org.junit.jupiter.api.Test;

import java.io.ByteArrayInputStream;
import java.io.IOException;

import static java.nio.charset.StandardCharsets.UTF_8;
import static org.assertj.core.api.Assertions.assertThat;

class TestShiftingApplication
{
    @Test
    void theSessionTokenComesOnTheInput()
            throws IOException
    {
        assertThat(ShiftingApplication.withSessionToken(new String[] {"--server.port=0"}, new ByteArrayInputStream("token\n".getBytes(UTF_8))))
                .containsExactly("--server.port=0", "--shifting.agent.desktop-session-token=token");
        // An app that is gone before it says one leaves a backend that answers nobody.
        assertThat(ShiftingApplication.withSessionToken(new String[0], new ByteArrayInputStream(new byte[0])))
                .containsExactly("--shifting.agent.desktop-session-token=");
    }
}
