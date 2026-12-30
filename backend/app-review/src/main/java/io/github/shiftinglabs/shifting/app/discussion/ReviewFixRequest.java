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
package io.github.shiftinglabs.shifting.app.discussion;

import com.google.common.collect.ImmutableList;

import java.time.Instant;
import java.util.List;
import java.util.Optional;

/** One reviewer's comments awaiting the user's decision. The request id covers the exact comments shown on the card. */
public record ReviewFixRequest(String requestId, String repo, int number, String author, Instant requestedAt, List<Comment> comments)
{
    public ReviewFixRequest
    {
        comments = ImmutableList.copyOf(comments);
    }

    public record Comment(long commentId, String comment, Optional<String> url, Optional<String> path, Optional<Integer> line) {}
}
