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

import io.github.shiftinglabs.shifting.app.backport.EarlyBackportOffers;
import io.github.shiftinglabs.shifting.app.backport.EarlyBackportOffers.Offer;
import io.github.shiftinglabs.shifting.app.backport.EarlyBackportService;
import io.github.shiftinglabs.shifting.app.backport.EarlyBackportService.Destination;
import io.github.shiftinglabs.shifting.app.backport.EarlyBackportService.Question;
import io.github.shiftinglabs.shifting.app.backport.EarlyBackportService.View;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;

import static java.util.Objects.requireNonNull;

@RestController
@RequestMapping("/api/workspaces/{workspaceId}")
public class EarlyBackportController
{
    private final EarlyBackportService service;
    private final EarlyBackportOffers offers;

    public EarlyBackportController(EarlyBackportService service, EarlyBackportOffers offers)
    {
        this.service = requireNonNull(service, "service is null");
        this.offers = requireNonNull(offers, "offers is null");
    }

    /** What a pull request's page shows: the backports it is part of, and where it can go. */
    public record Page(List<View> backports, List<Destination> destinations) {}

    public record Start(String destination) {}

    @GetMapping("/pull-requests/{number}/early-backports")
    public Page list(@PathVariable String workspaceId, @PathVariable int number)
    {
        return new Page(service.list(workspaceId, number), service.destinations(workspaceId));
    }

    @PostMapping("/pull-requests/{number}/early-backports")
    public View start(@PathVariable String workspaceId, @PathVariable int number, @RequestBody Start request)
    {
        return service.start(workspaceId, number, request.destination());
    }

    @PostMapping("/early-backports/{id}/stop")
    public View stop(@PathVariable String workspaceId, @PathVariable String id)
    {
        return service.stop(workspaceId, id);
    }

    @PostMapping("/early-backports/{id}/question")
    public View ask(@PathVariable String workspaceId, @PathVariable String id, @RequestBody Question question)
    {
        return service.ask(workspaceId, id, question);
    }

    @GetMapping("/tasks/{taskId}/early-backport-offers")
    public List<Offer> offers(@PathVariable String taskId)
    {
        return offers.list(taskId);
    }
}
