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
package io.github.shiftinglabs.shifting.app.companion;

import io.github.shiftinglabs.shifting.core.domain.CompanionRequest;

import java.util.Optional;

/**
 * What a phone's request did on this Mac, as its receipt says it.
 *
 * @param uncertain whether it may have happened without an answer; it needs checking and is never repeated
 */
public record CompanionOutcome(String message, CompanionRequest.Result result, boolean uncertain)
{
    static CompanionOutcome done(String message, String kind, String id, Optional<String> workspace)
    {
        return new CompanionOutcome(message, new CompanionRequest.Result(kind, id, workspace), false);
    }
}
