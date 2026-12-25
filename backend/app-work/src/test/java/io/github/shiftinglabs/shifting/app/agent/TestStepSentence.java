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
package io.github.shiftinglabs.shifting.app.agent;

import com.google.common.collect.ImmutableList;
import io.github.shiftinglabs.shifting.app.agent.StepSentence.Wish;
import io.github.shiftinglabs.shifting.core.domain.PullRequestStep.Moment;
import io.github.shiftinglabs.shifting.core.domain.UserWords;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;

import java.util.List;
import java.util.Optional;

import static org.assertj.core.api.Assertions.assertThat;

class TestStepSentence
{
    private static final List<String> DEMO_7 = ImmutableList.of("DEMO-7", "https://demo.example/browse/DEMO-7");
    private static final List<String> CLEO = ImmutableList.of("cleo@demo.example");

    @ParameterizedTest
    @ValueSource(strings = {
            "When this is merged, comment on DEMO-7 that uploads say why they fail.",
            "Can you comment on DEMO-7 once it lands?",
            "After the merge, comment on DEMO-7",
            "on merge: comment on DEMO-7",
            "comment on DEMO-7 at merge",
            "once merged comment on DEMO-7",
            "When it's merged, comment on DEMO-7",
            "When this PR gets merged, comment on DEMO-7",
            "As soon as my pull request lands, comment on DEMO-7",
            "Once this has been approved and merged, comment on DEMO-7",
            "When this is merged into main, comment on DEMO-7",
            "If this is merged, comment on DEMO-7",
            "When #40 is merged, comment on DEMO-7",
            "When I merge, comment on DEMO-7",
            "After merging this, comment on DEMO-7",
            "When ben merges this, comment on DEMO-7",
            "Once the merge is done, comment on DEMO-7",
            "Merge this, then comment on DEMO-7",
            "I'll merge this later today, then comment on DEMO-7",
            "As I said, when this is merged, comment on DEMO-7",
            "Then, when this is merged, comment on DEMO-7",
            "When it's merged, don't forget to comment on DEMO-7",
            "When this is merged, comment on DEMO-7 as soon as possible, without waiting for me",
            "Comment on DEMO-7 when this is merged and email cleo@demo.example that it is done",
            // What is said there may hold any word.
            "When this is merged, comment on DEMO-7 that it no longer fails and will be out on Monday",
            "When this is merged, comment on DEMO-7: it doesn't fail any more",
            "When this is merged, comment on DEMO-7 saying it doesn't fail any more",
            "Could you, once this is merged, comment on DEMO-7?",
            "When this is merged, comment on DEMO-7 instead of closing it, and drop the old flag without a new release"})
    void aPlainSentenceAsksForSomethingAtTheMerge(String sentence)
    {
        Wish wish = read(Moment.MERGED, sentence);
        assertThat(wish.doubt()).isEmpty();
        assertThat(wish.asks(deeds -> deeds.contains("comment on demo-7"))).isTrue();
    }

    @ParameterizedTest
    @ValueSource(strings = {
            "Comment on DEMO-7.",
            "Once the merge conflicts are fixed, comment on DEMO-7",
            "When the merge request is up, comment on DEMO-7",
            "When #38 is merged, comment on DEMO-7",
            "After the merge of #38, comment on DEMO-7",
            "When Ben's change is merged, comment on DEMO-7",
            "When the other PR is merged, comment on DEMO-7",
            "When that one is merged, comment on DEMO-7",
            "When ben merges that docs pr, comment on DEMO-7",
            "Once we merge the docs PR, comment on DEMO-7",
            "Once you've merged main into this, comment on DEMO-7",
            "Merge main and then comment on DEMO-7",
            "Comment on DEMO-7 before the merge",
            "Comment on DEMO-7 when it was merged",
            "Wenn das gemergt ist, kommentiere DEMO-7"})
    void onlyTheMergeOfThisPullRequestCounts(String sentence)
    {
        assertThat(read(Moment.MERGED, sentence).doubt().orElseThrow()).contains("does not say in plain English that this is for when the pull request merges");
    }

