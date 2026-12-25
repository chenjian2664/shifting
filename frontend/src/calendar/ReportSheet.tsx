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

import { Button, Spinner } from '@shifting/ui/slate';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { Check, CircleAlert, CircleCheck, CloudUpload, Copy, Eye, Pencil, RotateCcw, Sparkle, X } from 'lucide-react';
import Avatar from '../Avatar';
import { errorMessage } from '../errorMessage';
import { unsentWords, useReviewDraft } from '../pulls/ReviewDrafts';
import { say } from '../said';
import { settingsRoute } from '../settings/routes';
import { moveTab } from '../tabNavigation';
import type { WeeklyReportDto } from '../types';
import { reportBlocks, savedAt, summaryChanged, type Block, type Segment } from './report';
import '../css/calendar.css';

export function ReportCopyButton({ text, quiet = false }: { text: string; quiet?: boolean }) {
  const [feedback, setFeedback] = useState<{ text: string; copied: boolean } | null>(null);
  useEffect(() => {
    if (!feedback) return;
    const timer = window.setTimeout(() => setFeedback(null), 1500);
    return () => window.clearTimeout(timer);
  }, [feedback]);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setFeedback({ text, copied: true });
    }
    catch {
      setFeedback({ text, copied: false });
    }
  };
  const copied = feedback?.text === text ? feedback.copied : null;
  const Icon = copied === null ? Copy : copied ? Check : CircleAlert;
  return (
    <Button size="sm" type="button" variant={quiet ? 'ghost' : 'default'} className={quiet ? 'cal-quiet' : undefined} onClick={copy} aria-live="polite">
      <Icon size={14} aria-hidden="true" />{copied === null ? 'Copy as Markdown' : copied ? 'Copied' : 'Copy failed'}
    </Button>
  );
}

/** What was typed into a report and is not saved yet, with the reason once it could not be. */
type Unsaved = { text: string; why: string | null };

/**
 * A span's report over the Calendar's grid: the Assistant's summary over lists read from the record, as it will read or as Markdown to change.
 * Copy as Markdown copies what is shown; nothing is sent anywhere. A change saves as it is typed.
 */
export default function ReportSheet({ report, asking, onClose, onWriteAgain, onSaved }: {
  report: WeeklyReportDto;
  /** Whether a fresh draft was just asked for and is not begun yet. */
  asking: boolean;
  onClose: () => void;
  /** Drafts the week afresh, replacing its text. */
  onWriteAgain: () => Promise<void>;
  onSaved: (report: WeeklyReportDto) => void;
}) {
  const panelId = useId();
  const [mode, setMode] = useState<'preview' | 'edit'>('preview');
  const { span, start, drafting } = report;
  // The text typed last, until it is saved. It outlives the sheet, which goes on from it when it opens again.
  const words = unsentWords('report', `${span}:${start}`);
  const [unsaved, setUnsaved] = useReviewDraft<Unsaved | null>('unsaved', null, words);
  const [text, setText] = useState(unsaved?.text ?? report.text);
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const save = (value: string, closed = false) => {
    // How an older text went says nothing any more, also when it is answered last.
    const ended = (end: () => void) => { if ((words.read('unsaved') as Unsaved | undefined)?.text === value) end(); };
    window.bridge.saveReport(span, start, value).then(saved => ended(() => {
      setUnsaved(null);
      onSaved(saved);
    }), (failure: unknown) => ended(() => {
      setUnsaved({ text: value, why: errorMessage(failure) });
      if (closed) say(`Couldn’t save your report. ${errorMessage(failure)}`);
    }));
  };
  const latest = useRef({ unsaved, save });
  useEffect(() => { latest.current = { unsaved, save }; });
  // Leaving the sheet saves at once what is not saved yet. The page shows it only once it is saved, since a fresh draft closes the sheet as well.
  useEffect(() => () => {
    window.clearTimeout(timer.current);
    const { unsaved, save } = latest.current;
    if (unsaved !== null) save(unsaved.text, true);
  }, []);
  const change = (value: string) => {
    setText(value);
    setError(null);
    setUnsaved({ text: value, why: null });
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => save(value), 700);
  };
  const edited = text !== report.drafted;
  const again = () => {
    setConfirm(false);
    // The user gave these up for a fresh draft, which they must not come over.
    window.clearTimeout(timer.current);
    setUnsaved(null);
    onWriteAgain().catch((failure: unknown) => setError(errorMessage(failure)));
  };
  const writeAgain = () => {
    if (drafting) return;
    if (edited) setConfirm(true);
    else again();
  };
  const changed = summaryChanged(report, text);
  const editing = mode === 'edit' && !drafting;
  const failure = unsaved?.why ?? error;
  const SaveIcon = failure !== null ? CircleAlert : unsaved !== null || drafting ? CloudUpload : CircleCheck;
  const saveText = failure !== null ? `Not saved: ${failure}` : drafting ? 'Writing…' : unsaved !== null ? 'Saving…' : `${edited ? 'Edited · saved ' : 'Saved '}${savedAt(report.savedAt, new Date())}`;
  return (
    <div data-soft="sheet" className="cal-sheet-side"><aside className="cal-sheet" aria-label="Report">
      <div className="cal-sheet__head">
        <button type="button" className="cal-sheet__close" title="Close" aria-label="Close" onClick={onClose}><X size={16} aria-hidden="true" /></button>
        <div data-tabs="page" data-size="sm" role="tablist" aria-label="Report view" onKeyDown={moveTab}>
          {([['preview', 'Preview', Eye], ['edit', 'Edit', Pencil]] as const).map(([each, label, Icon]) => (
            <button key={each} type="button" role="tab" id={`${panelId}-${each}`} aria-controls={panelId} aria-selected={mode === each}
              tabIndex={mode === each ? 0 : -1} disabled={drafting} onClick={() => setMode(each)}>
              <Icon size={14} aria-hidden="true" />{label}
            </button>
          ))}
        </div>
        <span className="cal-sheet__space" />
        <Button size="sm" variant="ghost" type="button" pending={asking} disabled={drafting} title="Draft it fresh from the record" onClick={writeAgain}>
          <RotateCcw size={14} aria-hidden="true" />Write again
        </Button>
        <ReportCopyButton text={text} />
      </div>
      {confirm && (
        <div className="cal-sheet__confirm" role="alertdialog" aria-label="Write again">
          <RotateCcw size={14} className="cal-sheet__confirm-icon" aria-hidden="true" />
          <span className="cal-sheet__confirm-text">A fresh draft replaces your changes.</span>
          <Button size="sm" variant="outline" type="button" onClick={() => setConfirm(false)}>Keep mine</Button>
          <Button size="sm" type="button" onClick={again}>Write again</Button>
        </div>
      )}
      <div className="cal-sheet__body" id={panelId} role="tabpanel" aria-labelledby={`${panelId}-${mode}`}>
        {editing
          ? <textarea className="cal-sheet__text" aria-label="Report" value={text} readOnly={asking} spellCheck={false} rows={text.split('\n').length + 2}
            onChange={event => change(event.target.value)} />
          : <div className="cal-report">{reportBlocks(report, text).map((block, index) => <BlockView key={index} block={block} onTryAgain={writeAgain} />)}</div>}
      </div>
      <div className="cal-sheet__foot">
        {changed !== null && !drafting && (
          <span className="cal-sheet__note" title="Drafted from the record on your model. The lists come straight from the record.">
            <Sparkle size={12} aria-hidden="true" />{changed ? 'Summary drafted by the Assistant, changed by you' : 'Summary drafted by the Assistant'}
          </span>
        )}
        <span className="cal-sheet__saved">
          <SaveIcon size={12} aria-hidden="true" />{saveText}
        </span>
      </div>
    </aside></div>
  );
}

