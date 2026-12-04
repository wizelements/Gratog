'use client';

import { Package, RotateCcw } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { ModelViewerElement } from '@google/model-viewer';

type Props = {
  model: string;
  name: string;
  children: ReactNode;
};

export default function ProductViewer({ model, name, children }: Props) {
  const [state, setState] = useState<'photo' | 'loading' | 'ready' | 'unavailable'>('photo');
  const host = useRef<HTMLDivElement>(null);
  const viewer = useRef<ModelViewerElement | null>(null);
  const opened = state === 'loading' || state === 'ready';

  useEffect(() => {
    const container = host.current;
    if (!opened || !container) return;

    let active = true;
    const showUnavailable = () => { if (active) setState('unavailable'); };
    const timeout = window.setTimeout(showUnavailable, 15_000);

    async function load() {
      await import('@google/model-viewer');
      if (!active || !container) return;

      // Keep the photograph visible while the browser loads the renderer and model.
      const element = document.createElement('model-viewer') as ModelViewerElement;
      viewer.current = element;
      element.addEventListener('load', () => {
        window.clearTimeout(timeout);
        if (active) setState('ready');
      }, { once: true });
      element.addEventListener('error', showUnavailable);
      element.alt = `Rotatable packaging study for ${name}`;
      element.cameraControls = true;
      element.interactionPrompt = 'none';
      element.touchAction = 'pan-y';
      element.disableZoom = true;
      element.shadowIntensity = 0.75;
      element.cameraOrbit = '0deg 82deg auto';
      element.setAttribute('loading', 'eager');
      element.style.cssText = 'display:block;width:100%;height:100%;';
      element.src = model;
      container.append(element);
    }

    load().catch(showUnavailable);
    return () => {
      active = false;
      window.clearTimeout(timeout);
      viewer.current?.removeEventListener('error', showUnavailable);
      viewer.current = null;
      container.replaceChildren();
    };
  }, [opened, model, name]);

  function rotate(degrees: number) {
    const element = viewer.current;
    if (!element) return;
    const { theta, phi, radius } = element.getCameraOrbit();
    element.cameraOrbit = `${theta + degrees * Math.PI / 180}rad ${phi}rad ${radius}m`;
    element.jumpCameraToGoal();
  }

  return (
    <div className="space-y-3">
      <div className="relative">
        <div inert={state === 'ready'} className={state === 'ready' ? 'invisible' : ''}>{children}</div>
        <div
          ref={host}
          inert={state !== 'ready'}
          aria-hidden={state !== 'ready'}
          className={`absolute inset-0 overflow-hidden rounded-2xl bg-gradient-to-b from-[#e7ead9] to-[#cbd6bc] ${state === 'ready' ? '' : 'invisible pointer-events-none'}`}
        />
      </div>
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          aria-pressed={opened}
          onClick={() => setState(opened ? 'photo' : 'loading')}
          className="inline-flex min-h-11 items-center gap-2 rounded-full border border-emerald-900/30 bg-white px-4 font-semibold text-emerald-950 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"
        >
          <Package size={18} aria-hidden="true" />
          {opened ? 'Show product photo' : 'View 3D packaging study'}
        </button>
        {state === 'ready' && (
          <>
            <button type="button" aria-label="Rotate left" onClick={() => rotate(-30)} className="grid size-11 place-items-center rounded-full border border-emerald-900/30 bg-white text-emerald-950">
              <RotateCcw size={18} aria-hidden="true" />
            </button>
            <button type="button" aria-label="Rotate right" onClick={() => rotate(30)} className="grid size-11 place-items-center rounded-full border border-emerald-900/30 bg-white text-emerald-950">
              <RotateCcw size={18} className="-scale-x-100" aria-hidden="true" />
            </button>
          </>
        )}
      </div>
      <p className="text-sm text-stone-700" role="status">
        {state === 'loading' && 'Loading the interactive model…'}
        {state === 'unavailable' && 'The 3D view is unavailable on this device. The product photo is shown above.'}
        {state === 'ready' && 'Packaging study. Dimensions, cap and label artwork are pending merchant review.'}
      </p>
    </div>
  );
}
