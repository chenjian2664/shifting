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
package io.github.shiftinglabs.shifting.app.web;

import io.github.shiftinglabs.shifting.app.guide.GuideService;
import io.github.shiftinglabs.shifting.app.guide.GuideService.Summary;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;

import static java.util.Objects.requireNonNull;

@RestController
public class GuideLibraryController
{
    private final GuideService guides;

    public GuideLibraryController(GuideService guides)
    {
        this.guides = requireNonNull(guides, "guides is null");
    }

    @GetMapping("/api/workspaces/{workspaceId}/guides/library")
    public List<Summary> library(@PathVariable String workspaceId)
    {
        return guides.library(workspaceId);
    }
}
