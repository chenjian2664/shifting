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

import io.github.shiftinglabs.shifting.core.domain.DecisionEvent;

import java.util.List;

public interface DecisionEventStore
{
    /** Repeated observations update the same event without moving it in time. */
    void save(List<DecisionEvent> events);

    /** Saves what stays of a task that is about to be deleted, in place of everything else that names it. */
    void keep(String taskId, List<DecisionEvent> events);

    /**
     * Newest first. A task with one linked pull request shares its history. A pull request's holds what was saved for its workspace and number
     * under any repository path, since the repository may have been renamed.
     */
    List<DecisionEvent> history(String work);

    /** The most recent event on each card, newest first. */
    List<DecisionEvent> latest();

    void delete(String work);
}
