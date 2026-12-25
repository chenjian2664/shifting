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
package io.github.shiftinglabs.shifting.core.domain;

import com.google.common.base.Strings;

import java.util.regex.Pattern;

/**
 * Text without what no eye sees or what turns the words around. An agent writes in the user's name what the user reads before, and such characters can
 * carry something out that nobody saw, or make the words read otherwise.
 */
public final class VisibleText
{
    /** Scripts whose letters need a joiner between them, or the lack of one. */
    private static final String JOINING = "\\p{IsArabic}\\p{IsSyriac}\\p{IsNko}\\p{IsMongolian}\\p{IsDevanagari}\\p{IsBengali}\\p{IsGurmukhi}\\p{IsGujarati}\\p{IsOriya}"
            + "\\p{IsTamil}\\p{IsTelugu}\\p{IsKannada}\\p{IsMalayalam}\\p{IsSinhala}\\p{IsKhmer}";
    /** The skin tones. They are written out here because Java looks back over a whole emoji only when the look-behind has one itself. */
    private static final String TONES = "\uD83C\uDFFB-\uD83C\uDFFF";
    // Line breaks and tabs stay, the signs of Arabic numbers, and a joiner or a selector where an emoji or such a script has one. The flags of England,
    // Scotland and Wales are written in hidden letters and become black ones.
    private static final Pattern HIDDEN = Pattern.compile("[\\p{Cc}&&[^\\n\\t]]"
            + "|[\\p{Cf}&&[^\\x{200C}\\x{200D}\\x{0600}-\\x{0605}\\x{06DD}]]"
            + "|[\\x{034F}\\x{115F}\\x{1160}\\x{17B4}\\x{17B5}\\x{180B}-\\x{180F}\\x{2800}\\x{3164}\\x{FE00}-\\x{FE0D}\\x{FFA0}\\x{FFF0}-\\x{FFF8}\\x{E0000}-\\x{E0FFF}]"
            + "|(?<![" + JOINING + "])\\x{200C}|\\x{200C}(?![" + JOINING + "])"
            + "|(?<![" + JOINING + "\\p{IsExtended_Pictographic}" + TONES + "\\x{FE0F}])\\x{200D}|\\x{200D}(?![" + JOINING + "\\p{IsExtended_Pictographic}])"
            + "|(?<![\\p{IsEmoji}" + TONES + "])[\\x{FE0E}\\x{FE0F}]");

    private VisibleText() {}

    public static String visible(String text)
    {
        return HIDDEN.matcher(Strings.nullToEmpty(text)).replaceAll("");
    }
}
