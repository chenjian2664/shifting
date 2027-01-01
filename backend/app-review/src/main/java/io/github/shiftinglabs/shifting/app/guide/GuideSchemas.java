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
import io.github.shiftinglabs.shifting.app.guide.GuideLesson.Chapter;

import java.util.Map;

import static io.github.shiftinglabs.shifting.agent.spi.ToolSchemas.object;

/** Narrow tool signatures. The server rechecks shape, bounds and cross-references before accepting any submission. */
final class GuideSchemas
{
    private static final Map<String, Object> ID = ImmutableMap.of("type", "string", "pattern", "^[a-z][a-z0-9-]{0,47}$");
    private static final Map<String, Object> SOURCES = array(ID, 1, 5);
    private static final Map<String, Object> CHAPTER = object(ImmutableMap.of(
            "key", ID, "title", text(110), "stage", ImmutableMap.of("type", "string", "enum", Chapter.STAGES), "goal", text(Chapter.MAX_GOAL_LENGTH)),
            "key", "title", "stage", "goal");
    private static final Map<String, Object> NODE = object(ImmutableMap.of(
            "id", ID, "role", oneOf("input", "step", "decision", "output", "check"), "label", text(60)), "id", "role", "label");
    private static final Map<String, Object> EDGE = object(ImmutableMap.of("id", ID, "from", ID, "to", ID, "label", text(50)), "id", "from", "to");
    private static final Map<String, Object> VALUE = object(ImmutableMap.of("node", ID, "text", text(64)), "node", "text");
    private static final Map<String, Object> CHOICE = object(ImmutableMap.of("id", ID, "label", text(80), "feedback", text(220)), "id", "label", "feedback");
    private static final Map<String, Object> PREDICT = object(ImmutableMap.of(
            "question", text(180), "choices", array(CHOICE, 2, 4), "expected", ID), "question", "choices", "expected");
    private static final Map<String, Object> CUE = object(ImmutableMap.of(
            "id", ID,
            "title", ImmutableMap.of("type", "string", "maxLength", 60),
            "caption", text(480),
            "basis", oneOf("author", "code", "test-source", "example", "counterfactual", "opinion"),
            "sources", array(ID, 1, GuideScene.MAX_CITATIONS),
            "values", array(VALUE, 0, 9),
            "edges", array(EDGE, 0, 12),
            "focus", array(ID, 1, 5),
            "travel", array(ID, 0, 6),
            "predict", PREDICT),
            "id", "title", "caption", "basis", "sources", "values", "edges", "focus", "travel");
    private static final Map<String, Object> CASE = object(ImmutableMap.of(
            "label", text(60), "result", text(400), "why", text(400), "cue", ID, "input", text(1200)), "label", "result", "why", "cue");
    private static final Map<String, Object> EXAMPLE = object(ImmutableMap.of("input", text(1000), "cases", array(CASE, 2, 4)), "input", "cases");
    private static final Map<String, Object> SNIPPET = text(GuideScene.Workshop.MAX_SNIPPET);
    private static final Map<String, Object> STEP = object(ImmutableMap.of("source", ID, "change", text(600), "code", SNIPPET), "source", "change", "code");
    private static final Map<String, Object> WORKSHOP = object(ImmutableMap.of(
            "task", text(600), "testSource", ID, "test", SNIPPET, "before", text(600), "steps", array(STEP, 1, 4), "verify", text(900)),
            "task", "testSource", "test", "before", "steps", "verify");
    private static final Map<String, Object> MATERIAL = object(ImmutableMap.of("title", text(120), "html", text(GuideMaterial.MAX_GENERATED)), "title", "html");
    private static final Map<String, Object> SCENE = object(ImmutableMap.of(
            "key", ID, "title", text(110), "layout", oneOf("comparison", "flow", "sequence"), "nodes", array(NODE, 1, 9), "cues", array(CUE, 1, GuideScene.MAX_CUES),
            "example", EXAMPLE, "takeaway", text(300), "workshop", WORKSHOP, "material", MATERIAL),
            "key", "title", "layout", "nodes", "cues");

    private GuideSchemas() {}

    static Map<String, Object> read(boolean searchable)
    {
        if (!searchable) {
            return object(ImmutableMap.of("sources", SOURCES), "sources");
        }
        return object(ImmutableMap.of("sources", SOURCES, "path", text(512), "query", text(160),
                "line", ImmutableMap.of("type", "integer", "minimum", 1), "offset", ImmutableMap.of("type", "integer", "minimum", 0)));
    }

    static Map<String, Object> submit(String action)
    {
        return switch (action) {
            case "open" -> object(ImmutableMap.of("question", text(240), "chapters", array(CHAPTER, 1, Chapter.MAX_CHAPTERS), "scene", SCENE), "question", "chapters", "scene");
            case "teach" -> SCENE;
            case "ask" -> object(ImmutableMap.of(
                    "answer", text(3000), "action", oneOf("answer", "replay", "detour"), "sources", SOURCES, "focus", array(ID, 0, 5), "scene", SCENE,
                    "takeaway", text(240), "material", MATERIAL),
                    "answer", "action", "sources", "focus", "takeaway");
            default -> throw new IllegalArgumentException("Unknown guide action");
        };
    }

    private static Map<String, Object> text(int limit)
    {
        return ImmutableMap.of("type", "string", "maxLength", limit);
    }

    private static Map<String, Object> array(Map<String, Object> items, int minimum, int maximum)
    {
        return ImmutableMap.of("type", "array", "items", items, "minItems", minimum, "maxItems", maximum);
    }

    private static Map<String, Object> oneOf(String... choices)
    {
        return ImmutableMap.of("type", "string", "enum", ImmutableList.copyOf(choices));
    }
}
