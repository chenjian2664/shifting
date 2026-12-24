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
package io.github.shiftinglabs.shifting.app.items;

import com.google.common.collect.ImmutableList;
import com.google.common.collect.ImmutableSet;
import io.github.shiftinglabs.shifting.core.domain.WorkRef;

import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.Set;

import static io.github.shiftinglabs.shifting.app.items.ItemText.day;
import static io.github.shiftinglabs.shifting.app.items.ItemText.quoted;
import static java.util.Objects.requireNonNull;

/**
 * One thing a task's work touches, as its agent reads it.
 *
 * @param key its own key, which a new name does not change
 * @param ref how a list shows it: the name that opens it again, its title, kind and state
 * @param age how fresh this is
 * @param failure why it is an older copy, when it was to be read again
 * @param restricted whether what it links to may be opened too: it is private, and neither a stranger nor an agent wrote it
 * @param tasks the tasks that made it or worked on it
 * @param home the repository in which a bare number of its text counts
 * @param facts short lines about it, such as who wrote it
 * @param comments what was said on it, newest first
 * @param files what is attached to it, each with the id that reads it
 */
record Item(String key, WorkRef ref, String age, Optional<String> failure, boolean restricted, Set<String> tasks, Optional<String> home, List<String> facts, String text,
        List<String> comments, List<Link> links, List<String> files)
{
    Item
    {
        requireNonNull(key, "key is null");
        requireNonNull(ref, "ref is null");
        requireNonNull(age, "age is null");
        requireNonNull(failure, "failure is null");
        tasks = ImmutableSet.copyOf(tasks);
        requireNonNull(home, "home is null");
        facts = ImmutableList.copyOf(facts);
        requireNonNull(text, "text is null");
        comments = ImmutableList.copyOf(comments);
        links = ImmutableList.copyOf(links);
        files = ImmutableList.copyOf(files);
    }

    Item(String key, WorkRef ref, String age, boolean restricted, Set<String> tasks, Optional<String> home, List<String> facts, String text, List<String> comments,
            List<Link> links, List<String> files)
    {
        this(key, ref, age, Optional.empty(), restricted, tasks, home, facts, text, comments, links, files);
    }

    String name()
    {
        return ref.name();
    }

    /** The same, given once more from what was read a moment ago. */
    Item again()
    {
        return new Item(key, ref, age.replace("read now", "read less than 2 min ago, part=text without offset reads it again"), failure, restricted, tasks, home, facts,
                text, comments, links, files);
    }

    /**
     * The same for the task that was started from it.
     *
     * @param same whether its title and text are still those that the task accepted
     */
    Item startedFrom(Instant at, String acceptedTitle, String acceptedText, boolean same)
    {
        String line = "This task started from it on " + day(at)
                + (same ? "; its title and text are the same" : "; its title or text changed since, and what the task accepted stands below");
        return new Item(key, ref, age, failure, restricted, tasks, home, ImmutableList.<String>builder().addAll(facts).add(line).build(),
                same ? text : text + "\n\nAccepted on " + day(at) + ": " + quoted(acceptedTitle) + "\n" + acceptedText, comments, links, files);
    }

    /** The saved copy, when reading it again failed. */
    Item failed(String reason)
    {
        return new Item(key, ref, age, Optional.of(reason), restricted, tasks, home, facts, text, comments, links, files);
    }

    /**
     * Something it links to.
     *
     * @param how what joins the two, such as "Closes"
     * @param name how to open it, or what it was called when nothing opens it
     * @param told its title, kind and state as whoever links it told them, when the task may know them
     */
    record Link(String how, String name, Optional<WorkRef> told)
    {
        Link
        {
            requireNonNull(how, "how is null");
            requireNonNull(name, "name is null");
            requireNonNull(told, "told is null");
        }

        Link(String how, String name)
        {
            this(how, name, Optional.empty());
        }
    }
}
