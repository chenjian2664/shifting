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

import com.google.common.collect.HashMultiset;
import com.google.common.collect.ImmutableList;
import com.google.common.collect.Multiset;
import io.github.shiftinglabs.shifting.core.domain.DiffFile;

import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;
import java.util.StringJoiner;

import static com.google.common.collect.ImmutableList.toImmutableList;
import static com.google.common.collect.ImmutableMap.toImmutableMap;
import static com.google.common.collect.ImmutableSet.toImmutableSet;
import static java.util.Objects.requireNonNull;

/**
 * What a pull request's author changed since a review read it: the lines its current diff adds and the reviewed diff did not, file by file.
 * Comparing the two diffs rather than the two heads leaves out what a rebase brought.
 *
 * @param count how many lines are new; a file whose diff was not saved counts all the lines it adds
 * @param files the files that changed since, in diff order
 * @param places those files, one a line, with the numbers of their new lines at the current head
 */
record ReviewNewLines(int count, List<String> files, String places)
{
    /** The most new lines one short read covers. A larger push gets a full review. */
    static final int LIMIT = 300;
    // Blank lines and a kept line between two new ones do not split a range.
    private static final int RANGE_GAP = 3;

    ReviewNewLines
    {
        files = ImmutableList.copyOf(files);
        requireNonNull(places, "places is null");
    }

    static ReviewNewLines between(List<DiffFile> reviewed, List<DiffFile> current)
    {
        ReviewDiffAnchors before = ReviewDiffAnchors.of(reviewed);
        ReviewDiffAnchors after = ReviewDiffAnchors.of(current);
        Set<String> unsaved = current.stream().filter(file -> file.additions() > 0 && (file.patch() == null || file.patch().isBlank()))
                .map(DiffFile::filename).collect(toImmutableSet());
        var additions = current.stream().collect(toImmutableMap(DiffFile::filename, DiffFile::additions, (first, _) -> first));
        Set<String> paths = new LinkedHashSet<>(additions.keySet());
        reviewed.forEach(file -> paths.add(file.filename()));
        int count = 0;
        ImmutableList.Builder<String> files = ImmutableList.builder();
        StringJoiner places = new StringJoiner("\n");
        for (String path : paths) {
            if (unsaved.contains(path)) {
                count += additions.get(path);
                files.add(path);
                places.add("- " + path + ": its diff is too large to list, so all " + additions.get(path) + " added lines count as new");
                continue;
            }
            Multiset<String> known = HashMultiset.create(changed(before, path).stream().map(ReviewNewLines::text).collect(toImmutableList()));
            List<Integer> fresh = new ArrayList<>();
            boolean moreDeleted = false;
            for (ReviewDiffAnchors.Line line : changed(after, path)) {
                if (!known.remove(text(line))) {
                    moreDeleted |= line.kind() == '-';
                    if (line.kind() == '+') {
                        fresh.add(line.line());
                    }
                }
            }
            if (!fresh.isEmpty() || moreDeleted || !known.isEmpty()) {
                count += fresh.size();
                files.add(path);
                places.add("- " + path + ": " + (fresh.isEmpty() ? "no new line, but some were taken out" : ranges(fresh)));
            }
        }
        return new ReviewNewLines(count, files.build(), places.toString());
    }

    /** The added and deleted lines of one file that say anything: a blank line is never worth a read. */
    private static List<ReviewDiffAnchors.Line> changed(ReviewDiffAnchors anchors, String path)
    {
        return anchors.hunks(path).stream().flatMap(hunk -> hunk.lines().stream())
                .filter(line -> line.kind() != ' ' && !line.text().isBlank()).collect(toImmutableList());
    }

    /** A line that only moved or was indented again is not new. */
    private static String text(ReviewDiffAnchors.Line line)
    {
        return line.kind() + line.text().strip();
    }

    private static String ranges(List<Integer> lines)
    {
        StringJoiner ranges = new StringJoiner(", ");
        int start = lines.getFirst();
        int end = start;
        for (int line : lines) {
            if (line > end + RANGE_GAP) {
                ranges.add(range(start, end));
                start = line;
            }
            end = line;
        }
        return ranges.add(range(start, end)).toString();
    }

    private static String range(int start, int end)
    {
        return start == end ? Integer.toString(start) : start + "-" + end;
    }
}