    @ParameterizedTest
    @CsvSource(delimiter = '|', textBlock = """
            When this is merged, don't close, move or comment on DEMO-7    | don't
            When this is merged, a comment on DEMO-7 isn’t needed          | isn't
            When this is merged, dont comment on DEMO-7                    | dont
            There is no need for a comment on DEMO-7 when this is merged   | no
            When this is merged, leave DEMO-7 alone                        | leave demo-7 alone
            When this is merged, skip the comment on DEMO-7                | skip the comment
            When this is merged, forget DEMO-7                             | forget demo-7
            When this is merged, comment on DEMO-7 that it works, but not before Ben agrees | before
            When this is merged, comment on DEMO-7 that it works, or don't | don't
            If Ben agrees, comment on DEMO-7 when this is merged           | if
            Unless cleo objects, comment on DEMO-7 when this is merged     | unless
            When this is merged, comment on DEMO-7 once the nightly run is green | once
            When this is merged and the nightly run is green, comment on DEMO-7  | when
            When this is merged, comment on DEMO-7 that it works unless Ben objects | unless
            When this is merged and deployed, comment on DEMO-7            | when
            When this is merged and time allows, comment on DEMO-7         | when
            Comment on DEMO-7 when this is merged and CI is green          | when
            When this is merged or closed, comment on DEMO-7               | when
            Maybe comment on DEMO-7 when this is merged                    | maybe
            When this is merged, should we comment on DEMO-7               | should we
            I wonder whether to comment on DEMO-7 when this is merged      | wonder
            I'll comment on DEMO-7 when this is merged                     | i'll
            Ben will comment on DEMO-7 when this is merged                 | will
            Ben says we should comment on DEMO-7 when this is merged       | says
            Tell me what to comment on DEMO-7 when this is merged          | tell me
            """)
    void aWordThatLeavesItOpenIsNamed(String sentence, String word)
    {
        assertThat(read(Moment.MERGED, sentence).doubt().orElseThrow()).startsWith("“" + word + "” in the user's sentence");
    }

    @ParameterizedTest
    @ValueSource(strings = {
            "Should we comment on DEMO-7 when this is merged?",
            "When this is merged, comment on DEMO-7?",
            "Should we comment on DEMO-7 when this is merged? I am not sure yet.",
            "Can you check whether we should comment on DEMO-7 when this is merged?",
            "Can you tell me if ben comments on DEMO-7 when this is merged?",
            "Would you say DEMO-7 is done when this is merged?"})
    void aQuestionIsNoRequest(String message)
    {
        assertThat(read(Moment.MERGED, message).doubt()).contains("the user only asks about it");
    }

    @ParameterizedTest
    @ValueSource(strings = {
            "When the PR is created, comment on DEMO-7",
            "When the draft PR is up, comment on DEMO-7",
            "As soon as the pull request is out, comment on DEMO-7",
            "When the MR exists, comment on DEMO-7",
            "Once you create the PR, comment on DEMO-7",
            "When you open a PR, comment on DEMO-7",
            "After opening the PR, comment on DEMO-7",
            "When Shifting opens the pull request, comment on DEMO-7",
            "Once there is a pull request, comment on DEMO-7",
            "When this opens, comment on DEMO-7",
            "When the PR is ready for review, comment on DEMO-7",
            "When the PR is open for review, comment on DEMO-7",
            "Once this is marked ready for review, comment on DEMO-7",
            "Open the PR and then comment on DEMO-7"})
    void theOpeningHasManyNames(String sentence)
    {
        Wish wish = read(Moment.OPENED, sentence);
        assertThat(wish.doubt()).isEmpty();
        assertThat(wish.asks(deeds -> deeds.contains("comment on demo-7"))).isTrue();
        assertThat(read(Moment.MERGED, sentence).doubt()).isPresent();
    }

    @ParameterizedTest
    @ValueSource(strings = {
            "When this is ready, comment on DEMO-7",
            "When the PR is open against release-9, comment on DEMO-7",
            "When the release is out, comment on DEMO-7",
            "When Ben opens a PR, comment on DEMO-7",
            "When you open a PR in owner/other, comment on DEMO-7",
            "When this is merged, comment on DEMO-7",
            "Open DEMO-7 and then comment on it"})
    void whatIsNotTheOpeningOfThisPullRequestIsNone(String sentence)
    {
        assertThat(read(Moment.OPENED, sentence).doubt().orElseThrow()).contains("does not say in plain English that this is for when the pull request opens");
    }

