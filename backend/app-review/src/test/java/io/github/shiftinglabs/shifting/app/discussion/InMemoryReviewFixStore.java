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

import io.github.shiftinglabs.shifting.core.discussion.ReviewFixApproval;
import io.github.shiftinglabs.shifting.core.discussion.ReviewFixReply;
import io.github.shiftinglabs.shifting.core.discussion.ReviewFixStore;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

import static com.google.common.collect.ImmutableList.toImmutableList;
import static com.google.common.collect.ImmutableSet.toImmutableSet;
import static java.util.Comparator.comparing;

public final class InMemoryReviewFixStore
        implements ReviewFixStore
{
    private final Map<String, ReviewFixReply> rows = new LinkedHashMap<>();
    private final Map<String, ReviewFixApproval> approvals = new LinkedHashMap<>();

    /** The rows by id, for a test to read and change. */
    public Map<String, ReviewFixReply> rows()
    {
        return rows;
    }

    @Override
    public void insertIfAbsent(ReviewFixReply reply)
    {
        rows.putIfAbsent(reply.id(), reply);
    }

    @Override
    public void update(ReviewFixReply reply)
    {
        rows.put(reply.id(), reply);
    }

    @Override
    public void discardUnsent(List<ReviewFixReply> requested)
    {
        requested.forEach(reply -> rows.remove(reply.id(), reply));
    }

    @Override
    public List<ReviewFixReply> listByTask(String taskId)
    {
        return rows.values().stream().filter(reply -> reply.taskId().equals(taskId)).collect(toImmutableList());
    }

    @Override
    public List<ReviewFixReply> listWaiting(String keyPrefix)
    {
        return rows.values().stream().filter(reply -> reply.requestKey().startsWith(keyPrefix) && reply.waiting()).collect(toImmutableList());
    }

    @Override
    public List<ReviewFixApproval> approvals(String taskId)
    {
        return approvals.values().stream().filter(row -> row.taskId().equals(taskId))
                .sorted(comparing(ReviewFixApproval::requestedAt).thenComparingLong(ReviewFixApproval::commentId)).collect(toImmutableList());
    }

    @Override
    public Set<String> pendingApprovalTasks()
    {
        return approvals.values().stream().filter(row -> row.approved().isEmpty()).map(ReviewFixApproval::taskId).collect(toImmutableSet());
    }

    @Override
    public void replacePendingApprovals(String taskId, List<ReviewFixApproval> pending)
    {
        approvals.values().removeIf(row -> row.taskId().equals(taskId) && row.approved().isEmpty());
        saveApprovals(pending);
    }

    @Override
    public void saveApprovals(List<ReviewFixApproval> decisions)
    {
        decisions.forEach(row -> approvals.put(row.id(), row));
    }
}
