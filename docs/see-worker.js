import { Vision } from './vision.js?v=3';
const vision = new Vision();
onmessage = async ({ data }) => {
  if (data.load) {
    try { await vision.load(); postMessage({ ready: true }); } catch (e) { postMessage({ failed: String(e?.message ?? e) }); }
    return;
  }
  try { postMessage({ ...await vision.look(data), info: data.info }); } catch (e) { postMessage({ error: String(e?.message ?? e), info: data.info }); }
};
