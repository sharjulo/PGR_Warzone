const offlineStore = (() => {
  // Capture the distributable page before the app renders a view or attaches a dialog.
  const template = document.documentElement.cloneNode(true);
  const seed = template.querySelector("#offline-data");
  const fileUrl = new URL(location.href);
  fileUrl.hash = "";
  fileUrl.search = "";
  const fileKey = JSON.stringify([fileUrl.href, seed.dataset.snapshot]);
  const backupLimit = 20;
  const sessionVersions = [];
  let loadedRevision = null;
  let connection;
  let sessionOnly = false;
  let openedBefore = false;

  function database() {
    if (connection) return connection;
    connection = new Promise((resolve, reject) => {
      if (!window.indexedDB) {
        sessionOnly = true;
        resolve(null);
        return;
      }
      const request = indexedDB.open("pgr-warzone-offline", 1);
      request.onupgradeneeded = () => request.result.createObjectStore("versions");
      request.onerror = () => reject(request.error);
      let blocked = false;
      request.onblocked = () => {
        blocked = true;
        reject(new Error("请关闭其他作战台窗口后重试读取"));
      };
      request.onsuccess = () => {
        const db = request.result;
        if (blocked) {
          db.close();
          return;
        }
        openedBefore = true;
        db.onversionchange = () => {
          db.close();
          connection = null;
        };
        db.onclose = () => { connection = null; };
        resolve(db);
      };
    }).catch((error) => {
      if (!openedBefore && ["SecurityError", "InvalidStateError", "NotAllowedError", "QuotaExceededError", "UnknownError"].includes(error.name)) {
        sessionOnly = true;
        return null;
      }
      connection = null;
      throw error;
    });
    return connection;
  }

  // Keys are [file identity, revision, timestamp]. The history list needs only the keys.
  function revisions(first = 0, last = Number.MAX_SAFE_INTEGER) {
    return IDBKeyRange.bound([fileKey, first, 0], [fileKey, last, Number.MAX_SAFE_INTEGER]);
  }

  function read(db, select) {
    return new Promise((resolve, reject) => {
      const request = select(db.transaction("versions").objectStore("versions"));
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }

  async function load() {
    const db = await database();
    let current = sessionVersions.at(-1);
    if (db) {
      const cursor = await read(db, (store) => store.openCursor(revisions(), "prev"));
      current = cursor && { id: cursor.key[1], data: cursor.value };
    }
    let data;
    try {
      data = validateOfflineDataset(current ? structuredClone(current.data) : JSON.parse(seed.textContent));
    } catch (error) {
      const reason = error instanceof SyntaxError ? "无法识别资料格式" : error.message;
      throw new Error(`${current ? "已保存的资料" : "文件内置资料"}无法读取：${reason}`);
    }
    loadedRevision = current?.id ?? 0;
    return data;
  }

  function checkRevision(actual, expected) {
    if (actual !== expected) throw new Error("资料版本已变化，请先重新载入资料，再进行编辑");
  }

  function commit(db, data, expected, timestamp) {
    return new Promise((resolve, reject) => {
      const transaction = db.transaction("versions", "readwrite");
      const store = transaction.objectStore("versions");
      const latest = store.openKeyCursor(revisions(), "prev");
      let failure;
      latest.onsuccess = () => {
        try {
          const id = latest.result?.key[1] ?? 0;
          checkRevision(id, expected);
          if (!latest.result) store.add(JSON.parse(seed.textContent), [fileKey, 0, timestamp]);
          store.add(data, [fileKey, id + 1, timestamp]);
          if (id >= backupLimit) store.delete(revisions(0, id - backupLimit));
        } catch (error) {
          failure = error;
          transaction.abort();
        }
      };
      transaction.oncomplete = resolve;
      transaction.onabort = () => reject(failure || transaction.error || new Error("浏览器中止了本次保存"));
    });
  }

  async function save(draft) {
    const data = validateOfflineDataset(structuredClone(draft));
    const expected = loadedRevision;
    const timestamp = Date.now();
    const db = await database();
    if (db) {
      await commit(db, data, expected, timestamp);
    } else {
      checkRevision(sessionVersions.at(-1)?.id ?? 0, expected);
      if (!sessionVersions.length) sessionVersions.push({ id: 0, timestamp, data: JSON.parse(seed.textContent) });
      sessionVersions.push({ id: expected + 1, timestamp, data: structuredClone(data) });
      if (sessionVersions.length > backupLimit + 1) sessionVersions.shift();
    }
    loadedRevision = expected + 1;
    return data;
  }

  async function listBackups() {
    const db = await database();
    const entries = db
      ? (await read(db, (store) => store.getAllKeys(revisions()))).map(([, id, timestamp]) => ({ id, timestamp }))
      : sessionVersions;
    return entries.slice(0, -1).reverse().map(({ id, timestamp }) => ({ id, savedAt: new Date(timestamp).toISOString() }));
  }

  async function readBackup(id) {
    const db = await database();
    const data = db
      ? await read(db, (store) => store.get(revisions(id, id)))
      : sessionVersions.find((version) => version.id === id)?.data;
    if (!data) throw new Error("找不到这份备份，请重新打开备份列表");
    return validateOfflineDataset(structuredClone(data));
  }

  function exportHtml(data) {
    const page = template.cloneNode(true);
    const embedded = page.querySelector("#offline-data");
    embedded.dataset.snapshot = crypto.getRandomValues(new Uint32Array(4)).join("-");
    embedded.textContent = JSON.stringify(data).replaceAll("<", "\\u003c");
    const blob = new Blob(["<!doctype html>\n", page.outerHTML], { type: "text/html;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.download = "PGR-Warzone.html";
    link.href = url;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return { load, save, listBackups, readBackup, exportHtml, get sessionOnly() { return sessionOnly; } };
})();
