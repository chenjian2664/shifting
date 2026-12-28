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
package io.github.shiftinglabs.shifting.core.backport;

import java.util.List;
import java.util.Optional;

public interface EarlyBackportStore
{
    EarlyBackport createOrGet(EarlyBackport backport);

    Optional<EarlyBackport> find(String id);

    List<EarlyBackport> list();

    EarlyBackport save(EarlyBackport backport);

    /** What a task publishes, without a link to a pull request that it copies. */
    default String withoutLinks(String taskId, String text)
    {
        return list().stream().filter(each -> each.targetTaskId().equals(taskId)).findFirst().map(each -> each.withoutLinks(text)).orElse(text);
    }

    /** Whether the task's pull request copies one that has not landed yet, so nothing may take it out of draft or merge it by itself. */
    default boolean holdsDraft(String taskId)
    {
        return list().stream().anyMatch(each -> each.targetTaskId().equals(taskId) && each.holdsDraft());
    }
}
