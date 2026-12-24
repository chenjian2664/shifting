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
package io.github.shiftinglabs.shifting.app.service.pr;

import java.time.Duration;

import static java.util.Objects.requireNonNull;

record RefreshPolicy(Duration freshness, Duration discussionFreshness, boolean checksOnly, boolean force, boolean warm, boolean diff)
{
    RefreshPolicy
    {
        requireNonNull(freshness, "freshness is null");
        requireNonNull(discussionFreshness, "discussionFreshness is null");
    }

    static RefreshPolicy detail()
    {
        return new RefreshPolicy(Duration.ofSeconds(60), Duration.ofMinutes(30), false, false, false, true);
    }

    /** For a link's card, which shows no diff and so doesn't wait for it; opening the pull request reads it. */
    static RefreshPolicy preview()
    {
        return new RefreshPolicy(Duration.ofSeconds(60), Duration.ofMinutes(30), false, false, false, false);
    }

    /** For a review comment's card, which shows its thread as it is now. */
    static RefreshPolicy commentPreview()
    {
        return new RefreshPolicy(Duration.ofSeconds(60), Duration.ofSeconds(60), false, false, false, false);
    }

    static RefreshPolicy background(Duration freshness)
    {
        return new RefreshPolicy(freshness, Duration.ofMinutes(30), false, false, true, true);
    }

    static RefreshPolicy opened()
    {
        return new RefreshPolicy(Duration.ofSeconds(60), Duration.ofSeconds(60), false, false, false, true);
    }

    static RefreshPolicy checks()
    {
        return new RefreshPolicy(Duration.ofSeconds(30), Duration.ofMinutes(30), true, false, false, true);
    }

    static RefreshPolicy forced()
    {
        return new RefreshPolicy(Duration.ZERO, Duration.ZERO, false, true, false, true);
    }

    boolean canReuse(RefreshPolicy running)
    {
        return (!force || running.force())
                && (checksOnly || !running.checksOnly())
                && (warm || !running.warm())
                && (!diff || running.diff())
                && freshness.compareTo(running.freshness()) >= 0
                && (checksOnly || discussionFreshness.compareTo(running.discussionFreshness()) >= 0);
    }
}