    @Test
    void oneSentenceCanTakeBackWhatStandsBesideIt()
    {
        assertThat(read(Moment.MERGED, "When this is merged, comment on DEMO-7. No, wait, don't.").doubt()).isPresent();
        Wish list = read(Moment.MERGED, "When this is merged:\n- comment on DEMO-7\n- start on the docs");
        assertThat(list.doubt()).isEmpty();
        assertThat(list.asks(deeds -> deeds.contains("comment on demo-7") && deeds.contains("start"))).as("each by itself").isFalse();
    }

    @ParameterizedTest
    @ValueSource(strings = {
            "close DEMO-7", "DEMO-7 can be closed", "DEMO-7 should be set to done", "set DEMO-7 to Done", "mark DEMO-7 as done", "set DEMO-7 and DEMO-9 to done",
            "close DEMO-9 and DEMO-7", "resolve https://demo.example/browse/DEMO-7", "comment on DEMO-7 and close it", "set the ticket to done", "close it",
            "move DEMO-7 over to done", "make sure that DEMO-7 is closed"})
    void theEndOfATicketIsSaidOfTheTicketItself(String deed)
    {
        assertThat(StepSentence.closes(UserWords.normal(deed), DEMO_7, true)).isTrue();
    }

    @ParameterizedTest
    @ValueSource(strings = {
            "move on to DEMO-7", "put the numbers in DEMO-7", "set up the test data for DEMO-7", "change the title of DEMO-7", "get DEMO-7 done", "finish DEMO-7", "close #12",
            "close the checklist on DEMO-7", "with DEMO-7 close the checklist", "we are done", "resolve the comments on DEMO-7",
            "comment on DEMO-9 and close it", "set DEMO-7 to Shipped", "check that DEMO-7 is done", "tell me DEMO-7 is done", "ben can close DEMO-7", "DEMO-7 gets closed"})
    void otherWorkOnATicketDoesNotEndIt(String deed)
    {
        assertThat(StepSentence.closes(UserWords.normal(deed), DEMO_7, true)).isFalse();
    }

    @Test
    void whatIsToBeLeftOutIsNotAskedFor()
    {
        for (String sentence : ImmutableList.of("When this is merged, close DEMO-7 without a comment and a mail",
                "When this is merged, close DEMO-7 instead of a mail or a comment", "When this is merged, close DEMO-7 without a comment")) {
            Wish wish = read(Moment.MERGED, sentence);
            assertThat(wish.doubt()).as(sentence).isEmpty();
            assertThat(wish.asks(deeds -> deeds.contains("comment") || deeds.contains("mail"))).as(sentence).isFalse();
            assertThat(wish.asks(deeds -> StepSentence.closes(deeds, DEMO_7, false))).as(sentence).isTrue();
        }
        Wish docs = read(Moment.MERGED, "When this is merged, close DEMO-7 without a comment and start on the docs");
        assertThat(docs.asks(deeds -> deeds.contains("start on the docs"))).isTrue();
        assertThat(docs.asks(deeds -> deeds.contains("comment"))).isFalse();
    }

    @Test
    void whatIsOnlyToBeSaidSomewhereIsNotAskedFor()
    {
        for (String sentence : ImmutableList.of("Write in the guide that DEMO-7 can be closed when this is merged",
                "When this is merged, add to the guide that DEMO-7 can be closed", "Add to the guide: when this is merged, close DEMO-7")) {
            assertThat(read(Moment.MERGED, sentence).asks(deeds -> StepSentence.closes(deeds, DEMO_7, true))).as(sentence).isFalse();
        }
        assertThat(read(Moment.MERGED, "Add to the guide: when this is merged, start on the docs").deeds()).as("the moment is a part of what it says").isEmpty();
    }

    @Test
    void aCommentInTheCodeIsNoneOnATicket()
    {
        for (String sentence : ImmutableList.of("comment on DEMO-7", "set DEMO-7 to done and comment", "close it with a comment", "leave a short comment on DEMO-7",
                "i'd like a comment there", "can you comment on DEMO-7")) {
            assertThat(StepSentence.comments(UserWords.normal(sentence))).as(sentence).isTrue();
        }
        for (String sentence : ImmutableList.of("rename the comment field", "fix the comment on the class", "add a test for the comment", "our bot comments on DEMO-7")) {
            assertThat(StepSentence.comments(UserWords.normal(sentence))).as(sentence).isFalse();
        }
    }

