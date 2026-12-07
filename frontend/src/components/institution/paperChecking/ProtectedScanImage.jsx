import { useState, useEffect } from 'react';
import api from '../../../lib/api.js';

/**
 * Loads an institution-isolated scan image through the authenticated API client
 * so Bearer/cookie auth works without exposing raw public /uploads URLs.
 */
export default function ProtectedScanImage({ src, alt, className = '' }) {
  const [blobUrl, setBlobUrl] = useState(null);

  useEffect(() => {
    let active = true;
    let createdUrl = null;
    if (!src) {
      setBlobUrl(null);
      return () => {};
    }

    if (src.startsWith('data:') || src.startsWith('blob:')) {
      setBlobUrl(src);
      return () => {};
    }

    // Strip leading /api since axios baseURL already includes /api
    const apiPath = src.startsWith('/api/') ? src.slice(4) : src;
    api
      .get(apiPath, { responseType: 'blob' })
      .then((res) => {
        if (!active) return;
        createdUrl = window.URL.createObjectURL(res.data);
        setBlobUrl(createdUrl);
      })
      .catch(() => {
        if (active) setBlobUrl(src);
      });

    return () => {
      active = false;
      if (createdUrl) window.URL.revokeObjectURL(createdUrl);
    };
  }, [src]);

  if (!blobUrl) {
    return <div className="text-[11px] text-slate-400 p-4 text-center">Loading protected scan...</div>;
  }

  return <img src={blobUrl} alt={alt} decoding="async" className={className} />;
}
