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
package io.github.shiftinglabs.shifting.core.discussion;

import java.util.List;
import java.util.Set;

public interface ReviewFixStore
{
    /** Stores a newly requested comment; a comment the task already holds keeps its row. */
    void insertIfAbsent(ReviewFixReply reply);

    void update(ReviewFixReply reply);

    /** Release a batch the agent never received so the task can reconsider the comments under their current permissions. */
    void discardUnsent(List<ReviewFixReply> requested);

    /** Every comment handed to one task, oldest request first. */
    List<ReviewFixReply> listByTask(String taskId);

    /** The comments of every task whose request key starts so and that are neither answered on the pull request nor given up, oldest request first. */
    List<ReviewFixReply> listWaiting(String keyPrefix);

    /** The task's approval requests and decisions, oldest request first. */
    List<ReviewFixApproval> approvals(String taskId);

    Set<String> pendingApprovalTasks();

    /** Drop stale requests and keep decisions until the comment they cover changes. */
    void replacePendingApprovals(String taskId, List<ReviewFixApproval> pending);

    /** Decide the exact pending requests together. */
    void saveApprovals(List<ReviewFixApproval> decisions);
}
