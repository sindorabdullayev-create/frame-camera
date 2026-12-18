// Photos stay on this phone: the untouched picture plus the list of changes made to it.
let db;
const open = () => db ??= new Promise((ok, no) => {
  const q = indexedDB.open('frame', 1);
  q.onupgradeneeded = () => q.result.createObjectStore('shots', { keyPath: 'id' });
  q.onsuccess = () => ok(q.result); q.onerror = () => no(q.error);
});
const run = async (mode, work) => {
  const t = (await open()).transaction('shots', mode), q = work(t.objectStore('shots'));
  return new Promise((ok, no) => { t.oncomplete = () => ok(q.result); t.onerror = t.onabort = () => no(t.error); });
};
export const store = {
  all: async () => (await run('readonly', s => s.getAll())).map(r => ({ id: r.id, edit: r.edit ?? { look: 'asl' }, blob: new Blob([r.bytes], { type: 'image/jpeg' }) })),
  put: async shot => { const bytes = await shot.blob.arrayBuffer(); return run('readwrite', s => s.put({ id: shot.id, bytes, edit: shot.edit })); },
  remove: id => run('readwrite', s => s.delete(id)),
};
