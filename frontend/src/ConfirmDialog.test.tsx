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

import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ConfirmDialog } from './ConfirmDialog';

describe('ConfirmDialog', () => {
  it('labels the modal with its title and explanation, and names the action', () => {
    const html = renderToStaticMarkup(
      <ConfirmDialog title="Stop this task’s agent?" confirmLabel="Stop agent" onConfirm={() => {}} onCancel={() => {}}>
        <p>Your messages and file changes will stay in this task.</p>
      </ConfirmDialog>,
    );

    const titleId = html.match(/aria-labelledby="([^"]+)"/)?.[1];
    const bodyId = html.match(/aria-describedby="([^"]+)"/)?.[1];
    expect(titleId).toBeTruthy();
    expect(bodyId).toBeTruthy();
    expect(html).toContain('aria-modal="true"');
    expect(html).toContain(`<h2 id="${titleId}"`);
    expect(html).toContain(`<div id="${bodyId}"`);
    expect(html).toContain('>Cancel</button>');
    expect(html).toContain('>Stop agent</span>');
    expect(html).not.toContain('disabled=""');
  });

  it('turns Cancel off and lets the confirm button wait while the confirmed operation is in progress', () => {
    const html = renderToStaticMarkup(
      <ConfirmDialog title="Mark this task as failed?" confirmLabel="Mark as failed" pending destructive onConfirm={() => {}} onCancel={() => {}}>
        <p>Your messages and file changes will stay in this task.</p>
      </ConfirmDialog>,
    );

    expect(html).toContain('aria-busy="true"');
    expect(html).toMatch(/ disabled=""[^>]*>Cancel<\/button>/);
    expect(html).toMatch(/is-destructive[^>]* aria-disabled="true"[^>]*><span class="slate-wait__label">Mark as failed</);
  });

  it('says why it failed above the buttons', () => {
    const html = renderToStaticMarkup(
      <ConfirmDialog title="Delete local data?" confirmLabel="Delete" error="The checkout is in use" onConfirm={() => {}} onCancel={() => {}}>
        <p>Its files go too.</p>
      </ConfirmDialog>,
    );

    expect(html).toMatch(/<p class="dialog-error" role="alert">The checkout is in use<\/p><div class="sh-confirm-dialog__actions">/);
  });

  it('keeps cancellation available when confirmation requirements are incomplete', () => {
    const html = renderToStaticMarkup(
      <ConfirmDialog title="Delete local data?" confirmLabel="Delete" confirmDisabled onConfirm={() => {}} onCancel={() => {}}>
        <p>Enter the repository name to confirm.</p>
      </ConfirmDialog>,
    );

    expect(html.match(/ disabled=""/g)).toHaveLength(1);
    expect(html).toMatch(/<button [^>]*\bsh-button"[^>]*>Cancel<\/button>/);
  });
});
