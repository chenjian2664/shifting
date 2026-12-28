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
package io.github.shiftinglabs.shifting.remote.server.chat.entity;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.DeserializationFeature;
import com.fasterxml.jackson.databind.ObjectMapper;
import io.github.shiftinglabs.shifting.remote.protocol.ChatFrame.Work;
import io.github.shiftinglabs.shifting.support.JsonContracts;
import jakarta.persistence.AttributeConverter;

import java.io.UncheckedIOException;

/** Work as its message keeps it: in one piece, as devices say it. */
public class WorkConverter
        implements AttributeConverter<Work, String>
{
    static final int MOST = 4_000;
    /** A server set back to an earlier version passes over what it doesn't know. */
    private static final ObjectMapper MAPPER = JsonContracts.mapper().disable(DeserializationFeature.FAIL_ON_UNKNOWN_PROPERTIES);

    @Override
    public String convertToDatabaseColumn(Work work)
    {
        try {
            return work == null ? null : MAPPER.writeValueAsString(work);
        }
        catch (JsonProcessingException failed) {
            throw new UncheckedIOException(failed);
        }
    }

    @Override
    public Work convertToEntityAttribute(String json)
    {
        try {
            return json == null ? null : MAPPER.readValue(json, Work.class);
        }
        catch (JsonProcessingException failed) {
            throw new UncheckedIOException(failed);
        }
    }
}
