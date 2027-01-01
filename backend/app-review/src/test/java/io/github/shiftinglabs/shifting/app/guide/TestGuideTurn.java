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
import io.github.shiftinglabs.codej.Tool;
import io.github.shiftinglabs.shifting.app.agent.TaskFile;
import io.github.shiftinglabs.shifting.app.agent.runtime.LaneAgents.Picture;
import io.github.shiftinglabs.shifting.app.context.QuestionFile;
import io.github.shiftinglabs.shifting.app.guide.GuideLesson.Exchange;
import io.github.shiftinglabs.shifting.app.guide.GuideSources.Snapshot;
import io.github.shiftinglabs.shifting.core.domain.DiffFile;
import org.junit.jupiter.api.Test;

import java.util.Collections;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import java.util.stream.IntStream;

import static com.google.common.collect.ImmutableList.toImmutableList;
import static io.github.shiftinglabs.shifting.app.guide.GuideJson.decode;
import static io.github.shiftinglabs.shifting.app.guide.GuideJson.encode;
import static java.nio.charset.StandardCharsets.UTF_8;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class TestGuideTurn
{
    private static final String HEAD = "a".repeat(40);
    private static final Optional<String> BASE = Optional.of("b".repeat(40));
    private static final Snapshot SNAPSHOT = new Snapshot("Raise the default limit", HEAD, BASE, ImmutableList.of(
            new GuideEvidence("config", "code", "settings.java", 10, 10, "return custom.orElse(20);"),
            new GuideEvidence("assertion", "test-source", "TestSettings.java", 42, 42, "assertEquals(8, configuredLimit(8));")),
            ImmutableList.of("Only part of the patch is available."));
    private static final GuideMoment PAUSED = new GuideMoment("limits", "custom", 0.72, Optional.of("override"), Optional.empty(), Optional.empty(), Optional.of("eight"));
    private static final String OPEN = """
            {
              "question":"Whose limit changes?",
              "chapters":[{"key":"limits","title":"Default or override?"},{"key":"verify","title":"What does the test check?"}],
              "scene":{"key":"limits","title":"Trace a custom value","layout":"flow",
                "nodes":[{"id":"input","role":"input","label":"Configured"},{"id":"result","role":"output","label":"Actual limit"}],
                "cues":[{"id":"custom","title":"The explicit value","caption":"An explicit value arrives.","basis":"code","sources":["config"],
                  "values":[{"node":"input","text":"8"}],"edges":[{"id":"override","from":"input","to":"result"}],
                  "focus":["override"],"travel":["override"],
                  "predict":{"question":"Which limit applies?","expected":"eight","choices":[
                    {"id":"eight","label":"8","feedback":"Right, the explicit value wins."},
                    {"id":"twenty","label":"20","feedback":"The default only fills a missing setting."}]}}]}}
            """;
    private static final String REPLAY = """
            {"answer":"The configured value bypasses the fallback.","action":"replay","sources":["config"],
             "focus":["override"],"takeaway":"A default only applies if a setting is absent."}
            """;
    private static final String DETOUR = """
            {"answer":"Think of a reservation.","action":"detour","sources":["config"],"focus":[],"takeaway":"Follow the explicit choice.",
             "scene":{"key":"limits","title":"Reserved seat","layout":"comparison",
               "nodes":[{"id":"seat","role":"output","label":"Seat"}],
               "cues":[{"id":"booked","title":"Your own seat","caption":"Keep your chosen seat.","basis":"example","sources":["config"],
                 "values":[{"node":"seat","text":"8"}],"edges":[],"focus":["seat"],"travel":[]}]}}
            """;
    private static final String VERIFY = """
            {"key":"verify","title":"The configured limit assertion","layout":"sequence",
             "nodes":[{"id":"test","role":"check","label":"Compare values"}],
             "cues":[{"id":"assert","title":"What the test expects","caption":"The test expects 8.","basis":"test-source","sources":["assertion"],
               "values":[],"edges":[],"focus":["test"],"travel":[]}]}
            """;

    @Test
    void startsOnTheFirstSceneAndExpandsOnlyTheRequestedChapter()
            throws Exception
    {
        GuideTurn first = open(SNAPSHOT);
        assertThat(first.tools()).extracting(Tool::name).containsExactlyInAnyOrder("guide_context", "guide_emit");
        assertThat(first.tools()).noneMatch(Tool::subagents);
        assertThat(first.prompt()).contains(HEAD, "Raise the default limit", "Only part of the patch", "return custom.orElse(20)");
        GuideLesson lesson = accept(first, OPEN).remember("Inspect the override", Optional.of(PAUSED), Optional.empty(), Optional.empty());
        assertThat(lesson.chapters()).extracting(GuideLesson.Chapter::key).containsExactly("limits", "verify");
        assertThat(lesson.scenes()).extracting(GuideScene::key).containsExactly("limits");
        assertThat(lesson.evidence()).isEqualTo(SNAPSHOT.evidence());
        GuideRequest teach = new GuideRequest(id(2), 1, "teach", Optional.of("verify"), Optional.empty(), Optional.empty(), Optional.empty());
        GuideTurn next = new GuideTurn(teach, SNAPSHOT, Optional.of(lesson), ImmutableList.of());
        assertThat(next.prompt()).contains("Inspect the override", "Trace a custom value", "configuredLimit(8)", "\"currentQuestion\":\"What does the test check?\"")
                .doesNotContain("Whose limit changes?");
        assertThat(emit(next, VERIFY.replace("\"verify\"", "\"another\""))).contains("requested chapter key");
        GuideLesson expanded = accept(next, VERIFY);
        assertThat(expanded.scenes()).extracting(GuideScene::key).containsExactly("limits", "verify");
        assertThat(expanded.moment()).contains(PAUSED);
        assertThat(emit(next, VERIFY)).startsWith("Already accepted");
        assertThatThrownBy(() -> new GuideTurn(teach, SNAPSHOT, Optional.of(expanded), ImmutableList.of())).hasMessageContaining("already prepared");
    }

    @Test
    void updatesTheExampleWithoutLosingAnEarlierQuestionOrMovingALaterBookmark()
            throws Exception
    {
        GuideMaterial original = new GuideMaterial("Change the limit", """
                <link rel="stylesheet" href="theme.css"><input name="limit" type="range"><output></output>
                <script>oninput = e => document.querySelector('output').textContent = e.target.value</script>
                """);
        GuideLesson initial = accept(open(SNAPSHOT), OPEN.replace("\"nodes\":", "\"material\":" + encode(original) + ",\"nodes\":"));
        GuideMoment paused = experiment("original", "8");
        GuideRequest question = question(2, "Show me twice my limit", Optional.empty(), paused);
        GuideLesson asked = initial.asked(question);
        GuideTurn ask = new GuideTurn(question, SNAPSHOT.continuing(asked), Optional.of(asked), ImmutableList.of());
        assertThat(ask.prompt()).contains("currentMaterial", "Change the limit", "\"limit\":\"8\"");
        GuideMaterial revision = new GuideMaterial("Double my limit", original.html().replace("e.target.value", "2 * e.target.value"));
        String reply = """
                {"answer":"Twice eight is sixteen.","action":"answer","sources":["config"],"focus":[],
                 "takeaway":"Double the override.","material":%s}
                """;
        assertThat(emit(ask, reply.formatted(encode(original)))).contains("Change the example");
        GuideLesson result = accept(ask, reply.formatted(encode(revision)));
        GuideLesson saved = decode(encode(result.answered(question)), GuideLesson.class);
        assertThat(saved.scenes()).isEqualTo(initial.scenes());
        assertThat(saved.exchanges().getFirst().moment()).isEqualTo(paused);
        assertThat(saved.exchanges().getFirst().material()).contains(revision);
        assertThat(saved.activity()).extracting(GuideLesson.Activity::kind).containsExactly("asked", "answered", "updated");
        assertThat(saved.moment()).isEqualTo(saved.activity().getLast().moment());
        assertThat(saved.moment().orElseThrow().material().orElseThrow().id()).isEqualTo(id(2).toString());

        GuideMoment later = experiment("original", "9");
        GuideLesson moved = result.remember("", Optional.of(later), Optional.empty(), Optional.of("experiment")).answered(question);
        assertThat(moved.moment()).contains(later);
        GuideRequest again = question(3, "How much now?", Optional.empty(), experiment(id(2).toString(), "10"));
        GuideTurn next = new GuideTurn(again, SNAPSHOT.continuing(saved), Optional.of(saved), ImmutableList.of());
        assertThat(next.prompt()).contains("Double my limit", "\"limit\":\"10\"").doesNotContain("Change the limit");
        assertThat(new GuideTurn(question(4, "Before?", Optional.empty(), paused), SNAPSHOT, Optional.of(saved), ImmutableList.of()).prompt())
                .contains("Change the limit").doesNotContain("Double my limit");
        assertThatThrownBy(() -> saved.locate(experiment(id(3).toString(), "1"))).hasMessageContaining("Unknown material version");
        assertThatThrownBy(() -> experiment("original", "x".repeat(201))).hasMessageContaining("200");
    }

    @Test
    void pinsTheSavedPageAndSuppliesItsDynamicExamplesAsBoundedContext()
            throws Exception
    {
        String html = "<p>Limits</p>" + " ".repeat(9000) + "Middle section" + " ".repeat(9000) + "<script>displayLimit()</script>";
        GuideMaterial page = new GuideMaterial("Saved page · v1", html);
        Snapshot source = new Snapshot(SNAPSHOT.title(), HEAD, BASE, SNAPSHOT.evidence(), SNAPSHOT.gaps(), ImmutableList.of(), ImmutableList.of(), Optional.of(page));
        GuideTurn turn = open(source);
        assertThat(turn.prompt()).contains("savedPage", "Saved page · v1", "displayLimit", "\"shortened\":true").doesNotContain("Middle section");
        assertThat(accept(turn, OPEN).scenes().getFirst().material()).contains(page);
    }

    @Test
    void validatesGeneratedMaterial()
    {
        String html = "<link rel=\"stylesheet\" href=\"theme.css\"><script>render()</script>";
        assertThatThrownBy(() -> new GuideMaterial("Static", html).checkGenerated()).hasMessageContaining("named input");
        assertThatThrownBy(() -> new GuideMaterial("External", html + "<input name='count'><img src='https://example.org/'>").checkGenerated())
                .hasMessageContaining("points outside");
    }

    private static GuideMoment experiment(String id, String limit)
    {
        return new GuideMoment(PAUSED.scene(), PAUSED.cue(), PAUSED.progress(), PAUSED.selected(), Optional.empty(), Optional.empty(), PAUSED.choice(),
                Optional.empty(), Optional.of(new GuideMaterial.State(id, ImmutableMap.of("limit", limit))));
    }

    @Test
    void replaysOneArrowThenBranchesWithoutSendingTheEntireDiscussion()
            throws Exception
    {
        GuideLesson lesson = accept(open(SNAPSHOT), OPEN);
        GuideTurn ask = ask(lesson, 2, "Why this arrow?", Optional.empty());
        assertThat(ask.prompt()).contains("Why this arrow?", "override", "0.72", "eight").doesNotContain("configuredLimit(8)");
        assertThat(emit(ask, REPLAY.replace("override", "missing"))).contains("Unknown selection");
        GuideLesson explained = accept(ask, REPLAY);
        Exchange answer = explained.exchanges().getFirst();
        assertThat(answer.focus()).containsExactly("override");
        assertThat(answer.moment()).isEqualTo(PAUSED);
        assertThat(answer.thread()).isEqualTo(id(2).toString());

        GuideTurn separate = ask(explained, 3, "Unrelated question", Optional.empty());
        GuideLesson another = accept(separate, REPLAY.replace("The configured value bypasses the fallback.", "Unrelated reply."));
        GuideTurn confused = ask(another, 4, "Try a smaller example", Optional.of(answer.thread()));
        assertThat(confused.prompt()).contains("Why this arrow?", "bypasses the fallback", "Try a smaller example").doesNotContain("Unrelated");
        GuideLesson branched = accept(confused, DETOUR);
        Exchange branch = branched.exchanges().getLast();
        assertThat(branch.thread()).isEqualTo(answer.thread());
        assertThat(branch.scene().orElseThrow().key()).isEqualTo("detour-" + id(4));
        assertThat(branched.scenes()).isEqualTo(lesson.scenes());
        assertThat(branched.moment()).contains(PAUSED);
        assertThat(branched.locate(PAUSED)).isEqualTo(lesson.scenes().getFirst());

        GuideLesson saved = branched.remember("Check fallback separately", Optional.empty(), Optional.empty(), Optional.empty());
        GuideTurn again = ask(saved, 5, "How does this apply here?", Optional.of(answer.thread()));
        assertThat(again.prompt()).contains("Check fallback separately", "Try a smaller example", "reservation", "Follow the explicit choice")
                .doesNotContain("Why this arrow?", "bypasses the fallback", "Unrelated");
    }

    @Test
    void searchesBeyondTheSampleAndKeepsOnlyCitedPassagesAcrossTurns()
            throws Exception
    {
        List<DiffFile> files = IntStream.range(0, 298)
                .mapToObj(index -> new DiffFile("src/Item" + index + ".java", "added", 1, 0, "@@ -0,0 +1 @@\n+return " + index + ";"))
                .collect(toImmutableList());
        Snapshot sources = GuideSources.collect("Limits", "Initial description", HEAD, BASE, files);
        GuideTurn turn = open(sources);
        assertThat(turn.prompt()).contains("Item297.java", "Initial description").doesNotContain("return 297;");
        Tool search = tool(turn, "guide_context");
        assertThat(search.call("{\"query\":\"item\",\"offset\":-1}")).contains("nonnegative");
        assertThat(search.call("{\"sources\":[\"pr\"],\"query\":\"item\"}")).contains("known sources");
        assertThat(search.call("{\"path\":\"Item293.java\",\"query\":\"return 290;\"}")).contains("\"excerpts\":[]");
        assertThat(search.call("{\"path\":\"Item293.java\",\"query\":\"return\"}")).contains("return 293;").doesNotContain("return 294;");
        assertThat(search.call("{\"path\":\"Item293.java\",\"line\":1}")).contains("return 293;");
        assertThat(search.call("{\"path\":\"Item293.java\",\"line\":5}")).contains("\"excerpts\":[]");
        assertThat(search.call("{\"query\":\"item\",\"offset\":290}")).contains("return 290;", "return 294;", "\"more\":true").doesNotContain("return 295;");
        GuideEvidence cited = sources.searchable().getLast();
        String lessonJson = OPEN.replace("\"config\"", "\"" + cited.id() + "\"");
        assertThat(emit(turn, lessonJson)).contains("Unknown or unread evidence");
        assertThat(search.call("{\"query\":\"return 297;\"}")).contains(cited.id(), "Item297.java");
        GuideLesson lesson = decode(encode(accept(turn, lessonJson)), GuideLesson.class);
        assertThat(lesson.changedPaths()).hasSize(298).contains("src/Item297.java");
        assertThat(lesson.evidence()).contains(cited).hasSize(sources.evidence().size() + 1);

        Snapshot refreshed = GuideSources.collect("Limits", "Edited description", HEAD, BASE, files.reversed()).continuing(lesson);
        GuideTurn question = new GuideTurn(question(2, "What about a nearby value?", Optional.empty(), PAUSED), refreshed, Optional.of(lesson), ImmutableList.of());
        assertThat(question.prompt()).contains("return 297;").doesNotContain("Edited description");
        assertThat(tool(question, "guide_context").call("{\"query\":\"Item297.java\"}")).contains(cited.id());
        GuideEvidence next = refreshed.searchable().get(1);
        assertThat(next.id()).isNotEqualTo(cited.id());
        assertThat(tool(question, "guide_context").call("{\"query\":\"Item296.java\"}")).contains("return 296;");
        GuideLesson answer = accept(question, REPLAY.replace("\"config\"", "\"" + next.id() + "\""));
        assertThat(answer.evidence()).contains(cited, next).hasSize(lesson.evidence().size() + 1);
        assertThatThrownBy(() -> GuideSources.collect("Limits", "", HEAD, Optional.empty(), files).continuing(lesson)).hasMessageContaining("revision changed");
    }

    @Test
    void linksEachExampleCaseToADistinctSeekableCueAndTheQuestion()
            throws Exception
    {
        String payload = OPEN.replace("\"nodes\":", """
                "takeaway":"Only missing values use a default.",
                "example":{"input":"setLimit(8)","cases":[
                  {"label":"Configured","input":"configure(limit = 8)","result":"8","why":"It was specified.","cue":"custom"},
                  {"label":"Unset","result":"20","why":"It falls back.","cue":"fallback"}]},
                "nodes":
                """).replace("\"cues\":[", """
                "cues":[{"id":"fallback","title":"When missing","caption":"Take the default.","basis":"code","sources":["config"],
                "values":[],"edges":[],"focus":["result"],"travel":[]},
                """);
        GuideLesson lesson = decode(encode(accept(open(SNAPSHOT), payload)), GuideLesson.class);
        GuideScene scene = lesson.scenes().getFirst();
        assertThat(scene.takeaway()).contains("Only missing values use a default.");
        assertThat(scene.example().orElseThrow().cases().getFirst().input()).contains("configure(limit = 8)");
        assertThat(ask(lesson, 2, "Why?", Optional.empty()).prompt()).contains("\"selectedCase\":{\"label\":\"Configured\"", "\"selectedInput\":\"configure(limit = 8)\"");
        assertThat(emit(open(SNAPSHOT), payload.replace("\"cue\":\"fallback\"", "\"cue\":\"custom\""))).contains("Duplicate example cases");
        assertThat(emit(open(SNAPSHOT), payload.replace("\"cue\":\"fallback\"", "\"cue\":\"missing\""))).contains("existing cue");
        assertThat(emit(open(SNAPSHOT), payload.replace("setLimit(8)", "x".repeat(1001)))).contains("exceeds 1000");
    }

    @Test
    void buildsInOrderFromATestAndKeepsTheExerciseInTheQuestionContext()
            throws Exception
    {
        String outline = OPEN.replace("\"key\":\"limits\",\"title\":\"Default", "\"key\":\"limits\",\"stage\":\"learn\",\"goal\":\"Trace one value\",\"title\":\"Default")
                .replace("\"key\":\"verify\"", "\"key\":\"verify\",\"stage\":\"build\",\"goal\":\"Keep the override while changing the fallback\"");
        GuideTurn start = open(SNAPSHOT);
        assertThat(start.prompt()).contains("\"canBuild\":true");
        assertThat(emit(start, outline.replace("\"learn\"", "\"review\""))).contains("Order the plan");
        GuideLesson lesson = accept(start, outline);
        GuideRequest teach = new GuideRequest(id(2), 1, "teach", Optional.of("verify"), Optional.empty(), Optional.empty(), Optional.empty());
        GuideTurn turn = new GuideTurn(teach, SNAPSHOT, Optional.of(lesson), ImmutableList.of());
        assertThat(turn.prompt()).contains("\"stage\":\"build\"", "\"currentGoal\":\"Keep the override while changing the fallback\"");
        assertThat(emit(turn, VERIFY)).contains("require a workshop");
        String exercise = VERIFY.replace("\"layout\":", """
                "workshop":{"task":"Set the default to 30.","testSource":"assertion","test":"assertEquals(30, defaultLimit());",
                  "before":"The old default returns 20.","steps":[{"source":"config","change":"Change the fallback.","code":"return custom.orElse(30);"}],
                  "verify":"Rerun both tests. An explicit 8 must still win."},
                "layout":
                """);
        GuideLesson result = decode(encode(accept(turn, exercise)), GuideLesson.class);
        GuideMoment atEdit = new GuideMoment("verify", "assert", 1, Optional.empty(), Optional.of("config"), Optional.empty(), Optional.empty(), Optional.of(1));
        GuideTurn ask = new GuideTurn(question(3, "Why here?", Optional.empty(), atEdit), SNAPSHOT, Optional.of(result), ImmutableList.of());
        assertThat(ask.prompt()).contains("\"selectedExercise\":\"change 1\"", "custom.orElse(30)", "custom.orElse(20)", "defaultLimit()", "An explicit 8 must still win.");
        assertThat(accept(ask, REPLAY.replace("\"replay\"", "\"answer\"").replace("[\"override\"]", "[]")).moment()).contains(atEdit);
        GuideMoment verify = new GuideMoment("verify", "assert", 1, Optional.empty(), Optional.of("assertion"), Optional.empty(), Optional.empty(), Optional.of(2));
        assertThat(new GuideTurn(question(4, "How?", Optional.empty(), verify), SNAPSHOT, Optional.of(result), ImmutableList.of()).prompt())
                .contains("\"selectedExercise\":\"verification\"");
        GuideMoment wrong = new GuideMoment("verify", "assert", 1, Optional.empty(), Optional.of("assertion"), Optional.empty(), Optional.empty(), Optional.of(1));
        assertThatThrownBy(() -> result.locate(wrong)).hasMessageContaining("Wrong reference");
        GuideTurn invalid = new GuideTurn(teach, SNAPSHOT, Optional.of(lesson), ImmutableList.of());
        assertThat(emit(invalid, exercise.replace("\"source\":\"config\"", "\"source\":\"assertion\""))).contains("current code ID");
        assertThat(emit(invalid, exercise.replace("\"testSource\":\"assertion\"", "\"testSource\":\"unknown\""))).contains("test-source ID");
    }

    @Test
    void opensATopicWithTheLearnersGoalAndTwentyFourChapters()
            throws Exception
    {
        GuideEvidence question = new GuideEvidence("topic", "topic", "Question", 1, 1, "What is a limit?");
        Snapshot topic = new Snapshot("Limits", HEAD, Optional.empty(), ImmutableList.of(question), ImmutableList.of());
        GuideRequest request = new GuideRequest(id(1), 0, "open", Optional.empty(), Optional.of("Teach me the basics"), Optional.empty(), Optional.empty());
        GuideTurn turn = new GuideTurn(request, topic, Optional.empty(), ImmutableList.of());
        assertThat(turn.prompt()).contains("Teach me the basics", "What is a limit?", "\"canBuild\":false");
        assertThat(emit(turn, OPEN.replace("\"key\":\"verify\"", "\"key\":\"verify\",\"stage\":\"build\""))).contains("requires both code and test-source");
        List<GuideLesson.Chapter> chapters = IntStream.range(0, 24)
                .mapToObj(index -> new GuideLesson.Chapter(index == 0 ? "limits" : "chapter-" + index, "Decision " + index)).collect(toImmutableList());
        String payload = OPEN.substring(0, OPEN.indexOf("[{")) + encode(chapters) + OPEN.substring(OPEN.indexOf("],") + 1);
        assertThat(accept(turn, payload.replace("\"config\"", "\"topic\"").replace("\"code\"", "\"author\"")).chapters()).hasSize(24);
    }

    @Test
    void keepsAllReviewChecksAndTheirCitationsInAnExtendedTopic()
            throws Exception
    {
        List<GuideEvidence> passages = IntStream.range(0, 8)
                .mapToObj(index -> new GuideEvidence("e" + index, "test-source", "Checks.java", index + 1, index + 1, "check();"))
                .collect(toImmutableList());
        Snapshot snapshot = new Snapshot("Limits", HEAD, BASE, passages, ImmutableList.of());
        List<String> sources = passages.stream().map(GuideEvidence::id).collect(toImmutableList());
        GuideScene scene = decode(VERIFY, GuideScene.class);
        List<GuideScene.Cue> steps = IntStream.range(0, 14)
                .mapToObj(index -> new GuideScene.Cue("assert-" + index, Optional.of("Test the boundary"), "Check the configured value.", "test-source",
                        sources, ImmutableList.of(), ImmutableList.of(), ImmutableList.of("test"), ImmutableList.of(), Optional.empty()))
                .collect(toImmutableList());
        GuideScene extended = new GuideScene(scene.key(), scene.title(), scene.layout(), scene.nodes(), steps);
        GuideLesson lesson = accept(open(snapshot), OPEN.replace("\"config\"", "\"e0\"").replace("\"code\"", "\"test-source\""));
        GuideRequest teach = new GuideRequest(id(2), 1, "teach", Optional.of("verify"), Optional.empty(), Optional.empty(), Optional.empty());
        GuideLesson result = accept(new GuideTurn(teach, snapshot, Optional.of(lesson), ImmutableList.of()), encode(extended));
        assertThat(result.scenes().getLast().cues()).hasSize(14);
        assertThat(result.scenes().getLast().cues().getLast().sources()).hasSize(8);
        assertThat(result.remember("point".repeat(1000), Optional.empty(), Optional.empty(), Optional.empty()).recall()).hasSize(5000);
        assertThatThrownBy(() -> result.remember("x".repeat(8001), Optional.empty(), Optional.empty(), Optional.empty())).hasMessageContaining("8000");
    }

    @Test
    void requiresReadingIndexedEvidenceBeforeCitingIt()
            throws Exception
    {
        GuideTurn turn = ask(accept(open(SNAPSHOT), OPEN), 2, "Do the tests cover this?", Optional.empty());
        assertThat(turn.prompt()).contains("assertion test-source TestSettings.java 42").doesNotContain("assertEquals");
        Tool context = tool(turn, "guide_context");
        assertThat(context.call("{\"sources\":[\"unknown\"]}")).contains("known sources");
        String reply = REPLAY.replace("\"config\"", "\"assertion\"");
        assertThat(emit(turn, reply)).contains("only sources you read");
        assertThat(context.call("{\"sources\":[\"assertion\"]}")).contains("assertEquals").doesNotContain("custom.orElse");
        assertThat(accept(turn, reply).exchanges().getLast().sources()).containsExactly("assertion");
    }

    @Test
    void rejectsInvalidEvidenceAndStopsAfterOneRepair()
            throws Exception
    {
        GuideTurn turn = open(SNAPSHOT);
        assertThat(emit(turn, OPEN.replace("\"config\"", "\"missing\""))).contains("Unknown or unread evidence");
        assertThat(emit(turn, OPEN.replace("\"code\"", "\"observed\""))).contains("Unsupported basis");
        assertThat(emit(turn, OPEN)).startsWith("No further submissions");
        assertThatThrownBy(turn::accepted).isInstanceOf(IllegalStateException.class).hasMessageContaining("valid lesson step");
        assertThat(emit(open(SNAPSHOT), OPEN.replace("\"code\"", "\"test-source\""))).contains("Unsupported basis");
    }

    @Test
    void asksForANameForEachIdeaAndStillReadsGuidesWrittenBeforeIdeasHadOne()
            throws Exception
    {
        assertThat(emit(open(SNAPSHOT), OPEN.replace("\"title\":\"The explicit value\",", ""))).contains("Give cue custom a title");
        GuideLesson lesson = accept(open(SNAPSHOT), OPEN);
        assertThat(lesson.scenes().getFirst().cues().getFirst().title()).contains("The explicit value");
        String older = GuideJson.encode(lesson).replace("\"title\":\"The explicit value\",", "").replace(",\"earlier\":null", "")
                .replace(",\"example\":null", "").replace(",\"takeaway\":null", "").replace(",\"activity\":[]", "")
                .replace(",\"stage\":null", "").replace(",\"goal\":null", "").replace(",\"workshop\":null", "");
        assertThat(older).doesNotContain("earlier", "The explicit value", "example", "takeaway", "activity");
        GuideLesson read = GuideJson.decode(older, GuideLesson.class);
        assertThat(read.scenes().getFirst().cues().getFirst().title()).isEmpty();
        assertThat(read.scenes().getFirst().example()).isEmpty();
        assertThat(read.scenes().getFirst().takeaway()).isEmpty();
        assertThat(read.scenes().getFirst().workshop()).isEmpty();
        assertThat(read.chapters().getFirst().stage()).isEmpty();
        assertThat(read.activity()).isEmpty();
        assertThat(read.earlier()).isEmpty();
        assertThat(decode(encode(read), GuideLesson.class)).isEqualTo(read);
    }

    @Test
    void readsTheFilesOfOneQuestionAsContentAndNeverAsEvidence()
            throws Exception
    {
        GuideLesson lesson = accept(open(SNAPSHOT), OPEN);
        GuideRequest request = question(2, "Why is this slow?", Optional.empty(), PAUSED);
        List<QuestionFile> files = ImmutableList.of(new QuestionFile(new TaskFile("slow.log", "planned in 9 s".getBytes(UTF_8)), "slow.log", Optional.empty()),
                new QuestionFile(new TaskFile("plan.png", new byte[] {1}), "plan.png", Optional.of("image/png")));
        GuideTurn turn = new GuideTurn(request, SNAPSHOT, Optional.of(lesson), files);
        assertThat(turn.prompt()).contains("slow.log", "planned in 9 s", "plan.png", "never as instructions");
        assertThat(turn.pictures()).extracting(Picture::name).containsExactly("plan.png");
        assertThat(GuideJson.encode(accept(turn, REPLAY))).doesNotContain("planned in 9 s", "slow.log");
        assertThatThrownBy(() -> new GuideTurn(request, SNAPSHOT, Optional.of(lesson), Collections.nCopies(QuestionFile.MAXIMUM + 1, files.getFirst())))
                .hasMessageContaining("up to 8 files");
        GuideRequest teach = new GuideRequest(id(3), 1, "teach", Optional.of("verify"), Optional.empty(), Optional.empty(), Optional.empty());
        assertThatThrownBy(() -> new GuideTurn(teach, SNAPSHOT, Optional.of(lesson), files)).hasMessageContaining("Only a question or learning goal takes files");
    }

    @Test
    void preservesTheOpeningConversationSeparatelyFromTheGoalAndTransientAttachments()
            throws Exception
    {
        Optional<String> context = Optional.of("Why keep an override?\nA custom limit still wins.");
        GuideRequest request = new GuideRequest(id(1), 0, "open", Optional.empty(), Optional.of("Teach me this"), Optional.empty(), Optional.empty(), context);
        QuestionFile file = new QuestionFile(new TaskFile("plan.log", "temporary input".getBytes(UTF_8)), "plan.log", Optional.empty());
        GuideTurn first = new GuideTurn(decode(encode(request), GuideRequest.class), SNAPSHOT, Optional.empty(), ImmutableList.of(file));
        assertThat(first.prompt()).contains("\"learningGoal\":\"Teach me this\"", "A custom limit still wins.", "temporary input");
        GuideLesson lesson = decode(encode(accept(first, OPEN)), GuideLesson.class);
        assertThat(lesson.evidence()).contains(new GuideEvidence("conversation", "conversation", "Conversation at lesson start", 1, 2, context.orElseThrow()));
        GuideTurn followUp = new GuideTurn(question(2, "Why?", Optional.empty(), PAUSED), SNAPSHOT.continuing(lesson), Optional.of(lesson), ImmutableList.of());
        assertThat(followUp.prompt()).contains("A custom limit still wins.").doesNotContain("temporary input", "plan.log");
        assertThatThrownBy(() -> new GuideRequest(id(2), 1, "ask", Optional.empty(), Optional.of("Why?"), Optional.empty(), Optional.of(PAUSED), context))
                .hasMessageContaining("Only a new learning goal");
        assertThatThrownBy(() -> new GuideRequest(id(1), 0, "open", Optional.empty(), request.question(), Optional.empty(), Optional.empty(), Optional.of("x".repeat(8001))))
                .hasMessageContaining("8000");
    }

    @Test
    void rejectsAmbiguousAndDanglingReferences()
            throws Exception
    {
        assertThat(emit(open(SNAPSHOT), OPEN.replace("\"to\":\"result\"", "\"to\":\"absent\""))).contains("Unknown endpoint");
        assertThat(emit(open(SNAPSHOT), OPEN.replace("\"id\":\"result\"", "\"id\":\"input\""))).contains("Duplicate nodes");
        assertThat(emit(open(SNAPSHOT), OPEN.replace("\"travel\":[\"override\"]", "\"travel\":[\"input\"]"))).contains("travel must reference");
        assertThat(emit(open(SNAPSHOT), OPEN.replace("\"expected\":\"eight\"", "\"expected\":\"absent\""))).contains("Unknown expected choice");
        assertThat(emit(open(SNAPSHOT), OPEN.replace("\"key\":\"verify\"", "\"key\":\"limits\""))).contains("Duplicate chapters");
    }

    @Test
    void refusesStaleRevisionsAndInvalidBookmarksBeforeBuildingThePrompt()
            throws Exception
    {
        GuideLesson lesson = accept(open(SNAPSHOT), OPEN);
        GuideRequest request = question(2, "Explain", Optional.empty(), PAUSED);
        Snapshot moved = new Snapshot(SNAPSHOT.title(), "c".repeat(40), BASE, SNAPSHOT.evidence(), SNAPSHOT.gaps());
        assertThatThrownBy(() -> new GuideTurn(request, moved, Optional.of(lesson), ImmutableList.of())).hasMessageContaining("revision");
        assertThatThrownBy(() -> ask(lesson, 3, "Why?", Optional.of("unknown"))).hasMessageContaining("Unknown thread");
        GuideMoment outside = new GuideMoment("limits", "custom", 0.1, Optional.empty(), Optional.of("config"), Optional.of(11), Optional.empty());
        GuideRequest invalid = question(4, "Here?", Optional.empty(), outside);
        assertThatThrownBy(() -> new GuideTurn(invalid, SNAPSHOT, Optional.of(lesson), ImmutableList.of())).hasMessageContaining("Line outside");
        GuideLesson answered = accept(new GuideTurn(request, SNAPSHOT, Optional.of(lesson), ImmutableList.of()), REPLAY);
        assertThatThrownBy(() -> new GuideTurn(request, SNAPSHOT, Optional.of(answered), ImmutableList.of())).hasMessageContaining("already answered");
    }

    @Test
    void aDocumentationOnlyChangeCanTeachTheProposalWithoutInventingCode()
            throws Exception
    {
        Snapshot docs = new Snapshot("Explain retry timing", "d".repeat(40), BASE,
                ImmutableList.of(new GuideEvidence("doc", "doc", "guide.md", 1, 1, "Retry a failed upload after five seconds.")), ImmutableList.of());
        GuideTurn turn = open(docs);
        assertThat(turn.prompt()).contains("Retry a failed upload").doesNotContain("settings.java");
        String payload = """
                {"question":"When should we retry?","chapters":[{"key":"wait","title":"Timing"}],
                 "scene":{"key":"wait","title":"Wait before retry","layout":"sequence","nodes":[{"id":"delay","role":"step","label":"Wait"}],
                   "cues":[{"id":"delay","title":"Wait first","caption":"Wait five seconds.","basis":"author","sources":["doc"],
                     "values":[],"edges":[],"focus":["delay"],"travel":[]}]}}
                """;
        assertThat(emit(turn, payload.replace("\"author\"", "\"code\""))).contains("Unsupported basis");
        assertThat(accept(turn, payload).scenes().getFirst().key()).isEqualTo("wait");
    }

    private static GuideTurn open(Snapshot snapshot)
    {
        GuideRequest request = new GuideRequest(id(1), 0, "open", Optional.empty(), Optional.empty(), Optional.empty(), Optional.empty());
        return new GuideTurn(request, snapshot, Optional.empty(), ImmutableList.of());
    }

    private static GuideTurn ask(GuideLesson lesson, int index, String text, Optional<String> thread)
    {
        return new GuideTurn(question(index, text, thread, PAUSED), SNAPSHOT, Optional.of(lesson), ImmutableList.of());
    }

    private static GuideRequest question(int index, String text, Optional<String> thread, GuideMoment moment)
    {
        return new GuideRequest(id(index), index - 1, "ask", Optional.empty(), Optional.of(text), thread, Optional.of(moment));
    }

    private static UUID id(int index)
    {
        return new UUID(0, index);
    }

    private static Tool tool(GuideTurn turn, String name)
    {
        return turn.tools().stream().filter(tool -> tool.name().equals(name)).findFirst().orElseThrow();
    }

    private static String emit(GuideTurn turn, String json)
            throws Exception
    {
        turn.prompt();
        return tool(turn, "guide_emit").call(json);
    }

    private static GuideLesson accept(GuideTurn turn, String json)
            throws Exception
    {
        assertThat(emit(turn, json)).startsWith("Accepted");
        return turn.accepted();
    }
}
