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

import io.github.shiftinglabs.shifting.core.hosting.HostingRepository;
import io.github.shiftinglabs.shifting.core.hosting.RepositoryVisibility;
import jakarta.persistence.CollectionTable;
import jakarta.persistence.Column;
import jakarta.persistence.ElementCollection;
import jakarta.persistence.Entity;
import jakarta.persistence.FetchType;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.Index;
import jakarta.persistence.JoinColumn;
import jakarta.persistence.ManyToOne;
import jakarta.persistence.MapKeyColumn;
import jakarta.persistence.Table;
import jakarta.persistence.UniqueConstraint;
import lombok.Getter;

import java.net.URI;
import java.time.Instant;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;

import static io.github.shiftinglabs.shifting.core.domain.Checks.checkText;
import static java.util.Objects.requireNonNull;

@Entity
@Table(name = "hosting_repositories", uniqueConstraints = @UniqueConstraint(columnNames = {"instance_id", "remote_id"}))
public class HostingRepositoryEntity
{
    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    @Getter
    private Long id;

    @ManyToOne(fetch = FetchType.LAZY, optional = false)
    @JoinColumn(name = "instance_id", nullable = false)
    private HostingInstanceEntity instance;

    @Column(name = "remote_id", nullable = false)
    private String remoteId;

    @Column(name = "full_path", nullable = false)
    private String fullPath;

    @Column(name = "web_url", nullable = false)
    private String webUrl;

    @Column(name = "http_clone_url", nullable = false)
    private String httpCloneUrl;

    @Column(name = "ssh_clone_url")
    private String sshCloneUrl;

    @Column(name = "default_branch")
    private String defaultBranch;

    @Column(name = "visibility")
    private String visibility;

    /** The paths it had before, in lower case, each with when it was first read with another one. */
    @ElementCollection
    @CollectionTable(name = "hosting_repository_former_paths", joinColumns = @JoinColumn(name = "repository_id"), indexes = @Index(columnList = "full_path"))
    @MapKeyColumn(name = "full_path")
    @Column(name = "until", nullable = false)
    private Map<String, Instant> formerPaths = new HashMap<>();

    protected HostingRepositoryEntity() {}

    public HostingRepositoryEntity(HostingInstanceEntity instance, String remoteId)
    {
        this.instance = requireNonNull(instance, "instance is null");
        this.remoteId = checkText(remoteId, "remoteId");
    }

    public void update(String fullPath, URI webUrl, URI httpCloneUrl, Optional<String> sshCloneUrl, Optional<String> defaultBranch,
            RepositoryVisibility visibility)
    {
        if (this.fullPath != null && !this.fullPath.equalsIgnoreCase(fullPath)) {
            formerPaths.put(this.fullPath.toLowerCase(Locale.ROOT), Instant.now());
        }
        this.fullPath = checkText(fullPath, "fullPath");
        this.webUrl = requireNonNull(webUrl, "webUrl is null").toASCIIString();
        this.httpCloneUrl = requireNonNull(httpCloneUrl, "httpCloneUrl is null").toASCIIString();
        this.sshCloneUrl = requireNonNull(sshCloneUrl, "sshCloneUrl is null").orElse(null);
        this.defaultBranch = requireNonNull(defaultBranch, "defaultBranch is null").orElse(null);
        this.visibility = visibility.name();
    }

    /** Keeps a path that it had at a time nobody knows. */
    public void calledBefore(String path)
    {
        if (!path.equalsIgnoreCase(fullPath)) {
            formerPaths.putIfAbsent(path.toLowerCase(Locale.ROOT), Instant.EPOCH);
        }
    }

    public RepositoryVisibility visibility()
    {
        return visibility == null ? RepositoryVisibility.UNKNOWN : RepositoryVisibility.valueOf(visibility);
    }

    public HostingRepository toDomain()
    {
        return new HostingRepository(id, instance.getId(), remoteId, fullPath, URI.create(webUrl), URI.create(httpCloneUrl),
                Optional.ofNullable(sshCloneUrl), Optional.ofNullable(defaultBranch));
    }
}
