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
package io.github.shiftinglabs.shifting.app.review;

import io.github.shiftinglabs.shifting.core.review.AgentReview;

import java.util.Optional;

/** What the change under review was asked to do. It is kept with tasks, tickets and work items, of which a review knows nothing. */
public interface ReviewedRequest
{
    /**
     * The request as the review's readers get it, on one page: how the work before the change was started. Never an answer, a later message or
     * anything else that could tell a reader what somebody already found. A review that gets something private with it holds that from then on.
     *
     * @return empty when nothing saved says it, and for a replay
     */
    Optional<String> read(AgentReview review);
}
