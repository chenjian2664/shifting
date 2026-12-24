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

import java.util.List;
import java.util.Optional;
import java.util.Set;

import static java.util.Objects.requireNonNull;

/**
 * One thing a task's work touches, as its agent reads it.
 *
 * @param key its own key, which a new name does not change
 * @param name how to open it again
 * @param about its kind and state, such as "pull request, merged 2 Dec 2026"
 * @param age how fresh this is, and why when it is an older copy
 * @param restricted whether what it links to may be opened too: it is private, and neither a stranger nor an agent wrote it
 * @param tasks the tasks that made it or worked on it
 * @param home the repository in which a bare number of its text counts
 * @param facts short lines about it, such as who wrote it
 * @param comments what was said on it, newest first
 * @param files what is attached to it, each with the id that reads it
 */
record Item(String key, String name, String title, String about, String age, boolean restricted, Set<String> tasks, Optional<String> home, List<String> facts, String text,
        List<String> comments, List<Link> links, List<String> files)
{
    Item
    {
        requireNonNull(key, "key is null");
        requireNonNull(name, "name is null");
        requireNonNull(title, "title is null");
        requireNonNull(about, "about is null");
        requireNonNull(age, "age is null");
        tasks = ImmutableSet.copyOf(tasks);
        requireNonNull(home, "home is null");
        facts = ImmutableList.copyOf(facts);
        requireNonNull(text, "text is null");
        comments = ImmutableList.copyOf(comments);
        links = ImmutableList.copyOf(links);
        files = ImmutableList.copyOf(files);
    }

    /** The same, given once more from what was read a moment ago. */
    Item again()
    {
        return new Item(key, name, title, about, age.replace("read now", "read less than 2 min ago, part=text without offset reads it again"), restricted, tasks, home, facts,
                text, comments, links, files);
    }

    /**
     * Something it links to.
     *
     * @param how what joins the two, such as "Closes"
     * @param name how to open it, or what it was called when nothing opens it
     * @param line its title, kind and state as the service that links it told them, when the task may know them
     */
    record Link(String how, String name, Optional<String> line)
    {
        Link
        {
            requireNonNull(how, "how is null");
            requireNonNull(name, "name is null");
            requireNonNull(line, "line is null");
        }

        Link(String how, String name)
        {
            this(how, name, Optional.empty());
        }
    }
}
