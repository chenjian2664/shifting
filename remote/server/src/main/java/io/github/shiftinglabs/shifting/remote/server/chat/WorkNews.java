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
package io.github.shiftinglabs.shifting.remote.server.chat;

import io.github.shiftinglabs.shifting.remote.protocol.ChatFrame.Work;
import io.github.shiftinglabs.shifting.remote.protocol.ChatFrame.Work.End;
import io.github.shiftinglabs.shifting.remote.protocol.ChatFrame.Work.Kind;
import io.github.shiftinglabs.shifting.remote.protocol.ChatFrame.Work.Step;
import io.github.shiftinglabs.shifting.remote.protocol.ChatFrame.Work.What;

import java.util.Optional;

import static java.util.Objects.requireNonNull;

/** What came of work, as the phones of those it's for say it: who did what. The Mac's app says the same of what it hears itself. */
record WorkNews(String from, String text)
{
    WorkNews
    {
        requireNonNull(from, "from is null");
        requireNonNull(text, "text is null");
    }

    /** Empty while it goes on, where nothing was pushed or posted, and where that was known {@code before}. */
    static Optional<WorkNews> of(String login, Work before, Work work)
    {
        Optional<Step> came = came(work);
        return came.filter(step -> !came(before).equals(came)).map(step -> {
            String pull = work.pull().substring(work.pull().indexOf('#'));
            if (step.what() == What.POST) {
                String comments = step.count().map(count -> ": " + counted(count, "comment")).orElse("");
                return new WorkNews(login, step.verdict().map(verdict -> switch (verdict) {
                    case APPROVED -> "Approved ";
                    case CHANGES -> "Asked for changes on ";
                    case COMMENTED -> "Reviewed ";
                }).orElse("Reviewed ") + pull + comments);
            }
            String pushed = "ushed " + step.count().map(count -> counted(count, "commit")).orElse("new commits") + " to " + pull;
            return new WorkNews(login + (work.agent() ? "’s agent" : ""), work.kind() != Kind.FIX ? "P" + pushed
                    : (work.comments().size() > 1 ? "Fixed " + work.comments().size() + " comments" : "Fixed your comment") + " and p" + pushed);
        });
    }

    private static Optional<Step> came(Work work)
    {
        return work.end().filter(end -> end.how() == End.How.DONE).flatMap(ignored -> work.steps().stream()
                .filter(step -> step.what() == What.PUSH || step.what() == What.POST)
                .findFirst());
    }

    private static String counted(int count, String what)
    {
        return count + " " + what + (count == 1 ? "" : "s");
    }
}
