import { SceneTracker, toGrey } from './track.js?v=3';
const tracker = new SceneTracker();
let canvas = null, ctx = null;
onmessage = ({ data: { bitmap, time } }) => {
  const W = bitmap.width, H = bitmap.height;
  if (!canvas || canvas.width !== W || canvas.height !== H) { canvas = new OffscreenCanvas(W, H); ctx = canvas.getContext('2d', { willReadFrequently: true }); }
  ctx.drawImage(bitmap, 0, 0); bitmap.close();
  postMessage({ ...tracker.step(toGrey(ctx.getImageData(0, 0, W, H).data, W, H)), time });
};
