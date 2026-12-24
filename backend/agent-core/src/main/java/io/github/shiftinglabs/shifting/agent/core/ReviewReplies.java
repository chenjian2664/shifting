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
package io.github.shiftinglabs.shifting.agent.core;

/** Whether a turn may answer review comments, and what becomes of its answers. */
public enum ReviewReplies
{
    NONE,
    /** Shifting pushes the fix and posts the replies, as the task's accepted settings say. */
    POSTED,
    /** Nothing leaves this Mac until the user sends it, so the report also says what they need to decide that. */
    HELD,
}
