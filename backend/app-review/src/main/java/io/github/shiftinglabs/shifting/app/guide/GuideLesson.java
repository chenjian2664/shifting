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
package io.github.shiftinglabs.shifting.app.guide;

import com.google.common.collect.ImmutableList;
import com.google.common.collect.ImmutableMap;
import io.github.shiftinglabs.shifting.app.guide.GuideScene.Cue;
import lombok.Builder;

import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import java.util.stream.Stream;

import static com.google.common.base.Preconditions.checkArgument;
import static com.google.common.collect.ImmutableList.toImmutableList;
import static io.github.shiftinglabs.shifting.core.domain.Checks.checkOptionalSha;
import static io.github.shiftinglabs.shifting.core.domain.Checks.checkSha;
import static io.github.shiftinglabs.shifting.core.domain.Checks.checkText;
import static java.util.Objects.requireNonNull;

/**
 * Private lesson for one immutable revision. A detour belongs to the question that opened it.
 *
 * @param earlier what the user kept from the guide of an earlier revision, offered to them again and never sent to the agent
 */
@Builder(toBuilder = true)
public record GuideLesson(String head, Optional<String> base, String question, List<Chapter> chapters, List<GuideScene> scenes,
        List<GuideEvidence> evidence, List<String> gaps, List<Exchange> exchanges, String recall, Optional<GuideMoment> moment, List<Note> notes, Optional<Earlier> earlier,
        List<Activity> activity, List<String> changedPaths)
{
    public GuideLesson
    {
        checkSha(head, "head");
        checkOptionalSha(base, "base");
        checkText(question, "question", 240);
        chapters = ImmutableList.copyOf(chapters);
        scenes = ImmutableList.copyOf(scenes);
        evidence = ImmutableList.copyOf(evidence);
        gaps = ImmutableList.copyOf(gaps);
        exchanges = ImmutableList.copyOf(exchanges);
        notes = ImmutableList.copyOf(notes);
        requireNonNull(recall, "recall is null");
        requireNonNull(moment, "moment is null");
        requireNonNull(earlier, "earlier is null");
        // Lessons saved before the activity log still contain the user's private notes and answers.
        activity = activity == null ? ImmutableList.of() : ImmutableList.copyOf(activity);
        changedPaths = changedPaths == null ? ImmutableList.of() : ImmutableList.copyOf(changedPaths);
    }

    GuideScene locate(GuideMoment anchor)
    {
        GuideScene scene = Stream.concat(scenes.stream(), exchanges.stream().flatMap(exchange -> exchange.scene().stream()))
                .filter(candidate -> candidate.key().equals(anchor.scene()))
                .findFirst().orElseThrow(() -> new IllegalArgumentException("Unknown scene"));
        Cue cue = scene.cue(anchor.cue());
        anchor.material().ifPresent(state -> material(scene, state.id()));
        anchor.exerciseStep().ifPresent(step -> {
            GuideScene.Workshop exercise = scene.workshop().orElseThrow(() -> new IllegalArgumentException("No coding exercise in this scene"));
            checkArgument(exercise.reference(step).equals(anchor.source().orElseThrow()), "Wrong reference for this exercise step");
        });
        anchor.selected().ifPresent(id -> scene.checkElement(cue, id));
        anchor.choice().ifPresent(id -> checkArgument(cue.predict().stream().flatMap(p -> p.choices().stream()).anyMatch(choice -> choice.id().equals(id)), "Unknown choice"));
        anchor.source().ifPresent(id -> {
            GuideEvidence source = evidence.stream().filter(item -> item.id().equals(id)).findFirst().orElseThrow(() -> new IllegalArgumentException("Unknown source"));
            anchor.line().ifPresent(line -> checkArgument(line >= source.startLine() && line <= source.endLine(), "Line outside selected evidence"));
        });
        return scene;
    }

    GuideMaterial material(GuideScene scene, String id)
    {
        return (id.equals("original") ? scene.material() : exchanges.stream()
                .filter(item -> item.id().equals(id) && item.moment().scene().equals(scene.key()))
                .findFirst().flatMap(Exchange::material))
                .orElseThrow(() -> new IllegalArgumentException("Unknown material version for this topic"));
    }

    GuideLesson remember(String text, Optional<GuideMoment> position, Optional<List<Note>> updatedNotes, Optional<String> interaction)
    {
        checkArgument(text != null && text.length() <= 8000, "Recall must be at most 8000 characters");
        position.ifPresent(this::locate);
        updatedNotes.ifPresent(items -> {
            checkArgument(items.size() <= 500, "A guide can hold up to 500 notes");
            items.forEach(note -> locate(note.moment()));
        });
        GuideLesson lesson = toBuilder().recall(text).moment(position.or(() -> moment)).notes(updatedNotes.orElse(notes)).build();
        if (!text.equals(recall)) {
            lesson = lesson.log("recall", text.isBlank() ? "Cleared Recall" : "Saved Recall", lesson.moment(), Optional.empty());
        }
        if (!lesson.notes().equals(notes)) {
            lesson = lesson.log("notes", "Updated private notes", lesson.moment(), Optional.empty());
        }
        if (interaction.isPresent()) {
            GuideMoment anchor = position.orElseThrow(() -> new IllegalArgumentException("Select a moment in the lesson"));
            String kind = interaction.orElseThrow();
            String label = switch (kind) {
                case "viewed" -> "Read";
                case "practice" -> "Tried a prediction";
                case "experiment" -> "Changed the example";
                case "source" -> "Opened evidence";
                case "helpful" -> "Helpful";
                case "unclear" -> "Still unclear";
                case "error" -> "Flagged an error";
                case "complete" -> "Finished";
                default -> throw new IllegalArgumentException("Unknown learning activity");
            };
            lesson = lesson.log(kind, label + " · " + locate(anchor).title(), position, Optional.empty());
        }
        return lesson;
    }

    /** Starts with what the user kept in the guide before this one, or with what that one had been given and they have not taken up. */
    GuideLesson after(GuideLesson previous)
    {
        Optional<Earlier> kept = previous.recall().isBlank() && previous.notes().isEmpty() ? previous.earlier()
                : Optional.of(new Earlier(previous.head(), previous.recall(), previous.notes().stream().map(Note::text).collect(toImmutableList())));
        return toBuilder().earlier(kept).build();
    }

    GuideLesson withScene(GuideScene scene)
    {
        return toBuilder().scenes(ImmutableList.<GuideScene>builder().addAll(scenes).add(scene).build()).build();
    }

    GuideLesson withExchange(Exchange exchange)
    {
        return toBuilder().exchanges(ImmutableList.<Exchange>builder().addAll(exchanges).add(exchange).build()).moment(Optional.of(exchange.moment())).build();
    }

    GuideLesson withEvidence(List<GuideEvidence> updated)
    {
        return toBuilder().evidence(updated).build();
    }

    GuideLesson asked(GuideRequest request)
    {
        String text = request.question().orElseThrow();
        GuideMoment anchor = request.moment().orElseThrow();
        locate(anchor);
        request.thread().ifPresent(id -> checkArgument(exchanges.stream().anyMatch(exchange -> exchange.thread().equals(id)), "Unknown thread"));
        checkArgument(exchanges.stream().noneMatch(exchange -> exchange.id().equals(request.requestId().toString())), "Question already answered");
        Optional<Activity> asked = activity.stream().filter(item -> item.kind().equals("asked") && item.requestId().equals(Optional.of(request.requestId()))).findFirst();
        if (asked.isPresent()) {
            Activity previous = asked.orElseThrow();
            checkArgument(previous.text().equals(text) && previous.moment().equals(request.moment()) && previous.thread().equals(request.thread()), "Question context changed");
            return this;
        }
        return toBuilder().moment(request.moment()).build().log("asked", text, request.moment(), Optional.of(request));
    }

    GuideLesson answered(GuideRequest request)
    {
        Exchange reply = exchanges.getLast();
        GuideLesson answered = log("answered", reply.takeaway(), request.moment(), Optional.of(request));
        if (reply.material().isEmpty()) {
            return answered;
        }
        GuideMoment from = reply.moment();
        GuideMoment updated = new GuideMoment(from.scene(), from.cue(), from.progress(), Optional.empty(), Optional.empty(), Optional.empty(), from.choice(),
                Optional.empty(), Optional.of(new GuideMaterial.State(reply.id(), ImmutableMap.of())));
        GuideLesson revised = answered.log("updated", reply.material().orElseThrow().title(), Optional.of(updated), Optional.of(request));
        // A late answer must leave a learner who has moved on at their new bookmark.
        return moment.equals(request.moment()) ? revised.toBuilder().moment(Optional.of(updated)).build() : revised;
    }

    GuideLesson log(String kind, String text, Optional<GuideMoment> anchor, Optional<GuideRequest> request)
    {
        Activity entry = new Activity(Instant.now().toString(), kind, text, anchor, request.map(GuideRequest::requestId), request.flatMap(GuideRequest::thread));
        return toBuilder().activity(ImmutableList.<Activity>builder().addAll(activity).add(entry).build()).build();
    }

    public record Activity(String at, String kind, String text, Optional<GuideMoment> moment, Optional<UUID> requestId, Optional<String> thread) {}

    long questionCount()
    {
        Stream<String> submitted = activity.stream().filter(item -> item.kind().equals("asked")).map(item -> item.requestId().orElseThrow().toString());
        return Stream.concat(exchanges.stream().map(Exchange::id), submitted).distinct().count();
    }

    /** Personal annotations stay out of the teaching prompt, including when the learner continues the same thread. */
    public record Note(GuideMoment moment, String text)
    {
        public Note
        {
            requireNonNull(moment, "moment is null");
            checkText(text, "note", 3000);
        }
    }

    public record Earlier(String head, String recall, List<String> notes)
    {
        public Earlier
        {
            checkSha(head, "head");
            requireNonNull(recall, "recall is null");
            notes = ImmutableList.copyOf(notes);
        }
    }

    public record Chapter(String key, String title, Optional<String> stage, Optional<String> goal)
    {
        static final int MAX_CHAPTERS = 24;
        static final int MAX_GOAL_LENGTH = 600;
        static final List<String> STAGES = ImmutableList.of("learn", "trace", "build", "review");

        public Chapter(String key, String title)
        {
            this(key, title, Optional.empty(), Optional.empty());
        }

        public Chapter
        {
            GuideScene.identifier(key);
            checkArgument(!key.startsWith("detour-"), "Reserved chapter key");
            checkText(title, "title", 110);
            stage.ifPresent(value -> checkArgument(STAGES.contains(value), "Unknown teaching stage"));
            goal.ifPresent(value -> checkText(value, "goal", MAX_GOAL_LENGTH));
        }
    }

    public record Exchange(String id, String thread, GuideMoment moment, String question, String answer, String action,
            List<String> sources, List<String> focus, Optional<GuideScene> scene, String takeaway, Optional<GuideMaterial> material)
    {
        public Exchange
        {
            sources = ImmutableList.copyOf(sources);
            focus = ImmutableList.copyOf(focus);
            requireNonNull(material, "material is null");
        }
    }
}
