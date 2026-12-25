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
import CopyLinkButton from '@shifting/ui/CopyLinkButton';
import { Button } from '@shifting/ui/slate';
import { copied } from './said';
import './css/error-details.css';

async function report(message: string): Promise<string> {
  let version: string | null = null;
  try { version = (await window.bridge.getAppVersion()).version; }
  catch { /* The original failure can still be copied when app details are unavailable. */ }
  return version ? `Shifting ${version}\n\n${message}` : message;
}

/** What went wrong in a line; the request it happened to, which some servers' reasons go on with, is for Copy details. */
export const inShort = (message: string): string => message.split('\n\n')[0];

/** Beside Try again: what went wrong, with the app's version, for whoever looks into it. */
export function CopyDetails({ message }: { message: string }) {
  return <Button variant="ghost" size="sm" type="button" onClick={() => { void report(message).then(text => copied(text, 'Details copied')); }}>Copy details</Button>;
}

export default function ErrorDetails({ message, className = '' }: { message: string; className?: string }) {
  return <div className={`error-details ${className}`}>
    <div className="error-details__message" role="alert">{message}</div>
    <CopyLinkButton key={message} value={() => report(message)} label="error details" showLabel />
  </div>;
}
