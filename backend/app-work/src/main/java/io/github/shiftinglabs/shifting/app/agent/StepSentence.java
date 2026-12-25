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
import io.github.shiftinglabs.shifting.core.domain.PullRequestStep.Moment;
import io.github.shiftinglabs.shifting.core.domain.UserWords;

import java.util.Collection;
import java.util.List;
import java.util.Optional;
import java.util.concurrent.atomic.AtomicReference;
import java.util.function.Predicate;
import java.util.regex.MatchResult;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Stream;

import static com.google.common.collect.ImmutableList.toImmutableList;
import static java.util.stream.Collectors.joining;

/**
 * What a sentence of the user's asks to have done when their pull request opens or merges, in English and only when it is plain. It counts as a
 * whole, since a "not", an "if" or a question mark anywhere in it can turn what one part of it says. In doubt a step stays an idea, which costs
 * the user a click; one that nobody asked for would go out in their name. All sentences here are as {@link UserWords#sentences} makes them.
 */
final class StepSentence
{
    private static final String THE = "(?:this|that|the|my|our|your)";
    private static final String PULL_REQUEST = "(?:draft )?(?:pull request|pr|merge request|mr)";
    /** What the user may call the task's own pull request. A number, somebody's name or "the other one" is another. */
    private static final String OWN = "(?:(?:" + THE + " )?" + PULL_REQUEST + "|" + THE + " (?:changes?|fix|work|branch|patch|task)|this one"
            + "|(?:this|that|it)(?! (?:one|other|\\S+ (?:" + PULL_REQUEST + "|change|fix|branch))\\b))(?:'s)?";
    private static final String WE = "(?:you|i|we|you've|i've|we've|shifting)";
    private static final String ONCE = "\\b(?:when|whenever|once|after|as soon as|if) ";
    private static final String IS = "(?:(?:is|are|been|gets|got|has|have|finally|successfully|approved|reviewed|tested|and|" + WE + ") )*";
    private static final String END = "(?=[,.:;!?]|$)";
    private static final String THEN = "(?:,| and|, and)? then\\b";
    // Merging the base branch into the work, or fixing its conflicts, is done long before.
    private static final String NO_OTHER = "(?! (?:conflicts?|requests?|commits?|queue|train|with|of(?! (?:this|it)\\b))\\b"
            + "| (?:" + THE + " )?(?:main|master|develop|upstream|origin|base|target)\\b)";
    private static final Pattern MERGED = Pattern.compile(ONCE + "(?:" + OWN + " )?" + IS + "(?:merged|merges|landed|lands)\\b" + NO_OTHER
            + "|" + ONCE + "(?:[^\\s,;:]+ ){0,3}?(?:merges?|merged|merging|lands?|landed) " + OWN + "(?![\\w-])"
            + "|" + ONCE + "(?:" + WE + " )?(?:merge|merging)" + END
            + "|" + ONCE + "(?:the|this) merge (?:is (?:done|through|complete)|happens|happened)\\b"
            + "|\\b(?:on|at|after|upon) (?:(?:the|this|its) )?merge\\b" + NO_OTHER
            + "|\\b(?:(?:" + WE + " will|you'll|i'll|we'll) )?merge(?: " + OWN + "\\b[^,.;]*?)?" + THEN);
    // A draft is not open yet, so one that is ready for review is just that. Where it opens is another condition.
    private static final String READY = "(?:marked )?ready (?:for|to) review";
    private static final String NOWHERE = "(?! (?:for(?! reviews?\\b)|in|on|against)\\b)";
    private static final String OPENS = "(?:open|opens|opened|opening|create|creates|created|creating|publish|publishes|published|raise|raises|raised|submit|submits|submitted)";
    private static final String A_PULL_REQUEST = "(?:(?:a|" + THE + ") )?" + PULL_REQUEST + "\\b";
    private static final Pattern OPENED = Pattern.compile(ONCE + A_PULL_REQUEST + "(?:'s)? " + IS + "(?:" + OPENS + "|up|out|there|exists|" + READY + ")\\b" + NOWHERE
            + "|" + ONCE + "(?:this|that|it)(?:'s)? " + IS + "(?:open|opens|opened|" + READY + ")\\b" + NOWHERE
            + "|" + ONCE + "(?:(?:" + WE + "|have|has) )*" + OPENS + " " + A_PULL_REQUEST + NOWHERE
            + "|" + ONCE + "(?:there is|there's|we have|you have|it has) " + A_PULL_REQUEST
            + "|\\b" + OPENS + " " + A_PULL_REQUEST + "[^,.;]*?" + THEN);

