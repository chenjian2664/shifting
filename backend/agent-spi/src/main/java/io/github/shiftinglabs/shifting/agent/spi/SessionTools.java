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
package io.github.shiftinglabs.shifting.agent.spi;

import com.google.common.collect.ImmutableList;
import io.github.shiftinglabs.codej.Tool;

import java.util.List;

import static java.util.Objects.requireNonNull;

/**
 * What a task's session gets from Shifting, or from one of its features.
 *
 * @param tools the tools, in the order the agent reads them
 * @param instructions their guidance for the session's instructions; empty when there is none
 */
public record SessionTools(List<Tool> tools, String instructions)
{
    public SessionTools
    {
        tools = ImmutableList.copyOf(tools);
        requireNonNull(instructions, "instructions is null");
    }
}
