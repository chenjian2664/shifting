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
package io.github.shiftinglabs.shifting.remote.server.entity;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import io.github.shiftinglabs.shifting.remote.protocol.ServerFrame.Change;
import io.github.shiftinglabs.shifting.remote.protocol.SignedPayload;
import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Index;
import jakarta.persistence.Table;
import lombok.Getter;

import java.io.IOException;

/**
 * One change of an account's book, as the device that made it signed it. Its place in the book is what counts here. The server decides nothing by what
 * it says, and only sees whether somebody goes by it.
 */
@Entity
@Table(name = "book_change", indexes = @Index(name = "ix_book_change_place", columnList = "account_id, book, number"))
@Getter
public class BookChangeEntity
{
    private static final ObjectMapper JSON = new ObjectMapper();

    @Id
    private String id;

    @Column(name = "account_id", nullable = false)
    private String accountId;

    @Column(nullable = false)
    private String book;

    @Column(nullable = false)
    private long number;

    @Column(nullable = false)
    private byte[] payload;

    @Column(nullable = false)
    private byte[] signature;

    @Column(name = "taken_at", nullable = false)
    private long takenAt;

    /** Somebody was taken off by it, or isn't paired with a computer any more: a phone that's out hears a book until the last such change. */
    @Column(nullable = false)
    private boolean goes;

    protected BookChangeEntity() {}

    public BookChangeEntity(String accountId, Change change, long takenAt)
    {
        this.id = accountId + "/" + change.book() + "/" + change.number();
        this.accountId = accountId;
        this.book = change.book().toString();
        this.number = change.number();
        this.payload = change.signed().payload().clone();
        this.signature = change.signed().signature().clone();
        this.takenAt = takenAt;
        this.goes = goes(payload);
    }

    private static boolean goes(byte[] payload)
    {
        try {
            JsonNode change = JSON.readTree(payload);
            return change.hasNonNull("takenOff") || change.hasNonNull("unpaired");
        }
        catch (IOException notJson) {
            return false;
        }
    }

    public SignedPayload signed()
    {
        return new SignedPayload(payload, signature);
    }
}
