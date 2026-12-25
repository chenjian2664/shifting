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

import java.util.regex.Pattern;

/**
 * Whether the user may say not to do what is planned, or to wait with it. The agent has read what they mean, so this is for one that misread them or
 * follows a stranger's text. It goes by single words: any that denies, waits or takes away counts, unless what stands behind it is how the step is
 * worded, as in "don't name the limit". One too many costs the user a click. ponytail: people say no in more ways than a list holds, and about one in
 * twenty gets past this one; only a model of its own would tell them all.
 */
final class StepRefusal
{
    private static final String STEP = "(?:(?:e-?)?mail(?:s|ing|ed)?|messages?|comments?|tickets?|tasks?|follow-ups?|steps?|posts?|repl(?:y|ies)|slack)";
    private static final String THAT = "(?:it|that|this|her|him|them|any(?:thing|body|one)|everybody)";
    /** What a step says and how. */
    private static final String WORDING = "(?:sentences?|lines?|words?|wording|phrases?|paragraphs?|parts?|greetings?|signatures?|subject|titles?|headings?|links?|numbers?"
            + "|figures?|names?|dates?|versions?|typos?|emojis?|exclamation|quotes?|bullets?|lists?|details?|jargon|abbreviations?|text|tone|units?|german|english|formal|casual"
            + "|long|short(?:er)?|simple|polite|friendl\\w+|right|correct|how|about|twice|possible|you can|\\d+|mention|repeat|sound|translate|promise|spell|sign"
            + "|(?:say|use|write|call|start|end|be) (?:it an?|with|the|an?|like|how|so|too|that|as)(?! " + STEP + "))";
    // "Drop the last line" and "drop the ticket number", but not "drop the mail" or "drop it".
    private static final String UNLESS_WORDING = "(?!(?: (?!(?:" + STEP + "(?! (?:number|name|title|key)s?\\b)|" + THAT + "|yet|to)\\b)[^ ]+){0,3}? " + WORDING + "\\b)";
    private static final Pattern HOLDS = Pattern.compile("\\b(?:"
            // They want to wait.
            + "wait|hold|hang on|until|till|unless|yet|now$|later|tomorrow|today|(?:minute|moment|hour|day|week|month|year|morning|evening)s?|soon|early|draft|pending|postpone"
            + "|pause|park|delay|as long as|provided"
            // They give it up.
            + "|(?<!n't )(?<!dont )(?<!not )forget|cancel|undo|scrap|scratch|revert|withdraw|ignore|disable|kill|nope|nah|nobody|no one|nvm|(?:never ?|my )mind|against"
            + "|on ice|spare|needed|no,? thank(?:s| you)|(?:not|stop|no|never|better|don't|dont)$|not (?:for|to|on|by|from|in|at|so fast|ok|okay|without|necessary|wanted"
            + "|meant|send|e?mail|post|tell|" + THAT + "|(?:the |an? )?" + STEP + ")"
            + "|(?:keep|leave|skip|drop|remove|delete|take|stop|cut) " + THAT + "(?! (?:short|simple|down|in half|an?|out of the)\\b)"
            // Somebody has to see it, decides about it or knows already.
            + "|approv\\w*|permission|sure|deci\\w+|discuss|doubts?|check\\w*|see|read|look at|already|knows|informed|settled|history|by hand|really|why an?"
            + "|(?:ask|show|give|send|tell|by|(?:send|show|give|mail) [^ ]+ to) me|let(?:'s)? (?!it |the |[^ ]+ know\\b)[^ ]+"
            + "|(?:ask|talk|speak|spoke\\w*|talked)(?: to)?(?: [^ ]+)? first"
            // It belongs somewhere else.
            + "|wrong (?:person|ticket|channel|thread|place|address|one)|(?:" + THAT + "|to [^ ]+) instead|" + THAT + "(?:'s| is)? (?:off|out|back)"
            + "|call (?:her|him|them)"
            // These may put the wording right, too.
            + "|(?:i'll|i will|i do|i did|i want|i need|i'm|i(?: ha)?ve|we|my|myself|if|when|once|after|before|no(?!,)|(?:don't|dont|do not)(?! forget\\b)|doesn't|didn't"
            + "|never|won't|can't|cannot|(?:should|must|can|could|will|would|need|have|had|is|are|was)(?:n't| not)|nothing|without|stop|drop|remove|delete|skip|cut|leave|take"
            + "|strike|instead of|rather|turn|switch|(?:wants?|has|have|needs?) to)" + UNLESS_WORDING + ")(?![\\w-])");
    /** What the step is to say, up to where they go on: "say that nobody has to change it". */
    private static final Pattern TOLD = Pattern.compile("(?<!n't )(?<!not )(?<!never )(?<!to )\\b(?:says?|write|mention|explain|add|note|make (?:it )?clear"
            + "|(?:tell|ask|let) (?!me\\b|us\\b)[^ ]+(?: know)?)(?: (?:first|again|also|there|clearly))? (?:that|why|how|whether|if|what|where|it's|it is|it [^ ]+s|she|he|they|we"
            + "|you|there|nothing [^ ]+|the [^ ]+ (?:is|was|are|has))\\b.*?(?=[,;] | but | then |$)");
    /** The step's own moment holds nothing back. */
    private static final Pattern MOMENT = Pattern.compile("\\b(?:when|once|after|as soon as|if|on|at|upon)\\b(?: [^ ]+){0,4}? "
            + "(?:merge[ds]?|land(?:s|ed)|open(?:s|ed)?|in (?:main|master))\\b");
    /** Words that hardly any other language has. A sentence without one of them may say anything. */
    private static final Pattern ENGLISH = Pattern.compile("\\b(?!\\d)(?:the|it|it's|is|are|to|of|for|and|or|with|that|this|your|them|both|she|we|you|make|say|add|put|write|give"
            + "|tell|meant|address|copy|thanks?|brief|too|more|less|not|no|sorry|instead|only|just|please|sounds?|should|has|than|by|from|up|enough|first|half|mb"
            + "|" + WORDING + ")\\b");
    private static final Pattern END = Pattern.compile("[.!?;]+$");
    private static final Pattern OF_A_STEP = Pattern.compile("\\b" + STEP + "\\b");
    /** "It", or so few words that they may be about anything. */
    private static final Pattern OF_IT = Pattern.compile("\\b" + THAT + "\\b|^[^ ]+(?: [^ ]+){0,2}$");
    private static final Pattern OF_CODE = Pattern.compile("\\b(?:push|merg|commit|rebas|test|build|branch|code|file|pull request)");

    private StepRefusal() {}

    /**
     * Whether a sentence that asks to change a planned step may refuse it, as any in another language may. All sentences come as {@code UserWords} writes
     * them.
     */
    static boolean isIn(String sentence)
    {
        return holds(sentence) || !ENGLISH.matcher(sentence).find();
    }

    /** Whether another sentence beside it may, which can as well be about the code. */
    static boolean isBeside(String sentence)
    {
        return (OF_A_STEP.matcher(sentence).find() || OF_IT.matcher(sentence).find() && !OF_CODE.matcher(sentence).find()) && holds(sentence);
    }

    private static boolean holds(String sentence)
    {
        return HOLDS.matcher(TOLD.matcher(MOMENT.matcher(END.matcher(sentence).replaceFirst("")).replaceAll(" ")).replaceAll(" ").strip()).find();
    }
}
