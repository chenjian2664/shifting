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
package io.github.shiftinglabs.shifting.app.items;

import io.github.shiftinglabs.shifting.core.hosting.HostingFailure;
import org.springframework.web.server.ResponseStatusException;

/** Why something could not be read, in words that are safe to show: what a service answered may hold addresses with keys in them. */
final class ItemUnavailableException
        extends RuntimeException
{
    ItemUnavailableException(String reason)
    {
        super(reason);
    }

    static void refuse(String reason)
    {
        throw new ItemUnavailableException(reason);
    }

    static String reason(RuntimeException failure)
    {
        return switch (failure) {
            case ItemUnavailableException known -> known.getMessage();
            case HostingFailure hosting -> switch (hosting.kind()) {
                case AUTHENTICATION_REQUIRED -> "sign-in ended";
                case FORBIDDEN, MISSING_OR_INACCESSIBLE -> "not found or no access";
                case RATE_LIMITED, REVISION_CONFLICT, UNAVAILABLE, INVALID_RESPONSE -> "no answer";
            };
            case ResponseStatusException status -> switch (status.getStatusCode().value()) {
                case 401 -> "sign-in ended";
                case 403, 404, 410 -> "not found or no access";
                case 413 -> "too large";
                default -> "no answer";
            };
            default -> "no answer";
        };
    }
}
