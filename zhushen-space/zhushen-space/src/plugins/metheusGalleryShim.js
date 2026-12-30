// The sandbox has an opaque origin. Expose only the one database and the
// four operations used by the image script, never the host's IndexedDB.
function createMetheusGallery(request) {
  function pending(run) {
    const req = { result: undefined, error: null };
    Promise.resolve().then(run).then(result => {
      req.result = result;
      req.onsuccess?.({ target: req });
    }, error => {
      req.error = error instanceof Error ? error : Error(String(error));
      req.onerror?.({ target: req });
    });
    return req;
  }

  const db = {
    version: 1,
    objectStoreNames: { contains: name => name === 'images' },
    transaction(name, mode = 'readonly') {
      if (name !== 'images' || (mode !== 'readonly' && mode !== 'readwrite')) {
        throw Error('不支持该画廊事务。');
      }
      function write(op, value) {
        if (mode !== 'readwrite') throw Error('当前画廊事务只读。');
        return pending(() => request(op, value));
      }
      return {
        objectStore(store) {
          if (store !== 'images') throw Error('找不到该画廊。');
          return {
            get: key => pending(() => request('get', key)),
            getAll: () => pending(() => request('getAll')),
            put: data => write('put', data),
            delete: key => write('delete', key),
          };
        },
      };
    },
  };
  return {
    open(name) {
      return pending(() => {
        if (name !== 'LocalDream_DB') throw Error('无法打开其他数据库。');
        return db;
      });
    },
  };
}
