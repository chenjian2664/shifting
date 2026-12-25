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

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.google.common.collect.ImmutableBiMap;
import io.github.shiftinglabs.shifting.core.domain.PullRequestStep;
import io.github.shiftinglabs.shifting.core.domain.PullRequestStep.Author;
import io.github.shiftinglabs.shifting.core.domain.PullRequestStep.Moment;
import io.github.shiftinglabs.shifting.core.domain.PullRequestStep.State;
import io.github.shiftinglabs.shifting.core.domain.StepAction;
import io.github.shiftinglabs.shifting.persistence.sqlite.converter.JsonColumns;
import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Index;
import jakarta.persistence.Table;
import lombok.Getter;

import java.time.Instant;
import java.util.Optional;

@Entity
@Table(name = "pull_request_step", indexes = {
        @Index(name = "idx_pull_request_step_pull", columnList = "pull_request"),
        @Index(name = "idx_pull_request_step_task", columnList = "task_id"),
        @Index(name = "idx_pull_request_step_state", columnList = "state")})
public class PullRequestStepEntity
        extends AssignedIdEntity<String>
{
    private static final ObjectMapper MAPPER = JsonColumns.mapper();
    private static final ImmutableBiMap<String, Class<? extends StepAction>> KINDS = ImmutableBiMap.of(
            "SLACK", StepAction.SlackMessage.class,
            "TICKET_COMMENT", StepAction.TicketComment.class,
            "NEW_TICKET", StepAction.NewTicket.class,
            "EMAIL", StepAction.Email.class,
            "TASK", StepAction.NextTask.class);

    @Id
    @Getter(onMethod_ = @Override)
    private String id;

    @Column(name = "workspace_id", nullable = false)
    private String workspaceId;

    @Column(name = "pull_request")
    private String pullRequest;

    @Column(name = "task_id")
    private String taskId;

    @Column(name = "turn_id")
    private String turnId;

    // Text rather than enum columns, whose checks would refuse what a later version adds.
    @Column(nullable = false)
    private String moment;

    @Column(nullable = false)
    private String kind;

    @Column(nullable = false, columnDefinition = "TEXT")
    private String action;

    @Column(nullable = false)
    private String author;

    @Column(columnDefinition = "TEXT")
    private String said;

    // Empty in a row from before it was kept.
    @Column(name = "shown_first")
    private Boolean shownFirst;

    private Instant agreed;

    @Column(nullable = false)
    private String state;

    private Instant released;

    @Column(nullable = false)
    private int attempt;

    @Column(columnDefinition = "TEXT")
    private String detail;

    @Column(columnDefinition = "TEXT")
    private String result;

    @Getter
    @Column(nullable = false)
    private long revision;

    @Column(name = "created_at", nullable = false)
    private Instant createdAt;

    @Column(name = "updated_at", nullable = false)
    private Instant updatedAt;

    protected PullRequestStepEntity() {}

    public PullRequestStepEntity(PullRequestStep step)
    {
        id = step.id();
        update(step);
    }

    public void update(PullRequestStep step)
    {
        workspaceId = step.workspaceId();
        pullRequest = step.pullRequest().orElse(null);
        taskId = step.taskId().orElse(null);
        turnId = step.turnId().orElse(null);
        moment = step.moment().name();
        kind = KINDS.inverse().get(step.action().getClass());
        action = write(step.action());
        author = step.author().name();
        said = step.said().orElse(null);
        shownFirst = step.shownFirst();
        agreed = step.agreed().orElse(null);
        state = step.state().name();
        released = step.released().orElse(null);
        attempt = step.attempt();
        detail = step.detail().orElse(null);
        result = step.result().orElse(null);
        revision = step.revision();
        createdAt = step.createdAt();
        updatedAt = step.updatedAt();
    }

    public PullRequestStep toDomain()
    {
        return new PullRequestStep(id, workspaceId, Optional.ofNullable(pullRequest), Optional.ofNullable(taskId), Optional.ofNullable(turnId), Moment.valueOf(moment),
                read(kind, action), Author.valueOf(author), Optional.ofNullable(said), Boolean.TRUE.equals(shownFirst), Optional.ofNullable(agreed), State.valueOf(state),
                Optional.ofNullable(released), attempt, Optional.ofNullable(detail), Optional.ofNullable(result), revision, createdAt, updatedAt);
    }

    private static String write(StepAction action)
    {
        try {
            return MAPPER.writeValueAsString(action);
        }
        catch (JsonProcessingException failure) {
            throw new IllegalArgumentException("Failed to serialize a step", failure);
        }
    }

    private static StepAction read(String kind, String action)
    {
        try {
            return MAPPER.readValue(action, KINDS.get(kind));
        }
        catch (JsonProcessingException failure) {
            throw new IllegalArgumentException("Failed to deserialize a step", failure);
        }
    }
}
