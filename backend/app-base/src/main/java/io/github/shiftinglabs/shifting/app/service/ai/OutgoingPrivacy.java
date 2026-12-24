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
package io.github.shiftinglabs.shifting.app.service.ai;

/** How an agent looks for private text in commits that go where everyone may read them. Each prompt says which commits, and what to do with a find. */
public final class OutgoingPrivacy
{
    /** Goes on from the commits it is about, such as "Inspect outgoing commits,". */
    public static final String INSPECTION = "including file versions, commit messages, paths and branch name, for credentials and private source information. "
            + "Use local Git/file tools and retained source context.";

    private OutgoingPrivacy() {}
}
