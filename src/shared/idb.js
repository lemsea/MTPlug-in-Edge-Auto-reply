(function (root) {
  'use strict';

  const MT = (root.MTPlugin = root.MTPlugin || {});
  const DB_NAME = 'MTPluginQRDB';
  const DB_VERSION = 1;
  const STORE_NAME = 'qrImages';

  function openQrDb() {
    return new Promise((resolve, reject) => {
      if (typeof indexedDB === 'undefined') {
        reject(new Error('IndexedDB is unavailable in this context'));
        return;
      }
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = (event) => {
        const db = event.target.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: 'key' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error || new Error('Failed to open IndexedDB'));
    });
  }

  function fileToDataUrl(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(reader.error || new Error('Failed to read file'));
      reader.readAsDataURL(file);
    });
  }

  async function saveQrImage(key, fileOrPayload) {
    if (!key) throw new Error('QR image key is required');
    let record;
    if (typeof File !== 'undefined' && fileOrPayload instanceof File) {
      const dataUrl = await fileToDataUrl(fileOrPayload);
      record = {
        key,
        dataUrl,
        fileName: fileOrPayload.name || `${key}.png`,
        mimeType: fileOrPayload.type || 'image/png',
        updatedAt: Date.now()
      };
    } else if (fileOrPayload && typeof fileOrPayload === 'object' && fileOrPayload.dataUrl) {
      record = {
        key,
        dataUrl: fileOrPayload.dataUrl,
        fileName: fileOrPayload.fileName || `${key}.png`,
        mimeType: fileOrPayload.mimeType || 'image/png',
        updatedAt: Date.now()
      };
    } else {
      throw new Error('Invalid QR image payload');
    }

    const db = await openQrDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      store.put(record);
      tx.oncomplete = () => {
        db.close();
        resolve(record);
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error || new Error('Failed to save QR image'));
      };
    });
  }

  async function getQrImage(key) {
    if (!key) return null;
    const db = await openQrDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(key);
      req.onsuccess = () => {
        db.close();
        resolve(req.result || null);
      };
      req.onerror = () => {
        db.close();
        reject(req.error || new Error('Failed to read QR image'));
      };
    });
  }

  async function deleteQrImage(key) {
    if (!key) return;
    const db = await openQrDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(key);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error || new Error('Failed to delete QR image'));
      };
    });
  }

  async function listQrImages() {
    const db = await openQrDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).getAll();
      req.onsuccess = () => {
        db.close();
        resolve(req.result || []);
      };
      req.onerror = () => {
        db.close();
        reject(req.error || new Error('Failed to list QR images'));
      };
    });
  }

  function dataUrlToFile(dataUrl, fileName = 'wechat_qr.png', mimeType = 'image/png') {
    const parts = String(dataUrl || '').split(',');
    if (parts.length < 2) {
      throw new Error('Invalid data URL');
    }
    const mimeMatch = /data:([^;]+);/.exec(parts[0]);
    const finalMime = (mimeMatch && mimeMatch[1]) || mimeType;
    const binary = atob(parts[1]);
    const len = binary.length;
    const bytes = new Uint8Array(len);
    for (let i = 0; i < len; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new File([bytes], fileName, { type: finalMime });
  }

  MT.IDB = {
    saveQrImage,
    getQrImage,
    deleteQrImage,
    listQrImages,
    dataUrlToFile
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = MT.IDB;
  }
})(typeof globalThis !== 'undefined' ? globalThis : self);
