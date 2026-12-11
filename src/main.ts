import './styles.css';
import { App } from './app';
import { loadManifest } from './board/sprites';
import type { CameraOptions } from './board/projection';

async function start(): Promise<void> {
  const root = document.getElementById('app')!;
  try {
    const manifest = await loadManifest();
    new App(root, manifest, cameraFromUrl());
    root.dataset.ready = 'true';
  } catch (err) {
    root.textContent = 'Could not load the game assets. Please reload the page.';
    console.error(err);
  }
}
/**
 * Camera tuning from the address bar, e.g. ?tilt=24&ntilt=20&scale=0.66&dist=3.
 * Only for trying angles; the defaults live in src/board/projection.ts.
 */
function cameraFromUrl(): Partial<CameraOptions> {
  const q = new URLSearchParams(location.search);
  const num = (k: string, lo: number, hi: number) => {
    const v = Number(q.get(k));
    return q.has(k) && Number.isFinite(v) && v >= lo && v <= hi ? v : undefined;
  };
  const out: Partial<CameraOptions> = {};
  const tilt = num('tilt', 0, 60), ntilt = num('ntilt', 0, 60), scale = num('scale', 0.3, 1), foot = num('foot', 0, 0.45), dist = num('dist', 1.2, 10);
  if (tilt !== undefined) out.tiltDeg = tilt;
  if (ntilt !== undefined) out.narrowTiltDeg = ntilt;
  if (scale !== undefined) out.pieceScale = scale;
  if (dist !== undefined) out.distance = dist;
  if (foot !== undefined) out.footForward = foot;
  return out;
}

void start();