export function BlockView({ block, onTryAgain }: { block: Block; onTryAgain: () => void }): React.JSX.Element {
  const settings = settingsRoute('models');
  switch (block.kind) {
    case 'h1': return <h2 className="cal-report__title">{block.text}</h2>;
    case 'note': return <div className="cal-report__note">{block.text}</div>;
    case 'drafting': return (
      <div className="cal-report__skel">
        <span style={{ width: '96%' }} /><span style={{ width: '88%' }} /><span style={{ width: '54%' }} />
        <span className="cal-report__writing"><Spinner size={12} />Writing the summary. You can leave this page; it keeps going.</span>
      </div>
    );
    case 'no-model': return (
      <div className="cal-report__quiet">
        No summary: sign in to a model to have one drafted. <a href={settings} onClick={event => { event.preventDefault(); window.location.hash = settings; }}>Settings</a>
      </div>
    );
    case 'failed': return (
      <div className="cal-report__quiet is-row"><span>The summary couldn’t be drafted.</span><button type="button" className="cal-report__retry" onClick={onTryAgain}>Try again</button></div>
    );
    case 'summary': return (
      <div className="cal-report__p">
        {block.drafted && <span className="cal-report__drafted" title={block.changed ? 'Drafted by the Assistant, changed by you' : 'Drafted by the Assistant'}>
          <Sparkle size={12} aria-hidden="true" />
        </span>}
        {block.bullets
          ? <ul className="cal-report__bullets">{block.lines.map((line, index) => <li key={index}><Segments segments={line} /></li>)}</ul>
          : block.lines.map((line, index) => <p key={index}><Segments segments={line} /></p>)}
      </div>
    );
    case 'p': return <div className="cal-report__p"><Segments segments={block.segments} /></div>;
    case 'h2': return <div className="cal-report__h2"><span>{block.text}</span><span className="cal-report__count">{block.count > 1 ? block.count : ''}</span></div>;
    case 'li': return <div className="cal-report__li"><span className="cal-report__dot" /><span className="cal-report__line"><Segments segments={block.segments} /></span></div>;
  }
}

function Segments({ segments }: { segments: Segment[] }): ReactNode {
  return segments.map((segment, index) => {
    if (segment.kind === 'muted') return <span key={index} className="cal-report__lead">{segment.text}</span>;
    if (segment.kind === 'link') {
      const href = segment.href ?? '';
      return <a key={index} href={href} onClick={event => { event.preventDefault(); void window.bridge.openInAppBrowser(href); }}>{segment.text}</a>;
    }
    if (segment.kind === 'person') return <span key={index} className="cal-person"><Avatar login={segment.text} size={16} className="cal-avatar" />{segment.text}</span>;
    return <span key={index}>{segment.text}</span>;
  });
}
