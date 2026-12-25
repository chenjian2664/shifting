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

import io.github.shiftinglabs.shifting.core.domain.UserWords;
import org.junit.jupiter.api.Test;

import java.util.function.Predicate;

import static org.assertj.core.api.Assertions.assertThat;

class TestStepRefusal
{
    @Test
    void whoeverSaysNoOrWaitRefusesIt()
    {
        assertThat("""
                No, don't mail her at all. | Actually, I changed my mind about the mail. | Sorry, no mail please. | Actually nobody should get this. | Drop the mail.
                Remove the mail. | Actually, use the mail for the demo next week. | Actually, wait with the mail until I have read it. | No, don't send it.
                Actually, don't send the mail before I say so. | Sorry, that was wrong, no mail to her. | Actually, only mail her if ben agrees.
                Cancel it, and drop the mail. | Actually, leave it. | no | Stop. | Hold on. | not yet | No need to tell her. | Never mind. | Forget the message.
                skip it | please don't | better not | no thank you | Take the mail out. | On second thought, no mail. | She knows already. | I'll tell her myself.
                Let me read it first. | Show it to me first. | Ask me before you send it. | Let ben look at it first. | only when the nightly is green | tomorrow
                Make it shorter, and let me read it. | Say 25 MB, but show me first. | I'd rather call her. | We will tell her on the phone. | Ben should decide.
                legal has to look at it | put it on ice | It's too early for that. | There's no point in telling her now. | You don't have to mail her.
                Send it to me first. | send it to ben instead | the text is wrong, don't send it | Let me change the text first. | show me the text first
                Don't send it before the text is right. | The numbers are not ready yet. | don't write to her | Say it later. | tell her tomorrow
                tell her when ben agrees | leave it as a draft | Too long. Forget it. | We say nothing for now. | that mail is history
                Tell her that it works, but not before I have read it. | wrong person
                """.strip().split("\\s*[|\\n]\\s*"))
                .allSatisfy(words -> assertThat(refuses(words, StepRefusal::isIn)).as(words).isTrue());
    }

    @Test
    void whoeverPutsTheWordingRightDoesNot()
    {
        assertThat("""
                Make it shorter. | Make the comment shorter, and don't name the limit. | Still too long. | Say 25 MB instead. | Say 25 MB in the comment instead.
                Not 10 MB, 20. | No, it's 20 MB. | Sorry, 20 MB. | It is 20 MB, not 10. | It isn't 10 MB any more, it is 20. | Don't name the limit.
                Do not say how it works. | never mention the customer | without the number | Leave out the number. | Leave the last sentence out.
                Drop the second sentence. | Remove the link. | Take the first line of the description. | No greeting, please. | no exclamation marks please
                Not so formal. | Write it in German. | Also mention that the setting is new. | Thank her for the report. | Fix the typo in it.
                That's wrong, it's 20 MB. | Call it a setting, not an option. | Say upload, not file. | Copy ben, too. | Put ben in copy. | Send it to ben as well.
                Tell her why it failed. | Say that they don't have to do anything. | Say that nobody has to change their settings.
                Say that the old limit no longer holds. | Tell her that I'll call her tomorrow. | Say it works for files under 20 MB. | Explain why it failed before.
                Tell them they can delete the workaround. | Keep the first sentence. | Don't use the word bug. | Do not add a signature.
                Can you make it a bit friendlier? | Could you say it in one sentence? | I meant 25 MB. | say nothing about the limit | Don't go into the details.
                leave the ticket number out | Make it shorter if you can. | Let it start with a question. | Let ana know that it works without a restart.
                Once this is merged, tell her it's 25 MB. | When this PR (#40) is merged, comment on DEMO-7. | When it's merged, don't forget to mention the version.
                """.strip().split("\\s*[|\\n]\\s*"))
                .allSatisfy(words -> assertThat(refuses(words, StepRefusal::isIn)).as(words).isFalse());
    }

    @Test
    void whatThisListCannotReadMayRefuseItToo()
    {
        assertThat("""
                Nein, schick das nicht. | Lass die Mail weg. | Erst wenn Ben zustimmt. | Mach sie kürzer. | Non, ne l'envoie pas. | Attends encore. | No lo envíes.
                Niet versturen. | 先别发，等我看过。 | 送らないで | 아직 보내지 마 | Не отправляй.
                """.strip().split("\\s*[|\\n]\\s*"))
                .allSatisfy(words -> assertThat(refuses(words, StepRefusal::isIn)).as(words).isTrue());
    }

    @Test
    void whatElseTheySayCountsOnlyWhereItMaySpeakOfAStep()
    {
        assertThat("No, don't send it. | Drop the mail. | Wait. | Not yet. | Don't merge before I have read the comment. | Leave her out of it.".split(" \\| "))
                .allSatisfy(words -> assertThat(refuses(words, StepRefusal::isBeside)).as(words).isTrue());
        assertThat(("Don't push yet. | Don't touch the README. | Never mind the lint warnings. | Remove the old test first. | Wait for the build. | "
                + "Don't merge it before the tests pass.").split(" \\| ")).allSatisfy(words -> assertThat(refuses(words, StepRefusal::isBeside)).as(words).isFalse());
    }

    private static boolean refuses(String words, Predicate<String> rule)
    {
        return UserWords.split(words).stream().anyMatch(rule);
    }
}
