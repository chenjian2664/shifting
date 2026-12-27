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
import { Activity, useEffect, useRef, useState, type ReactNode } from 'react';
import { afterMotion } from './afterMotion';
import { CardKey } from './closeCards';
import type { ZoomedReference } from './githubReference';
import { layerKey } from './screenHistory';
import { LayerCovered } from './Zoom';

/** One card over the page. Closed, it stops at once, and its picture stays for its way out (css/zoom.css). */
function ZoomLayer({ card, open, under, inert, onGone, children }: { card: string; open: boolean; /** Another card lies on it. */ under: boolean; inert: boolean; onGone: () => void; children: ReactNode }) {
  const layer = useRef<HTMLDivElement>(null);
  const gone = useRef(onGone);
  gone.current = onGone;
  useEffect(() => open ? undefined : afterMotion(layer.current?.firstElementChild, () => gone.current()), [open]);
  return <div ref={layer} className="zoom-layer" style={{ display: 'contents' }} data-card={card} data-kept={open ? undefined : ''} data-under={under ? '' : undefined} inert={inert || !open}>
    <Activity mode={open ? 'visible' : 'hidden'}><div className="zoom-layer__card" style={{ display: 'contents' }}>{children}</div></Activity>
  </div>;
}

/**
 * The cards over the page, the one opened last on top. One that closes is drawn until it has left; opened again meanwhile, it turns round and is the
 * same card, with everything in it as it was.
 */
export function ZoomLayers({ layers, covered, behind, children }: {
  layers: ZoomedReference[];
  /** Something is drawn above all of them, so their dialogs give way. */
  covered: boolean;
  /** A web page covers them. */
  behind: boolean;
  children: (layer: ZoomedReference) => ReactNode;
}) {
  const [drawn, setDrawn] = useState(layers);
  const cards = [...layers], placeOf = (card: ZoomedReference) => cards.findIndex(each => layerKey(each) === layerKey(card));
  // One on its way out stays where it lay, so what opens meanwhile lies over it.
  drawn.forEach((card, index) => { if (placeOf(card) < 0) cards.splice(index === 0 ? 0 : placeOf(drawn[index - 1]) + 1, 0, card); });
  if (cards.length !== drawn.length || cards.some((card, index) => card !== drawn[index])) setDrawn(cards);
  return <>{cards.map(card => {
    const key = layerKey(card), open = layers.includes(card), under = open && card !== layers.at(-1);
    return <LayerCovered.Provider key={key} value={covered || under}>
      <ZoomLayer card={key} open={open} under={under} inert={under || behind} onGone={() => setDrawn(current => current.filter(each => layerKey(each) !== key))}>
        <CardKey.Provider value={key}>{children(card)}</CardKey.Provider>
      </ZoomLayer>
    </LayerCovered.Provider>;
  })}</>;
}
