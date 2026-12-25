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
package io.github.shiftinglabs.shifting.persistence.sqlite.entity;

import io.github.shiftinglabs.shifting.core.domain.WorkLink;
import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Index;
import jakarta.persistence.Table;
import lombok.Getter;

import java.time.Instant;
import java.util.Optional;

@Entity
@Table(name = "work_link", indexes = {
        @Index(name = "idx_work_link_from", columnList = "from_item"),
        @Index(name = "idx_work_link_to", columnList = "to_item")})
public class WorkLinkEntity
        extends AssignedIdEntity<String>
{
    @Id
    @Getter(onMethod_ = @Override)
    @Column(columnDefinition = "TEXT")
    private String id;

    @Column(name = "from_item", nullable = false, columnDefinition = "TEXT")
    private String fromItem;

    // Text rather than an enum column, whose check would refuse the kinds a later version adds.
    @Column(nullable = false)
    private String kind;

    @Column(name = "to_item", nullable = false, columnDefinition = "TEXT")
    private String toItem;

    @Column(name = "workspace_id", nullable = false)
    private String workspaceId;

    @Column(name = "saved_at", nullable = false)
    private Instant savedAt;

    @Column(nullable = false, columnDefinition = "TEXT")
    private String title;

    @Column(columnDefinition = "TEXT")
    private String address;

    protected WorkLinkEntity() {}

    public WorkLinkEntity(WorkLink link)
    {
        id = id(link);
        fromItem = link.from();
        kind = link.kind().name();
        toItem = link.to();
        workspaceId = link.workspaceId();
        savedAt = link.at();
        title = link.title();
        address = link.address().orElse(null);
    }

    /** The fact itself is the id, so it is saved once. */
    public static String id(WorkLink link)
    {
        return link.from() + " " + link.kind() + " " + link.to();
    }

    public void renew(Instant at)
    {
        savedAt = at;
    }

    public WorkLink toDomain()
    {
        return new WorkLink(fromItem, WorkLink.Kind.valueOf(kind), toItem, workspaceId, savedAt, title, Optional.ofNullable(address));
    }
}