    /** Stands where a sentence names the moment, between commas, since it ends what was said before it. */
    private static final String MOMENT = " ,§, ";
    // What stands before "and when this is merged" is for now.
    private static final Pattern NOW = Pattern.compile("^[^§]*\\b(?:and|then|but|also|so),?" + MOMENT + "(?=.*\\w\\W+\\w)");
    // Behind a moment that stands first in its clause, "and" adds a condition. Elsewhere it may as well add the next thing to do.
    private static final Pattern FIRST = Pattern.compile("(?:.*[,:;.(])? ?(?:(?:and|or|so|then|also|but|please|yes|ok|okay|now) )*");
    private static final Pattern FURTHER = Pattern.compile(" or\\b| and (?:(?:its|all|every|everything|everybody|" + THE + ")\\b|\\S+ed\\b"
            + "|\\S+ (?:is|are|has|have|gets|agrees|approves|passes|works|confirms|says)\\b)");

    private static final String KEY = "(?<![\\w-])[a-z][a-z0-9_]*-\\d+(?![\\w-])";
    private static final String ADDRESS = "(?<![^\\s,;:<>()])[^\\s@,;:<>()]+@[^\\s@,;:<>()]*\\w";
    /** Or a thread of one, by the link to it. */
    private static final String CHANNEL = "(?<!\\S)#[a-z][\\w-]*|https://[^\\s/]+\\.slack\\.com/\\S+";
    private static final Pattern THING = Pattern.compile(KEY + "|" + ADDRESS + "|" + CHANNEL);
    // What is only to be said somewhere, up to a comma or a contrast, or behind a colon. Nothing in it is asked for, so nothing in it refuses anything
    // either. The same goes for what is to be left out on the way, as in "close DEMO-7 without a comment".
    private static final String ASKING = "(?:what|how|why|which|where|who)\\b";
    private static final String SAY = "\\b(?:comment|say|tell|write|post|add|put|note|mention|explain|document|reply|answer|email|e-mail|mail|check|test|show)\\b";
    private static final Pattern ASIDE = Pattern.compile("(" + SAY + "[^,;:§]*?|" + THING + "|\\b(?:ticket|issue|thread|there|know|it)) (?:that|saying)\\b"
            + "[^,;]*?(?= but\\b|[,;]|$)|(" + SAY + "[^,;:]*|\\bknow):(?= ).*"
            + "| \\b(?:without|instead of|rather than) [^,;]*?(?= but\\b| and (?!an?\\b|any\\b|the\\b|\\w+ing\\b)|[,;.]|$)"
            + "|\\blet (?:me|us) know\\b(?! " + ASKING + ")(?: that\\b[^,;]*?(?= but\\b|[,;]|$))?");
    // Phrases with a word in them that turns nothing here.
    private static final Pattern HARMLESS = Pattern.compile("\\b(?:do not|don't|dont|never) forget\\b|\\bas soon as possible\\b|\\bat once\\b|\\bonce more\\b"
            + "|\\bafter (?:that|all)\\b|\\bdrop(?= (?:\\S+ ){0,3}an? (?:line|note|mail|message)\\b)");
    private static final Pattern CONDITION = Pattern.compile("\\b(?:if|unless|until|till|before|when|whenever|once|after|as soon as|as long as|provided|in case)\\b");
    /** A refusal, a doubt, a wait, and what the user or somebody else does, says or looks at themselves. */
    private static final Pattern TURN = Pattern.compile("\\b(?:not|never|cannot|\\w+n't|(?:do|does|did|ca|wo|is|are|was|should|would|could)nt|no|nobody|nothing|none|neither|nor"
            + "|except|hold off|leave (?:\\S+ ){1,3}?(?:alone|out|open|as (?:it|is|they))|(?:avoid|stop|skip|ignore|forget|drop|cancel) (?:\\S+ ){0,3}?(?:" + THING
            + "|comments?|emails?|e-mails?|mails?|messages?|tickets?|issues?|tasks?|follow-ups?|it|them)"
            + "|whether|maybe|perhaps|might|wonder|think|\\S+'ll|will(?! you\\b)|(?:should|shall|can|could|may|do|did) (?:i|we)"
            + "|wait(?:s|ing)?|later|tomorrow|tonight|(?:mon|tues|wednes|thurs|fri|satur|sun)day|next (?:week|month)"
            + "|(?:in|for) (?:an?|one|two|three|a few|a couple of|\\d+) (?:minutes?|hours?|days?|weeks?|months?)|(?:minutes?|hours?|days?|weeks?|months?)(?: or so)?(?= ,§)"
            + "|draft|prepare|propose|suggest|to (?:me|us)|for (?:me|us) to|my (?:ok|okay|yes|approval)"
            + "|(?:tell|remind|show|give|help|let) (?:me|us)|(?:explain|describe)(?: to (?:me|us))? " + ASKING
            + "|(?<!\\b(?:i|we|you) )(?:thinks|says|said|wrote|asks|asked|wants|suggests|suggested))(?![\\w-])");
    private static final Pattern QUESTION = Pattern.compile("\\?(?=[\\s)\\]'\"]|$)");
    private static final Pattern REQUEST = Pattern.compile("\\b(?:can|could|would|will) you[ ,§]+(?:(?:please|also|then|just|now)[ ,§]+)*(?:comment|write|post|add|leave"
            + "|mention|reply|link|update|close|resolve|set|move|mark|put|make|create|open|file|raise|email|e-mail|mail|send|drop|inform|notify|ping|(?:tell|let)(?! (?:me|us)\\b)"
            + "|start|begin|continue|go on|carry on|kick off|work|pick up|do|fix|implement|build|run"
            + "|change|shorten|rewrite|reword|rephrase|replace|correct|edit|adjust|translate|trim|cut|tweak)\\b");

