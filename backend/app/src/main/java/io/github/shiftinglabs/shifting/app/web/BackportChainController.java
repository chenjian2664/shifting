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

import io.github.shiftinglabs.shifting.app.backport.BackportChainService;
import io.github.shiftinglabs.shifting.app.backport.BackportChainService.HopStatus;
import io.github.shiftinglabs.shifting.app.ci.CiAutofixService;
import io.github.shiftinglabs.shifting.app.web.ci.CiAutofixHttpModels;
import io.github.shiftinglabs.shifting.core.backport.BackportChain;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;
import java.util.Optional;

import static com.google.common.collect.ImmutableList.toImmutableList;
import static java.util.Objects.requireNonNull;

@RestController
@RequestMapping("/api/workspaces/{workspaceId}/backport-chains")
public class BackportChainController
{
    private final BackportChainService service;
    private final CiAutofixService ciAutofix;

    public BackportChainController(BackportChainService service, CiAutofixService ciAutofix)
    {
        this.service = requireNonNull(service, "service is null");
        this.ciAutofix = requireNonNull(ciAutofix, "ciAutofix is null");
    }

    @GetMapping
    public List<ChainResponse> list(@PathVariable String workspaceId)
    {
        return service.list(workspaceId).stream().map(this::response).collect(toImmutableList());
    }

    @PostMapping
    public ChainResponse start(@PathVariable String workspaceId, @RequestBody BackportChainService.StartRequest request)
    {
        return response(service.start(workspaceId, request));
    }

    @PostMapping("/{id}/source")
    public ChainResponse selectSource(@PathVariable String workspaceId, @PathVariable String id, @RequestBody BackportChainService.SelectSource selection)
    {
        return response(service.selectSource(workspaceId, id, selection));
    }

    @PostMapping("/{id}/stop")
    public ChainResponse stop(@PathVariable String workspaceId, @PathVariable String id)
    {
        return response(service.stop(workspaceId, id));
    }

    @PostMapping("/{id}/resume")
    public ChainResponse resume(@PathVariable String workspaceId, @PathVariable String id)
    {
        return response(service.resume(workspaceId, id));
    }

    private ChainResponse response(BackportChain chain)
    {
        BackportChainService.View view = service.view(chain);
        return new ChainResponse(chain, view.title(), view.requestingRepository(), view.archived(), view.progress().stream().map(this::response).collect(toImmutableList()));
    }

    private HopResponse response(HopStatus hop)
    {
        return new HopResponse(hop.status(), hop.summary(), hop.position(), hop.commits(), hop.conflicts(),
                hop.ci().map(run -> CiAutofixHttpModels.development(run, ciAutofix.pullRequestUrl(run), ciAutofix.canMessage(run))));
    }

    public record ChainResponse(BackportChain chain, String title, String requestingRepository, boolean archived, List<HopResponse> progress) {}

    /** How far a destination has come; {@code ci} is what its pull request's own task shows. */
    public record HopResponse(String status, Optional<String> summary, Optional<Integer> position, int commits, int conflicts,
            Optional<CiAutofixHttpModels.DevelopmentResponse> ci) {}
}
