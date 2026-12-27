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
import { Copy, ExternalLink } from 'lucide-react';
import { useLayoutEffect, useRef } from 'react';
import { Loading } from '@shifting/ui/slate';
import { usePopoverDismiss } from '@shifting/ui/usePopoverDismiss';
import { copied } from '../said';
import { DetailTool } from './DetailSection';

/** Lines kept in sight above the first one that says what went wrong. */
const LINES_ABOVE = 3;

const WRONG = /(\b(?:errors?|exceptions?|failed|failures?|fatal|panic|traceback|assertion|assert|mismatch|\w*(?:Exception|Error))\b|\b(?:Caused by|Suppressed|timed out|segmentation fault|cannot find symbol)\b:?)/gi;

/** A check's log beside its row, as wide as the page allows, so that a line of it is read whole. It opens at the first line that says what went wrong. */
export default function CheckLog({ id, name, how, failed, time, loading, error, log, onBrowser, onClose }: {
  id: string;
  name: string;
  /** How the check stands, such as "Failed". */
  how: string;
  failed: boolean;
  /** How long it took, or runs. */
  time: string | null;
  loading: boolean;
  /** Why there is no whole log. */
  error: string | null;
  log: string | null;
  onBrowser?: () => void;
  onClose: () => void;
}): React.JSX.Element {
  const text = useRef<HTMLPreElement>(null);
  const dismiss = usePopoverDismiss(onClose, true);
  useLayoutEffect(() => {
    const first = text.current?.querySelector('mark');
    if (text.current !== null && first != null) text.current.scrollTop = first.offsetTop - LINES_ABOVE * first.offsetHeight;
  }, [log]);
  // In the top layer, as the details can lie over the page themselves and would cut it.
  return <div ref={dismiss} id={id} popover="manual" className="check-log slate-menu" data-soft="popover" role="dialog" aria-label={`${name} log`}>
    <header className="check-log__head">
      <span className="check-log__name" title={name}>{name}</span>
      <small>{failed ? <span className="check-log__failed">{how}</span> : how}{time !== null && ` · ${time}`}</small>
      <span className="check-log__tools">
        {log !== null && <small title={error === null ? 'Only the part that says why' : undefined}>{error === null ? 'Excerpt' : 'Annotations only'}</small>}
        {log && <DetailTool label="Copy" icon={Copy} onClick={() => { void copied(log, 'Log copied'); }} />}
        {onBrowser !== undefined && <DetailTool label="Open in browser" icon={ExternalLink} onClick={onBrowser} />}
      </span>
    </header>
    {loading && <Loading>Loading log…</Loading>}
    {error !== null && <p className="check-log__error" role="alert">{error}</p>}
    {log !== null && <pre ref={text} tabIndex={0}>
      {(log || 'This job returned an empty log.').split(WRONG).map((part, index) => index % 2 === 0 ? part : <mark key={index}>{part}</mark>)}</pre>}
  </div>;
}
