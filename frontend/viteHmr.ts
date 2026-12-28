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
import type { EnvironmentModuleNode, Plugin } from 'vite';

type HotModule = EnvironmentModuleNode & { lastHMRInvalidationReceived?: boolean };

/**
 * React Refresh asks Vite to invalidate a .tsx module that also exports non-components. Vite answers one such
 * request per module and update, but each answer re-arms every importer it walks. Two modules that import each
 * other therefore re-arm one another, and one save updates the window until it reloads. A module that was already
 * answered stays answered for the rest of that update.
 */
export function invalidateOnce(): Plugin {
  return {
    name: 'shifting-invalidate-once',
    apply: 'serve',
    configureServer({ environments }) {
      const { moduleGraph } = environments.client;
      const invalidateModule = moduleGraph.invalidateModule.bind(moduleGraph);
      moduleGraph.invalidateModule = (...args) => {
        const [mod, , timestamp, isHmr] = args;
        const hot: HotModule = mod;
        const answered = isHmr === true && hot.lastHMRInvalidationReceived === true && hot.lastHMRTimestamp === timestamp;
        invalidateModule(...args);
        if (answered) hot.lastHMRInvalidationReceived = true;
      };
    },
  };
}
