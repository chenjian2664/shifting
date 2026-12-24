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

import com.google.common.collect.ImmutableList;
import com.google.common.collect.ImmutableSet;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.context.event.ContextClosedEvent;
import org.springframework.context.event.EventListener;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;
import org.springframework.web.server.ResponseStatusException;
import org.springframework.web.servlet.HandlerInterceptor;
import org.springframework.web.servlet.config.annotation.InterceptorRegistry;
import org.springframework.web.servlet.config.annotation.WebMvcConfigurer;

import java.util.HashSet;
import java.util.Set;

/**
 * Ends the open refreshes when the app closes.
 *
 * <p>Graceful shutdown waits for every open request, and a refresh can wait minutes for its host. By then nobody is left to read the
 * answer, and the next start refreshes again. A request that changes something still gets the whole wait.
 */
@Component
public class RefreshRequests
        implements HandlerInterceptor, WebMvcConfigurer
{
    /** These use POST because they update local snapshots, but never write to GitHub. */
    static final Set<String> ROUTES = ImmutableSet.of(
            "/agent/tasks/{taskId}/pull-requests/sync",
            "/api/settings/sync/trigger",
            "/api/workspaces/{workspaceId}/git/commits/refresh",
            "/api/workspaces/{workspaceId}/issues/refresh",
            "/api/workspaces/{workspaceId}/issues/{issueNumber}/detail/refresh",
            "/api/workspaces/{workspaceId}/pull-requests/sync",
            "/api/workspaces/{workspaceId}/sync",
            "/prs/detail/refresh",
            "/prs/detail/refresh-all",
            "/prs/diffContent/refresh",
            "/prs/diffFiles/refresh");

    static final String CLOSING = "Shifting is closing";

    private final Set<Thread> open = new HashSet<>();
    private boolean closing;

    @Override
    public void addInterceptors(InterceptorRegistry registry)
    {
        registry.addInterceptor(this).addPathPatterns(ImmutableList.copyOf(ROUTES));
    }

    @Override
    public synchronized boolean preHandle(HttpServletRequest request, HttpServletResponse response, Object handler)
    {
        if (closing) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, CLOSING);
        }
        open.add(Thread.currentThread());
        return true;
    }

    @Override
    public synchronized void afterCompletion(HttpServletRequest request, HttpServletResponse response, Object handler, Exception failure)
    {
        open.remove(Thread.currentThread());
    }

    @EventListener(ContextClosedEvent.class)
    synchronized void close()
    {
        closing = true;
        open.forEach(Thread::interrupt);
    }
}