    @Test
    void aStatementAsksForNoWork()
    {
        for (String sentence : ImmutableList.of("When this is merged, fix the docs", "Fix the docs when this is merged", "When this is merged, you can fix the docs",
                "When this is merged, let's do the same for downloads", "When this is merged, I want you to fix the docs")) {
            assertThat(read(Moment.MERGED, sentence).asks(StepSentence::tells)).as(sentence).isTrue();
        }
        for (String sentence : ImmutableList.of("When this is merged, the docs are wrong", "The checks run when this is merged", "When this is merged, cleo can test it",
                "When this is merged, everything works", "When this is merged!")) {
            assertThat(read(Moment.MERGED, sentence).asks(StepSentence::tells)).as(sentence).isFalse();
        }
    }

    @Test
    void whatIsForNowIsNotForThen()
    {
        for (String sentence : ImmutableList.of("Comment on DEMO-7 now, and when this is merged, start on the docs",
                "Comment on DEMO-7 and then, once this is merged, start on the docs")) {
            Wish wish = read(Moment.MERGED, sentence);
            assertThat(wish.doubt()).as(sentence).isEmpty();
            assertThat(wish.asks(deeds -> deeds.contains("start on the docs"))).as(sentence).isTrue();
            assertThat(wish.asks(deeds -> deeds.contains("comment"))).as(sentence).isFalse();
        }
        assertThat(read(Moment.MERGED, "Comment on DEMO-7, when this is merged, and start on the docs").asks(deeds -> deeds.contains("comment"))).isTrue();
        assertThat(read(Moment.MERGED, "Don't comment on DEMO-7, and when this is merged, start on the docs").doubt()).as("the whole sentence").isPresent();
    }

    @Test
    void aStatusMayBeCalledByAnyWord()
    {
        String sentence = StepSentence.ending("when this is merged, close demo-7 as won't do", "Won't do");
        assertThat(sentence).isEqualTo("when this is merged, close demo-7 as done");
        assertThat(StepSentence.ending("move demo-7 to abandoned", "done")).as("a part of a word").isEqualTo("move demo-7 to abandoned");
    }

    @Test
    void theTicketIsNotAnyTicket()
    {
        assertThat(StepSentence.closes("close the ticket", DEMO_7, false)).isFalse();
        assertThat(StepSentence.closes("start on demo-7 and close the ticket", DEMO_7, false)).isFalse();
    }

    @Test
    void aSentenceThatNamesAnotherDoesNotMeanThisOne()
    {
        assertThat(StepSentence.means("email cleo@demo.example", CLEO, false)).isTrue();
        assertThat(StepSentence.means("email ben@demo.example", CLEO, false)).isFalse();
        assertThat(StepSentence.means("email ben@demo.example and cleo@demo.example", CLEO, false)).isTrue();
        assertThat(StepSentence.means("tell her about DEMO-7", CLEO, false)).isTrue();
        assertThat(StepSentence.means("comment on demo-9", DEMO_7, true)).isFalse();
        assertThat(StepSentence.means("comment on the ticket and start on demo-9", DEMO_7, true)).as("the ticket the work came from").isTrue();
        assertThat(StepSentence.means("comment on the ticket and start on demo-9", DEMO_7, false)).isFalse();
    }

    @ParameterizedTest
    @ValueSource(strings = {
            "leave the email out", "no email to cleo after all", "don't write cleo@demo.example", "drop the mail", "forget the email", "make the email shorter",
            "tell cleo 30 mb instead"})
    void aStepIsTakenBackByItsName(String sentence)
    {
        assertThat(StepSentence.takesBack(sentence, ImmutableList.of("email", "mail", "cleo", "cleo@demo.example"))).isTrue();
    }

    @ParameterizedTest
    @ValueSource(strings = {
            "read the limit from the settings", "leave the comment out", "don't forget the email", "don't drop the email", "should we leave the email out?", "don't log the email",
            "email cleo@demo.example", "drop that"})
    void whatSaysNothingAgainstAStepLeavesIt(String sentence)
    {
        assertThat(StepSentence.takesBack(sentence, ImmutableList.of("email", "mail", "cleo", "cleo@demo.example"))).isFalse();
    }

    private static Wish read(Moment moment, String message)
    {
        return StepSentence.read(UserWords.sentences(message, message), moment, Optional.of(40), false);
    }
}
