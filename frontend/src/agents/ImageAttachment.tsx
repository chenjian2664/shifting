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

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ChevronLeft, ChevronRight, Maximize, Minus, Plus, X } from 'lucide-react';

export function ImageAttachment({ name, url, loadOriginal, compact = false }: {
  name: string;
  url: string;
  loadOriginal?: () => Promise<Blob>;
  compact?: boolean;
}) {
  const [open, setOpen] = useState(false);
  return <>
    <button type="button" className="agt-image-button" aria-label={`Preview image ${name}`} title="Click to enlarge" onClick={() => setOpen(true)}>
      <img className={compact ? 'agt-thumb' : 'agt-image'} src={url} alt={name} />
    </button>
    {open && <ImageViewer name={name} url={url} loadOriginal={loadOriginal} onClose={() => setOpen(false)} />}
  </>;
}

/** No picture with more is drawn: a small file can claim to be one that takes gigabytes. */
export const MOST_PIXELS = 100_000_000;

/** A picture, large. Another `url` shows that one in its place, with its own `loadOriginal`. */
export function ImageViewer({ name, url, loadOriginal, original, who, tools, around, cover, onClose }: {
  name: string;
  url: string;
  loadOriginal?: () => Promise<Blob>;
  /** The original's size, so the picture has it from the start. */
  original?: { width: number; height: number };
  /** At the bar's ends: whose picture it is, and what else can be done with it. */
  who?: ReactNode;
  tools?: ReactNode;
  /** For one of several: the ways to those beside it, and which one it is. */
  around?: { before?: () => void; next?: () => void; at: ReactNode };
  /** Stands in the picture's place. */
  cover?: ReactNode;
  onClose: () => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const imageRef = useRef<HTMLImageElement>(null);
  const [scale, setScale] = useState<number | null>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [originalUrl, setOriginalUrl] = useState<string | null>(null);
  const [originalState, setOriginalState] = useState(loadOriginal === undefined ? 'ready' : 'loading');
  const [shown, setShown] = useState(url);
  if (shown !== url) {
    setShown(url);
    setSize({ width: 0, height: 0 });
    setScale(null);
    setOriginalUrl(null);
    setOriginalState(loadOriginal === undefined ? 'ready' : 'loading');
  }
  const minimumScale = 1 / Math.max(size.width, size.height, 1);
  useEffect(() => {
    const dialog = dialogRef.current;
    dialog?.showModal();
    closeRef.current?.focus();
    return () => { dialog?.close(); };
  }, []);

  useEffect(() => {
    if (loadOriginal === undefined) return;
    let active = true;
    let ownedUrl: string | null = null;
    void (async () => {
      try {
        const original = await loadOriginal();
        if (!active) return;
        ownedUrl = URL.createObjectURL(original);
        setOriginalUrl(ownedUrl);
        setOriginalState('ready');
      }
      catch {
        if (active) setOriginalState('unavailable');
      }
    })();
    return () => {
      active = false;
      if (ownedUrl !== null) URL.revokeObjectURL(ownedUrl);
    };
  }, [loadOriginal]);

  const zoom = (factor: number) => {
    const image = imageRef.current;
    if (image === null || image.naturalWidth === 0) return;
    setScale(Math.max(minimumScale, Math.min(8, (scale ?? image.getBoundingClientRect().width / image.naturalWidth) * factor)));
  };

  return (
    <dialog
      ref={dialogRef}
      className={`agt-image-viewer${around === undefined ? '' : ' is-one-of-several'}`}
      aria-label={`Image preview ${name}`}
      onClose={(event) => { if (!event.currentTarget.open) onClose(); }}
      onClick={(event) => { if (event.target === event.currentTarget) dialogRef.current?.close(); }}
      onKeyDown={(event) => {
        event.stopPropagation();
        const go = event.key === 'ArrowLeft' ? around?.before : event.key === 'ArrowRight' ? around?.next : undefined;
        if (go === undefined) return;
        event.preventDefault();
        go();
      }}
    >
      <div className="agt-image-viewer__toolbar">
        {who}
        <button type="button" aria-label="Zoom out" title="Zoom out" disabled={originalState === 'loading' || (scale !== null && scale <= minimumScale)} onClick={() => zoom(0.8)}><Minus aria-hidden="true" /></button>
        <button type="button" aria-label="Actual size" title="Actual size" disabled={originalState === 'loading'} onClick={() => setScale(1)}>{scale === null ? 'Fit' : `${Math.round(scale * 100)}%`}</button>
        <button type="button" aria-label="Zoom in" title="Zoom in" disabled={originalState === 'loading' || (scale !== null && scale >= 8)} onClick={() => zoom(1.25)}><Plus aria-hidden="true" /></button>
        <button type="button" aria-label="Fit image to window" title="Fit to window" aria-pressed={scale === null} onClick={() => setScale(null)}><Maximize aria-hidden="true" /></button>
        {originalState !== 'ready' && cover === undefined && <span role="status">{originalState === 'loading' ? 'Loading original…' : 'Original unavailable'}</span>}
        {tools}
        <button ref={closeRef} type="button" className="agt-image-viewer__close" aria-label="Close image preview" title="Close (Esc)" onClick={() => dialogRef.current?.close()}><X aria-hidden="true" /></button>
      </div>
      <div className="agt-image-viewer__canvas" onClick={(event) => { if (event.target === event.currentTarget) dialogRef.current?.close(); }}>
        {cover ?? <img
          ref={imageRef}
          src={originalUrl ?? url}
          alt={name}
          width={original?.width}
          height={original?.height}
          className={scale === null ? 'is-fit' : undefined}
          // Chromium draws nothing of a hidden one, but says how large it is.
          style={size.width === 0 || size.width * size.height > MOST_PIXELS ? { visibility: 'hidden' } : scale === null ? undefined : { width: size.width * scale }}
          onLoad={(event) => setSize({ width: event.currentTarget.naturalWidth, height: event.currentTarget.naturalHeight })}
        />}
      </div>
      {around !== undefined && <>
        <button type="button" className="agt-image-viewer__side" aria-label="The picture before" title="The picture before (←)" disabled={around.before === undefined} onClick={around.before}><ChevronLeft aria-hidden="true" /></button>
        <button type="button" className="agt-image-viewer__side is-next" aria-label="The next picture" title="The next picture (→)" disabled={around.next === undefined} onClick={around.next}><ChevronRight aria-hidden="true" /></button>
        <div className="agt-image-viewer__at" role="status">{around.at}</div>
      </>}
    </dialog>
  );
}
