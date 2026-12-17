// Bestanden en plaatjes uploaden naar Cloudinary (gratis plan, "unsigned" upload).
// Er is geen geheime sleutel nodig: alleen je cloud name en een unsigned upload preset.
import { CLOUDINARY } from './config.js';

const isSet = v => v && !String(v).startsWith('PLAK_HIER');
export const cloudinaryReady = () => isSet(CLOUDINARY.cloudName) && isSet(CLOUDINARY.uploadPreset);

/** Grote foto's verkleinen voor het uploaden: sneller en spaart je gratis Cloudinary-tegoed. */
export async function shrinkImage(file) {
  const t = file.type;
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(t) || file.size < 600 * 1024) return file;
  try {
    const bmp = await createImageBitmap(file);
    const scale = Math.min(1, 1920 / Math.max(bmp.width, bmp.height));
    const w = Math.max(1, Math.round(bmp.width * scale)), hgt = Math.max(1, Math.round(bmp.height * scale));
    const c = document.createElement('canvas');
    c.width = w; c.height = hgt;
    c.getContext('2d').drawImage(bmp, 0, 0, w, hgt);
    if (bmp.close) bmp.close();
    const outType = t === 'image/jpeg' ? 'image/jpeg' : 'image/webp';   // webp bewaart transparantie
    const blob = await new Promise(r => c.toBlob(r, outType, 0.85));
    if (!blob || blob.size >= file.size) return file;
    const base = (file.name || 'afbeelding').replace(/\.[^.]+$/, '') || 'afbeelding';
    return new File([blob], `${base}.${outType === 'image/jpeg' ? 'jpg' : 'webp'}`, { type: outType });
  } catch { return file; }
}

/** Upload één bestand. Resolve: { url, name, size, type }. onProgress krijgt 0..1. */
export function uploadFile(file, onProgress = () => {}) {
  return new Promise((resolve, reject) => {
    if (!cloudinaryReady()) return reject(new Error('Bestanden versturen is nog niet ingesteld (Cloudinary, zie README).'));
    const type = file.type || '';
    const kind = type.startsWith('image/') ? 'image' : (type.startsWith('video/') || type.startsWith('audio/')) ? 'video' : 'raw';
    const safe = (file.name || 'bestand').replace(/[^\w.\-]+/g, '_').slice(-80) || 'bestand';
    const id = `${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
    // Bij losse bestanden zit de bestandsnaam (met extensie) in de link, zodat downloaden de goede naam geeft.
    const publicId = kind === 'raw' ? `kkk/${id}_${safe}` : `kkk/${id}`;

    const fd = new FormData();
    fd.append('file', file);
    fd.append('upload_preset', CLOUDINARY.uploadPreset);
    fd.append('public_id', publicId);

    const xhr = new XMLHttpRequest();
    xhr.open('POST', `https://api.cloudinary.com/v1_1/${encodeURIComponent(CLOUDINARY.cloudName)}/${kind}/upload`);
    xhr.upload.onprogress = e => { if (e.lengthComputable) onProgress(e.loaded / e.total); };
    xhr.onerror = () => reject(new Error('Geen verbinding met Cloudinary.'));
    xhr.onload = () => {
      let json = {};
      try { json = JSON.parse(xhr.responseText); } catch { /* geen json */ }
      if (xhr.status >= 200 && xhr.status < 300 && json.secure_url) {
        resolve({ url: json.secure_url, name: file.name || 'bestand', size: file.size, type });
      } else {
        reject(new Error(json.error?.message || `Upload mislukt (${xhr.status}).`));
      }
    };
    xhr.send(fd);
  });
}

export function uploadErrorText(e) {
  const m = e?.message || 'Upload mislukt.';
  if (/preset/i.test(m)) return 'Cloudinary: upload preset niet gevonden of niet op "Unsigned" gezet. Zie README stap 4. (' + m + ')';
  if (/cloud.?name/i.test(m)) return 'Cloudinary: cloud name klopt niet. Controleer js/config.js.';
  if (/size|large/i.test(m)) return 'Dit bestand is te groot voor het gratis Cloudinary-plan.';
  return m;
}