    // "Don't log the email" is about something else, so a "don't" counts only with what a step does.
    private static final String NOT = "(?:\\bnot|\\bnever|n't|\\bdont) ";
    private static final Pattern TAKES_BACK = Pattern.compile("\\b(?:drop|cancel|skip|forget|scrap|withdraw|undo|remove|delete|stop|instead"
            + "|leave (?:\\S+ ){1,3}?(?:alone|out|open)|(?:keep|stays?) (?:\\S+ ){0,3}?open"
            + "|no (?:comments?|emails?|e-mails?|mails?|messages?|tickets?|issues?|tasks?|follow-ups?|need)|change|rewrite|reword|rephrase|replace"
            + "|shorten|shorter|longer|make (?:it|that|this|the))\\b|" + NOT
            + "(?:\\S+ )??(?:comment|write|say|tell|post|answer|reply|email|e-mail|mail|send|create|open|file|start|begin|do|close|resolve|set|move|mark)\\b");
    /**
     * That the user wants to be asked, or to see it, before it goes out. "Ask me if something is unclear" is about the work, and so is "I want to see the
     * limit in the settings".
     */
    private static final String ASKS_FIRST = "\\b(?:(?:ask|consult|check (?:back )?with|confirm (?:(?:it|this|that) )?with|clear (?:it|this|that) with|come back to|get back to"
            + "|wait for) (?:me|us)\\b(?! (?:if|when|whenever|in case|about|for|anything)\\b(?!.*\\b(?:send|post|comment|close|goes? out|message|text|words|e-?mail)\\b))"
            + "|run (?:\\S+ ){1,3}?(?:by|past) (?:me|us)\\b"
            + "|(?:(?:i|we)(?:'d| would)? (?:(?:still|just|first|really|also) )*(?:(?:want|need|like|love|prefer|have|wish) to|must|should|will)|(?:i|we)'ll) (?:\\S+ )??"
            + "(?:read|see|check|look|review|approve|confirm|decide|go over)\\b"
            + "(?!.*\\b(?:diff|code|changes?|results?|tests?)\\b)(?=.*\\b(?:first|before|it|them|that|text|words?|wording|messages?|comments?|e-?mails?|mails?|draft)\\b)"
            + "|show (?:it|them|that|this) to (?:me|us)\\b|(?:show|send|give) (?:me|us)\\b.*\\b(?:first|before|text|words?|wording|message|comment|e-?mail|mail|draft)\\b"
            + "|let (?:me|us) (?:see|check|read|look|review|approve|confirm|decide)\\b"
            + "|(?:my|our) (?:ok|okay|yes|approval|go-?ahead|go ahead|sign-?off|permission)\\b"
            + "|before you (?:send|post|comment|close|tell|e-?mail|mail|write|create|set)"
            + "(?: (?:it|them|that|this|any|anything|something|a|(?:the|any) (?:\\S+ )?(?:text|message|comment|e-?mail|mail|ticket|issue))\\b| (?:on|to|in)\\b|[.!]?$)"
            + "|before (?:it|that|this|they|anything) (?:(?:goes?|gets?) out|(?:is|are|gets?) (?:sent|posted|closed|published))\\b)";
    /** How a sentence may begin before it says anything: with a label such as "Important:", a contrast or a please. */
    private static final String LEAD = "^\\W*(?:\\p{L}[\\p{L} .'-]{0,30}: ?)?"
            + "(?:(?:but|and|or|so|then|also|please|actually|however|though|although|well|oh|ok|okay|yes|hm+|sorry|just|yet|still)\\b\\W*)*";
    private static final String DAY = "(?:today|tonight|tomorrow|later|(?:mon|tues|wednes|thurs|fri|satur|sun)day|next (?:week|month)|\\d{1,2}(?::\\d{2}(?: ?[ap]m)?| ?[ap]m)"
            + "|noon|midnight|the (?:release|deploy|demo|weekend))\\b";
    /** What is no sentence of its own but holds the one before it back, or says when: "only if ben agrees", "not before monday", "once cleo is back". */
    private static final String FRAGMENT = LEAD + "(?:(?:only (?:if|when|after|once|with|then|on|at|from|by)|unless|until|till|wait|forget it|scratch that|nope|nah"
            + "|hold (?:on|off|it|that|this|back|them|the (?:message|comment|e-?mail|mail|ticket|step))"
            + "|not (?:yet|now|before|until|till|today|tomorrow|without|unless|if|when)"
            + "|(?:let's|let us|better|rather|maybe|perhaps) (?:not|wait|hold|skip|ask|check|later|only|after|when|if))\\b"
            + "|no(?=[,.!]|$| wait\\b)|stop(?=[,.!]|$)|never ?mind(?=[,.!]|$| (?:it|that|this|the (?:comment|message|e-?mail|mail|ticket))\\b)|not sure(?=[,.!]|$| yet\\b)"
            + "|(?:if|when|once|after(?! (?:that|this|all)\\b)|as soon as|as long as|provided|in case|before)\\b[^,;:]*$"
            + "|(?:(?:on|by|from|at|around) )?" + DAY + "(?! (?:i|we|you|it|this|that|they|he|she|the|an?)\\b)(?:[^,;:]|:\\d|, (?:please|though|not)\\b)*$)";
    private static final Pattern ASKS = Pattern.compile(ASKS_FIRST);
    /** What the user says before a wish about whatever goes out: that they are asked first, or never to send anything. */
    private static final Pattern RESERVES = Pattern.compile(ASKS_FIRST + "|" + LEAD
            + "(?:do not|don't|dont|never) (?:ever )?(?:comment|post|send|tell|e-?mail|mail|reply|answer|notify|message|close|resolve)\\b");
    /** What they say behind a wish can take hold of it again, as in "show me the text before you send it", "but only if ben agrees" or "no, wait". */
    private static final Pattern HOLDS_BACK = Pattern.compile(ASKS_FIRST + "|" + FRAGMENT
            + "|(?:\\bnot|\\bnever|n't|\\bdont)(?: (?:comment|post|send|tell|e-?mail|mail|reply|answer|close|resolve)\\b"
            + "| (?:do|start|create|open|set|move|mark|write|say) (?:it|that|this|them|so|the (?:ticket|issue|comment|message|e-?mail|task))\\b|\\W*$)");
    private static final Pattern KEEPS = Pattern.compile(NOT + "(?:leave|stop|skip|forget|drop|cancel|remove|delete|undo|scrap|withdraw|change|touch|edit|rewrite|replace)\\b");
    /** That the words of a message are to be put right, as in "make it shorter" or "sorry, 20 MB". */
    private static final Pattern CORRECTS = Pattern.compile("^\\W*(?:sorry|oops|correction|typo|actually|rather|i (?:meant|mean)|no,)(?![\\w-])"
            + "|\\bmake (?:it|that|this|them|the (?:\\S+ )?(?:message|comment|text|words|wording|e-?mail|mail|note)) "
            + "(?:(?:a|bit|little|much|even|more|less|way|sound|only|just) )*(?:shorter|short|briefer|brief|longer|simpler|simple|clearer|clear|friendlier|friendly|nicer"
            + "|nice|politer|polite|formal|casual|personal|direct|precise|concise|plainer|plain"
            + "|say|read|mention|(?:one|two|three) (?:lines?|sentences?|words))\\b"
            + "|\\b(?:shorten|reword|rephrase|rewrite|translate) (?:it|that|this|them)\\b");
    private static final Pattern CHANGES = Pattern.compile("\\b(?:change|rewrite|reword|rephrase|replace|shorten|fix|correct|edit|update|adjust|translate|trim|cut|tweak|make|say"
            + "|write|add|mention|put|drop|remove|use|link|include|instead)\\b");
    private static final List<String> WORDING = ImmutableList.of("text", "words", "wording");

