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
package io.github.shiftinglabs.shifting.app.web.review;

import com.google.common.collect.ImmutableList;
import io.github.shiftinglabs.shifting.app.agent.FindingDeveloperService;
import io.github.shiftinglabs.shifting.app.context.QuestionFile;
import io.github.shiftinglabs.shifting.app.review.AgentReviewService;
import io.github.shiftinglabs.shifting.app.web.AddedFile;
import org.springframework.http.MediaType;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestPart;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.multipart.MultipartFile;

import java.util.List;

import static io.github.shiftinglabs.shifting.core.domain.Checks.checkText;
import static java.util.Objects.requireNonNull;

@RestController
public class FindingDeveloperController
{
    private final FindingDeveloperService developers;
    private final AgentReviewService reviews;

    public FindingDeveloperController(FindingDeveloperService developers, AgentReviewService reviews)
    {
        this.developers = requireNonNull(developers, "developers is null");
        this.reviews = requireNonNull(reviews, "reviews is null");
    }

    /** Asks the development agent about one private comment, on the user's own pull request only. */
    @PostMapping("/api/agent-review/{reviewId}/developer-questions")
    public ReviewHttpModels.ReviewResponse ask(@PathVariable String reviewId, @RequestHeader("Idempotency-Key") String idempotencyKey,
            @RequestBody ReviewHttpModels.AskRequest request)
    {
        return ask(reviewId, idempotencyKey, request, ImmutableList.of());
    }

    @PostMapping(value = "/api/agent-review/{reviewId}/developer-questions", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    public ReviewHttpModels.ReviewResponse askWithFiles(@PathVariable String reviewId, @RequestHeader("Idempotency-Key") String idempotencyKey,
            @RequestPart("request") ReviewHttpModels.AskRequest request, @RequestPart("added") List<AddedFile> added, @RequestPart("files") List<MultipartFile> files)
    {
        return ask(reviewId, idempotencyKey, request, AddedFile.read(added, files));
    }

    private ReviewHttpModels.ReviewResponse ask(String reviewId, String idempotencyKey, ReviewHttpModels.AskRequest request, List<QuestionFile> files)
    {
        checkText(idempotencyKey, "Idempotency-Key");
        developers.ask(reviewId, request.findingId().orElseThrow(() -> new IllegalArgumentException("findingId is required")), request.targetRevision(),
                request.message(), idempotencyKey, files);
        return ReviewHttpModels.review(reviews.get(reviewId));
    }
}
