import React, { useEffect, useState } from 'react';

/**
 * Safely manages an Object URL for a Blob and guarantees URL.revokeObjectURL on change/unmount.
 */
export function useBlobUrl(blob: Blob | null | undefined): string | null {
  const [url, setUrl] = useState<string | null>(null);

  useEffect(() => {
    if (!blob || blob.size === 0) {
      setUrl(null);
      return;
    }
    const objectUrl = URL.createObjectURL(blob);
    setUrl(objectUrl);
    return () => {
      URL.revokeObjectURL(objectUrl);
    };
  }, [blob]);

  return url;
}

export interface BlobImageProps extends Omit<React.ImgHTMLAttributes<HTMLImageElement>, 'src'> {
  blob: Blob | null | undefined;
  fallback?: React.ReactNode;
}

export const BlobImage: React.FC<BlobImageProps> = ({ blob, fallback = null, alt = '', ...rest }) => {
  const url = useBlobUrl(blob);
  if (!url) return React.createElement(React.Fragment, null, fallback);
  return React.createElement('img', { src: url, alt, ...rest });
};