    // Before a verb that tells what to do. In "ben can close it" somebody else does it.
    private static final String DO = "(?:^|[^\\w\\s] ?|\\b(?:and|then|also|please|just|now|so|or|let's|first|finally|next|immediately|directly|automatically|always"
            + "|(?:you|we)(?: can| could| should| must| may)?|(?:want|like|need|sure|remember|forget)(?: you)? to|(?:can|could|would|will) you) )";
    private static final Pattern COMMENT = Pattern.compile(DO + "comment\\b|\\b(?:leave|add|post|write|put|with|want|like|need) (?:(?:an?|one|another) )?(?:\\S+ )?comment\\b");
    // A sentence about how things are asks for no work: "the docs are wrong", "cleo can test it".
    private static final Pattern STATEMENT = Pattern.compile("^\\W*(?:(?:the|an?|this|that|these|those|my|our|your|its|his|her|their|all|every|i|it|he|she|they|there|everything"
            + "|everybody|somebody)\\b(?!'d like\\b| want\\b| need\\b)|(?!you\\b|we\\b)\\S+ (?:is|are|was|can|could|would|should|must|may|has|have|does)\\b)");
    private static final String THE_TICKET = "(?:(?:the|this|that|its|my|our) )?(?:jira )?(?:ticket|issue)";
    private static final Pattern TICKET = Pattern.compile("\\b(?:ticket|issue|jira)\\b");
    private static final Pattern IT = Pattern.compile("(" + KEY + ")|\\bit\\b");
    private static final Pattern NO_COMMENT = Pattern.compile("(?:,? (?:but|and))? ?\\b(?:with )?no comments?\\b(?! (?:or|nor)\\b)"
            + "|(?:,? (?:but|and))? (?:don't|do not|dont|never) (?:(?:leave|add|post|write) )?(?:(?:a|any) )?comments?(?: (?:on it|there|on the ticket))?[.!]?$");

