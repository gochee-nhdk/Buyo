import React, { useEffect, useRef, useState } from 'react';

/**
 * Safely manages an Object URL for a Blob and guarantees URL.revokeObjectURL on change/unmount.
 */
export function useBlobUrl(blob: Blob | null | undefined, enabled = true): string | null {
  const [url, setUrl] = useState<string | null>(null);

  useEffect(() => {
    if (!enabled || !blob || blob.size === 0) {
      setUrl(null);
      return;
    }
    const objectUrl = URL.createObjectURL(blob);
    setUrl(objectUrl);
    return () => {
      URL.revokeObjectURL(objectUrl);
    };
  }, [blob, enabled]);

  return url;
}

export interface BlobImageProps extends Omit<React.ImgHTMLAttributes<HTMLImageElement>, 'src'> {
  blob: Blob | null | undefined;
  fallback?: React.ReactNode;
}

export const BlobImage: React.FC<BlobImageProps> = ({ blob, fallback = null, alt = '', ...rest }) => {
  const url = useBlobUrl(blob, true);
  if (!url) return React.createElement(React.Fragment, null, fallback);
  return React.createElement('img', { src: url, alt, ...rest });
};

export interface LazyBlobImageProps extends BlobImageProps {
  /** Viewport margin for IntersectionObserver pre-loading */
  rootMargin?: string;
  /** Minimum height placeholder while off-screen */
  placeholderClassName?: string;
}

/**
 * Memory-safe virtualized Blob image: only creates an ObjectURL when the image is near
 * the viewport and immediately revokes it when scrolled far out of view or unmounted.
 */
export const LazyBlobImage: React.FC<LazyBlobImageProps> = ({
  blob,
  fallback = null,
  alt = '',
  rootMargin = '400px 0px',
  placeholderClassName,
  className,
  style,
  ...rest
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [isVisible, setIsVisible] = useState<boolean>(() => typeof IntersectionObserver === 'undefined');

  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined') {
      setIsVisible(true);
      return;
    }
    const el = containerRef.current;
    if (!el) return;

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          setIsVisible(entry.isIntersecting);
        }
      },
      { rootMargin }
    );
    observer.observe(el);
    return () => {
      observer.disconnect();
    };
  }, [rootMargin]);

  const url = useBlobUrl(blob, isVisible);

  return React.createElement(
    'div',
    { ref: containerRef, className: placeholderClassName || 'w-full h-full' },
    url
      ? React.createElement('img', { src: url, alt, className, style, ...rest })
      : React.createElement(React.Fragment, null, fallback)
  );
};
