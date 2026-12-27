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
import io.github.shiftinglabs.shifting.core.domain.WorkRef;

import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.function.Predicate;

/** Opens one kind of thing a task's work touches, and knows who may read it. */
interface ItemReader
{
    /**
     * The usual name of what is asked for, when this reader opens such things for this task. Nothing is requested for it.
     *
     * @throws ItemUnavailableException when the name is one of its own but does not say which thing is meant
     */
    Optional<String> name(Viewer viewer, String asked);

    /**
     * The usual names of such things in a text, in its order, each once.
     *
     * @param home the repository in which a number alone names an issue or a pull request
     */
    List<String> named(Viewer viewer, String text, Optional<String> home);

    /**
     * The saved things of this kind that name another one: the other direction of {@link #named}. Nobody is asked for them.
     *
     * @param parts what stands in every text that names it, in this order, so that few texts have to be read
     * @param names whether a text names it
     */
    default List<Item.Link> naming(Viewer viewer, Item item, List<String> parts, Predicate<String> names)
    {
        return ImmutableList.of();
    }

    /** Why the user keeps it out of the task's repository, whoever names it there; empty when they do not. */
    default Optional<String> limit(Viewer viewer, String name)
    {
        return Optional.empty();
    }

    /** Why the task may know no more of it than its name, as far as what is saved can tell; empty when it may. */
    Optional<String> closed(Viewer viewer, String name);

    /** The title, kind and state of one that is not closed, as saved; empty when nothing is saved or only another account read it. */
    Optional<WorkRef> line(Viewer viewer, String name);

    /** What the name alone says of the kind of thing. */
    String kind(Viewer viewer, String name);

    /** Whether everyone may read it. What is saved must say so: nobody knows that of a thing that was never read. */
    default boolean isPublic(Viewer viewer, String name)
    {
        return false;
    }

    /**
     * The thing as it is now, or a saved copy that says how old it is.
     *
     * @throws ItemUnavailableException with the reason when the task cannot read it now
     */
    Item read(Viewer viewer, String name);

    /**
     * What the task was started from, as it was accepted then, when it goes by this name. It is the task's assignment, so it is there also when
     * nothing else can be read.
     */
    default Optional<Item> accepted(Viewer viewer, String asked)
    {
        return Optional.empty();
    }

    /** How many comments by others are saved on it that Shifting first read after one time and until another. */
    default int commentsReadBetween(Viewer viewer, String name, Instant after, Instant until)
    {
        return 0;
    }

    /** One of its files as text. */
    default String file(Viewer viewer, Item item, String id)
    {
        throw new ItemUnavailableException("it has no files");
    }
}