    private StepSentence() {}

    /**
     * What sentences of the user's ask for once the moment comes.
     *
     * @param deeds what is to be done then, without what a message is to say and what is to be left out
     * @param doubt why Shifting cannot be sure that the user wants it; empty when they say it plainly
     */
    record Wish(List<String> deeds, Optional<String> doubt)
    {
        static Wish doubtful(String why)
        {
            return new Wish(ImmutableList.of(), Optional.of(why));
        }

        boolean asks(Predicate<String> deed)
        {
            return deeds.stream().anyMatch(deed);
        }
    }

    /**
     * Reads the sentences that the user's words are from. All of them have to be plain, since one can take back what stands beside it.
     *
     * @param own the number of the task's own pull request
     * @param commentless whether to pass over a wish for no comment, which says nothing against closing the ticket
     */
    static Wish read(List<String> sentences, Moment moment, Optional<Integer> own, boolean commentless)
    {
        List<String> wishes = sentences.stream().flatMap(sentence -> at(moment, sentence, own).stream())
                .map(said -> commentless ? NO_COMMENT.matcher(said).replaceAll(" ") : said).collect(toImmutableList());
        List<String> all = Stream.concat(wishes.stream(), sentences.stream().filter(sentence -> at(moment, sentence, own).isEmpty())).collect(toImmutableList());
        if (all.stream().anyMatch(StepSentence::wonders)) {
            return Wish.doubtful("the user only asks about it");
        }
        if (wishes.isEmpty()) {
            return Wish.doubtful("the user's sentence does not say in plain English that this is for when the pull request " + (moment == Moment.OPENED ? "opens" : "merges"));
        }
        // Where the moment is a part of what is only said, as in "write in the guide: when this is merged, ...", nothing is asked for.
        return all.stream().flatMap(said -> open(said).stream()).findFirst()
                .map(word -> Wish.doubtful("“" + word + "” in the user's sentence leaves open whether they want this, or when"))
                .orElseGet(() -> new Wish(wishes.stream().map(StepSentence::deeds).filter(deeds -> deeds.contains("§")).collect(toImmutableList()), Optional.empty()));
    }

