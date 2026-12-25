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
package io.github.shiftinglabs.shifting.core.store;

import io.github.shiftinglabs.shifting.core.domain.WorkLink;

import java.util.List;

public interface WorkLinkStore
{
    /** Saves a fact once: one already saved keeps its time and its title. */
    void save(WorkLink link);

    /** Saves a fact that comes true again and again, with the time it last did. */
    void renew(WorkLink link);

    /** What is saved about a thing, oldest first. */
    List<WorkLink> from(String key);

    /** What points to a thing, oldest first. */
    List<WorkLink> to(String key);
}
