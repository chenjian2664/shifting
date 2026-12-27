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

import com.google.common.collect.ImmutableSet;

import java.util.Locale;
import java.util.Set;
import java.util.regex.Pattern;

/** The mail services where anybody can have an address. Twin of {@code senderSite} in the Google plugin's contracts. */
final class PublicMail
{
    // ponytail: the big ones by name; on a smaller one two strangers still look like colleagues.
    private static final Set<String> SERVICES = ImmutableSet.of("gmail.com", "googlemail.com", "icloud.com", "me.com", "mac.com", "aol.com", "msn.com", "ymail.com", "proton.me",
            "protonmail.com", "pm.me", "mail.com", "zoho.com", "fastmail.com", "hey.com", "tutanota.com", "mail.ru", "qq.com", "foxmail.com", "163.com", "126.com", "yeah.net",
            "sina.com", "naver.com", "hanmail.net");
    private static final Pattern ABROAD = Pattern.compile("(yahoo|hotmail|outlook|live|gmx|yandex)\\.(com?\\.)?[a-z]{2,3}");

    private PublicMail() {}

    static boolean has(String domain)
    {
        String service = domain.toLowerCase(Locale.ROOT);
        return SERVICES.contains(service) || ABROAD.matcher(service).matches();
    }
}