    static boolean namesMoment(String sentence, Optional<Integer> own)
    {
        return at(Moment.OPENED, sentence, own).isPresent() || at(Moment.MERGED, sentence, own).isPresent();
    }

    private static boolean wonders(String sentence)
    {
        return QUESTION.matcher(sentence).find() && !REQUEST.matcher(sentence).find();
    }

    /**
     * The sentence with {@link #MOMENT} for the words that name the moment; empty when it does not name it. A condition that is tied to the moment, as
     * in "when this is merged and the nightly run is green", keeps its "when".
     */
    private static Optional<String> at(Moment moment, String sentence, Optional<Integer> own)
    {
        String said = own.map(number -> sentence.replaceAll("(?<![\\w/])[#!]" + number + "\\b", "this pr")).orElse(sentence).replaceAll("[\"“”„«»`*§]", "");
        Matcher named = (moment == Moment.OPENED ? OPENED : MERGED).matcher(said);
        return named.find() ? Optional.of(named.replaceAll(found -> goesOn(said, found) ? " when " : MOMENT).replaceAll(" +", " ")) : Optional.empty();
    }

    private static boolean goesOn(String sentence, MatchResult moment)
    {
        String behind = sentence.substring(moment.end());
        return FURTHER.matcher(behind).lookingAt() || behind.startsWith(" and ") && FIRST.matcher(sentence.substring(0, moment.start())).matches();
    }

    /** The word that leaves open whether the user wants what the sentence says, or when; empty when it is plain. */
    private static Optional<String> open(String said)
    {
        String plain = HARMLESS.matcher(said).replaceAll(" ");
        String asked = ASIDE.matcher(plain).replaceAll("$1$2");
        return Stream.of(CONDITION.matcher(plain), TURN.matcher(asked), ASKS.matcher(asked)).filter(Matcher::find).map(Matcher::group).findFirst();
    }

    /** The sentence without what is for now, only to be said somewhere, or left out on the way. */
    private static String deeds(String said)
    {
        return ASIDE.matcher(NOW.matcher(said).replaceFirst(MOMENT)).replaceAll("$1$2");
    }

    /** Whether the sentence takes back or changes a step that goes by one of these names. */
    static boolean takesBack(String sentence, Collection<String> names)
    {
        return !wonders(sentence) && TAKES_BACK.matcher(sentence).find() && !KEEPS.matcher(sentence).find() && names.stream().anyMatch(name -> UserWords.mentions(sentence, name));
    }

    /** Whether a sentence behind the wish takes hold of a step again that goes by one of these names. */
    static boolean holdsBack(String sentence, Collection<String> names)
    {
        return HOLDS_BACK.matcher(sentence).find() || takesBack(sentence, names);
    }

    /** Whether a sentence before the wish says that the user wants to be asked first, or that nothing goes out. */
    static boolean reserves(String sentence)
    {
        return RESERVES.matcher(sentence).find();
    }

    /** Whether the user has the words of a message put right that goes by one of these names. */
    static boolean corrects(String sentence, Collection<String> names)
    {
        return !wonders(sentence) && !KEEPS.matcher(sentence).find() && (CORRECTS.matcher(sentence).find() || CHANGES.matcher(sentence).find()
                && Stream.concat(names.stream(), WORDING.stream()).anyMatch(name -> UserWords.mentions(sentence, name)));
    }

    /** Whether it names any ticket by its key. */
    static boolean namesTicket(String said)
    {
        return Pattern.compile(KEY).matcher(said).find();
    }

    /** The tickets, addresses and channels that the sentence names. */
    static List<String> things(String said)
    {
        return THING.matcher(said).results().map(MatchResult::group).collect(toImmutableList());
    }

    /**
     * Whether the sentence can mean this one: it names it, or no other of its kind, as "email cleo@demo.example" means no copy to ben@demo.example.
     *
     * @param origin whether the work came from it, so that "the ticket" is this one beside any other
     */
    static boolean means(String said, Collection<String> names, boolean origin)
    {
        return names.stream().anyMatch(name -> UserWords.mentions(said, name)) || origin && TICKET.matcher(said).find()
                || Stream.of(KEY, ADDRESS, CHANNEL).map(Pattern::compile).filter(kind -> names.stream().anyMatch(name -> kind.matcher(UserWords.normal(name)).find()))
                        .noneMatch(kind -> kind.matcher(said).find());
    }

    /** The sentence with "done" for the status that a ticket goes to, whose name may be "Won't do". */
    static String ending(String sentence, String status)
    {
        return Pattern.compile("(?<![\\w-])" + Pattern.quote(UserWords.normal(status)) + "(?![\\w-])").matcher(sentence).replaceAll("done");
    }

    /**
     * Whether it asks for the end of a ticket itself. "Move on to DEMO-9" and "put the numbers in DEMO-9" do not.
     *
     * @param names what the ticket goes by
     * @param theTicket whether "the ticket" is this one
     */
    static boolean closes(String said, Collection<String> names, boolean theTicket)
    {
        String called = Stream.concat(names.stream().map(UserWords::normal).map(Pattern::quote), theTicket ? Stream.of(THE_TICKET, "it", "(?:the|its) status") : Stream.of())
                .collect(joining("|"));
        String ticket = "(?<![\\w-])(?:the status of )?(?:" + KEY + "(?:,| and|, and) )*(?:" + called + ")(?![\\w-])(?:(?:,| and|, and) " + KEY + ")*(?:'s status| status)?";
        String done = "(?:closed|resolved|done)(?![\\w-])";
        return Pattern.compile(DO + "(?:(?:close|resolve)(?: out| off)? " + ticket
                + "|(?:set|move|mark|put|transition|change|switch|update|bring) " + ticket + " (?:(?:to|into|in|as|over|be|the) )*" + done
                + "|make sure (?:that )?" + ticket + " is " + done + ")"
                // That it is done may be all the user says of it, and that it can be asks for it.
                + "|" + ticket + " (?:can|should|shall|must|has to|needs to|to) (?:(?:be|get|go|move|then|also|now|set|moved|marked|put|to|as|into|in) )*" + done
                + "(?! (?:already|by|anyway|next|first|later|soon|after)\\b)")
                .matcher(resolved(said)).find();
    }

    /** With the ticket that was named last in place of "it". */
    private static String resolved(String said)
    {
        AtomicReference<String> last = new AtomicReference<>("it");
        return IT.matcher(said).replaceAll(found -> Optional.ofNullable(found.group(1)).map(key -> {
            last.set(key);
            return key;
        }).orElseGet(last::get));
    }

    /** Whether it asks for a comment. "Fix the comment field" does not. */
    static boolean comments(String said)
    {
        return COMMENT.matcher(said).find();
    }

    /** Whether it tells to do something, whatever that is called. */
    static boolean tells(String said)
    {
        // The first thing said after the moment, or before it when nothing comes after.
        String then = said.substring(said.indexOf('§') + 1);
        String deed = then.matches(".*\\w\\W+\\w.*") ? then : said;
        return deed.matches(".*\\w\\W+\\w.*") && !STATEMENT.matcher(deed).find();
    }
}
