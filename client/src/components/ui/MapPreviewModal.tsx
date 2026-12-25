import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  SFMappinAndEllipse,
  SFArrowUpRightSquare,
  SFSquareOnSquare,
  SFCheckmark,
  SFLocationFill,
  SFExclamationmarkCircle
} from 'sf-symbols-lib';
import { CloseButton } from '@/components/ui/close-button';
import { AppleLiquidDialog } from '@/components/ui/AppleLiquidDialog';
import { sanitizeUrl } from '@/lib/sanitizeHtml';
import { StoreItem } from '@/types/workspace';
import toast from 'react-hot-toast';

export interface MapPreviewModalProps {
  isOpen: boolean;
  onClose: () => void;
  store: StoreItem | null;
}

/**
 * Normalizes and cleans Vietnamese addresses for optimal Google Maps geocoding.
 * Resolves building numbers and drops an exact pin instead of a district-level view.
 */
export function cleanAddressForMap(rawAddress: string): string {
  if (!rawAddress) return '';
  let str = rawAddress.trim();
  // O(n) trailing punctuation trim (zero-ReDoS)
  while (str.length > 0 && (str.endsWith('.') || str.endsWith(';') || str.endsWith(','))) {
    str = str.slice(0, -1);
  }
  str = str.trim();

  // Normalize common Vietnamese abbreviations
  str = str
    .replace(/\bTP\.?HCM\b|\bTPHCM\b|\bTP\.?\s*Hồ\s*Chí\s*Minh\b/gi, 'Hồ Chí Minh')
    .replace(/\bQ\.(\d+)\b/gi, 'Quận $1')
    .replace(/\bQ\.([A-Za-zÀ-ỹ]+)\b/gi, 'Quận $1')
    .replace(/\bP\.(\d+)\b/gi, 'Phường $1')
    .replace(/\bP\.([A-Za-zÀ-ỹ]+)\b/gi, 'Phường $1');

  // Check if any Vietnamese province or city is already present in the address
  const hasKnownProvince = /hồ chí minh|hà nội|đà nẵng|bình dương|đồng nai|cần thơ|hải phòng|vũng tàu|bà rịa|bình thuận|nha trang|khánh hòa|lâm đồng|đà lạt|long an|tiền giang|bến tre|vĩnh long|an giang|kiên giang|tây ninh|huế|quảng ninh/i.test(str);

  // Only default to Ho Chi Minh if no province or major city is mentioned
  if (!hasKnownProvince) {
    str += ', Hồ Chí Minh';
  }
  if (!/việt\s*nam|vietnam/i.test(str)) {
    str += ', Việt Nam';
  }

  return str;
}

/**
 * Extracts GPS coordinates, place queries, or CID from various Google Maps URL formats.
 */
export function extractFromGoogleMapsUrl(url: string): { coords?: string; place?: string } {
  if (!url || !url.trim()) return {};
  const trimmed = url.trim();

  // Pattern 1: @10.768123,106.689123
  const atMatch = trimmed.match(/@(-?\d+\.\d+),(-?\d+\.\d+)/);
  if (atMatch) {
    return { coords: `${atMatch[1]},${atMatch[2]}` };
  }

  // Pattern 2: !3d10.768123!4d106.689123 (Google Maps protobuf /data= URL)
  const protoMatch = trimmed.match(/!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/);
  if (protoMatch) {
    return { coords: `${protoMatch[1]},${protoMatch[2]}` };
  }

  // Pattern 3: ll=10.768123,106.689123 or q=10.768123,106.689123
  const llMatch = trimmed.match(/[?&](?:ll|q)=(-?\d+\.\d+),(-?\d+\.\d+)/);
  if (llMatch) {
    return { coords: `${llMatch[1]},${llMatch[2]}` };
  }

  // Pattern 4: /place/Place+Name/...
  const placeMatch = trimmed.match(/\/maps\/place\/([^/@?]+)/);
  if (placeMatch) {
    try {
      const place = decodeURIComponent(placeMatch[1].replace(/\+/g, ' ')).trim();
      if (place && !place.startsWith('http')) {
        return { place };
      }
    } catch {
      // Ignore malformed percent-encoding
    }
  }

  // Pattern 5: q=Text+Query
  const qMatch = trimmed.match(/[?&]q=([^&]+)/);
  if (qMatch) {
    try {
      const q = decodeURIComponent(qMatch[1].replace(/\+/g, ' ')).trim();
      if (q && !q.startsWith('http')) {
        return { place: q };
      }
    } catch {
      // Ignore malformed percent-encoding
    }
  }

  return {};
}

/**
 * Builds an OpenStreetMap embed URL from lat,lng coordinates (never blocked by X-Frame-Options).
 */
export function buildOsmEmbedUrl(coords: string): string | null {
  const parts = coords.split(',').map((n) => Number(n.trim()));
  if (parts.length !== 2 || !Number.isFinite(parts[0]) || !Number.isFinite(parts[1])) return null;
  const [lat, lng] = parts;
  const delta = 0.004;
  const bbox = `${(lng - delta).toFixed(6)},${(lat - delta).toFixed(6)},${(lng + delta).toFixed(6)},${(lat + delta).toFixed(6)}`;
  return `https://www.openstreetmap.org/export/embed.html?bbox=${encodeURIComponent(bbox)}&layer=mapnik&marker=${encodeURIComponent(`${lat},${lng}`)}`;
}

/**
 * Produces the optimal map embed URL with guaranteed pin marker.
 * Uses OpenStreetMap embed for GPS coordinates (immune to Google's X-Frame-Options: sameorigin),
 * and direct www.google.com/maps?...&output=embed for text addresses.
 */
export function getMapEmbedUrl(
  address: string,
  googleMaps?: string,
  storeCode?: string
): { url: string; osmUrl?: string | null; queryUsed: string; isCoordinates: boolean } {
  const extracted = extractFromGoogleMapsUrl(googleMaps || '');

  // 1. GPS coordinates -> OpenStreetMap embed (never blocked by X-Frame-Options)
  if (extracted.coords) {
    const osmUrl = buildOsmEmbedUrl(extracted.coords);
    return {
      url: osmUrl || `https://www.google.com/maps?q=${encodeURIComponent(extracted.coords)}&hl=vi&t=m&z=17&output=embed`,
      osmUrl,
      queryUsed: extracted.coords,
      isCoordinates: true,
    };
  }

  // 2. Try cleaned address with city + Vietnam
  if (address && address.trim()) {
    const cleanAddr = cleanAddressForMap(address);
    return {
      url: `https://www.google.com/maps?q=${encodeURIComponent(cleanAddr)}&hl=vi&t=m&z=17&output=embed`,
      queryUsed: cleanAddr,
      isCoordinates: false,
    };
  }

  // 3. Try extracted place name from URL
  if (extracted.place) {
    const query = `${extracted.place}, Việt Nam`;
    return {
      url: `https://www.google.com/maps?q=${encodeURIComponent(query)}&hl=vi&t=m&z=17&output=embed`,
      queryUsed: query,
      isCoordinates: false,
    };
  }

  // 4. Fallback: Search by Store Code
  if (storeCode && storeCode.trim()) {
    const fallbackQuery = `${storeCode.trim()}, Việt Nam`;
    return {
      url: `https://www.google.com/maps?q=${encodeURIComponent(fallbackQuery)}&hl=vi&t=m&z=16&output=embed`,
      queryUsed: fallbackQuery,
      isCoordinates: false,
    };
  }

  // 5. Ultimate fallback: Center on Ho Chi Minh City
  return {
    url: `https://www.google.com/maps?q=${encodeURIComponent('Hồ Chí Minh, Việt Nam')}&hl=vi&t=m&z=14&output=embed`,
    queryUsed: 'Hồ Chí Minh, Việt Nam',
    isCoordinates: false,
  };
}

/**
 * Fallback external Google Maps link
 */
export function getExternalMapUrl(address: string, googleMaps?: string, storeCode?: string): string {
  if (googleMaps && /^https?:\/\//i.test(googleMaps.trim())) {
    const safeUrl = sanitizeUrl(googleMaps.trim());
    if (safeUrl) return safeUrl;
  }
  const query = address ? cleanAddressForMap(address) : storeCode || '';
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`;
}

export const MapPreviewModal: React.FC<MapPreviewModalProps> = ({
  isOpen,
  onClose,
  store,
}) => {
  const [copied, setCopied] = useState(false);
  const [iframeLoading, setIframeLoading] = useState(true);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);

  const lastStoreRef = useRef<StoreItem | null>(null);
  if (store) {
    lastStoreRef.current = store;
  }
  const currentStore = store || lastStoreRef.current;

  // Reset loading state when store changes
  useEffect(() => {
    if (isOpen) {
      setIframeLoading(true);
      setCopied(false);
    }
  }, [isOpen, store]);

  const mapData = useMemo(() => {
    if (!currentStore) return null;
    return getMapEmbedUrl(currentStore.address, currentStore.googleMaps, currentStore.storeCode);
  }, [currentStore]);

  const externalUrl = currentStore ? getExternalMapUrl(currentStore.address, currentStore.googleMaps, currentStore.storeCode) : '';
  const hasNoAddress = !currentStore?.address?.trim() && !currentStore?.googleMaps?.trim();

  const handleCopyAddress = () => {
    const textToCopy = currentStore?.address?.trim() || currentStore?.googleMaps || '';
    if (!textToCopy) return;
    navigator.clipboard?.writeText(textToCopy).catch(() => {});
    setCopied(true);
    toast.success('Đã sao chép địa chỉ cửa hàng!', { id: 'copy-address' });
    if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    copyTimerRef.current = setTimeout(() => {
      setCopied(false);
      copyTimerRef.current = null;
    }, 2000);
  };

  if (!currentStore) return null;

  return (
    <AppleLiquidDialog
      isOpen={isOpen}
      onClose={onClose}
      zIndex={10010}
      title={currentStore ? `Bản đồ cửa hàng ${currentStore.storeCode}` : 'Bản đồ cửa hàng'}
      overlayClassName="pt-[max(0.75rem,env(safe-area-inset-top,0px))] pb-[max(0.75rem,env(safe-area-inset-bottom,0px))] pl-[max(0.75rem,env(safe-area-inset-left,0px))] pr-[max(0.75rem,env(safe-area-inset-right,0px))] sm:p-5 md:p-6"
      contentClassName="relative w-full max-w-4xl max-h-[calc(100dvh-env(safe-area-inset-top,0px)-env(safe-area-inset-bottom,0px)-24px)] sm:max-h-[90dvh] bg-white dark:bg-[#1c1c1e] rounded-[24px] border border-black/10 dark:border-white/15 shadow-[0_24px_80px_rgba(0,0,0,0.25),inset_0_1.5px_1px_rgba(255,255,255,0.95)] dark:shadow-[0_28px_84px_rgba(0,0,0,0.6),inset_0_1.5px_1px_rgba(255,255,255,0.12)] overflow-hidden flex flex-col z-10"
    >
      {currentStore && (
        <>
          {/* Apple Window Header: 2-row responsive layout on mobile (<sm), single-row on desktop (sm+) */}
          <div className="px-4 sm:px-6 py-3 sm:py-3.5 border-b border-black/[0.06] dark:border-white/10 bg-[#fbfbfd]/90 dark:bg-white/[0.03] shrink-0">
            {/* Mobile (<sm) Header */}
            <div className="sm:hidden flex flex-col gap-2.5">
              {/* Row 1: Pin + Store Code + Hub badge + Copy + Close */}
              <div className="flex items-center gap-2 min-w-0">
                <div aria-hidden="true" className="w-9 h-9 rounded-xl bg-[#0071e3] dark:bg-[#0a84ff] flex items-center justify-center text-white shrink-0">
                  <SFMappinAndEllipse size={18} />
                </div>
                <h3 className="text-[16px] font-bold text-[#1d1d1f] dark:text-[#f5f5f7] tracking-tight truncate">
                  {currentStore.storeCode}
                </h3>
                {currentStore.type && (
                  <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-black/[0.04] dark:bg-white/[0.08] text-[#555558] dark:text-[#a1a1a6] border border-black/[0.05] dark:border-white/10 shrink-0">
                    {currentStore.type}
                  </span>
                )}
                {currentStore.address && (
                  <button
                    type="button"
                    onClick={handleCopyAddress}
                    aria-label="Sao chép địa chỉ cửa hàng"
                    className="liquid-lens-pill h-8 px-2.5 flex items-center gap-1 text-[11.5px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] active:scale-95 transition-[transform,background-color,color] duration-micro ease-spring cursor-pointer shrink-0 outline-none focus-visible:ring-2 focus-visible:ring-[#0071e3]/50"
                    title="Sao chép địa chỉ cửa hàng"
                  >
                    {copied ? (
                      <>
                        <SFCheckmark size={13} className="text-emerald-600 dark:text-emerald-400 stroke-[2.5]" />
                        <span className="text-emerald-600 dark:text-emerald-400">Đã chép</span>
                      </>
                    ) : (
                      <SFSquareOnSquare size={13} className="text-[#76767b]" />
                    )}
                  </button>
                )}
                <CloseButton
                  onClick={onClose}
                  size="md"
                  title="Đóng cửa sổ"
                  className="ml-auto shrink-0"
                />
              </div>

              {/* Row 2: Full readable address (max 2 lines) + Mở Google Maps pill CTA */}
              <div className="flex items-start justify-between gap-2.5">
                <p className="text-[12.5px] leading-snug text-[#555558] dark:text-[#a1a1a6] line-clamp-2 flex-1 min-w-0">
                  {currentStore.address || 'Chưa cập nhật địa chỉ chi tiết'}
                </p>
                <a
                  href={externalUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-[11.5px] font-semibold text-white bg-[#0071e3] hover:bg-[#0062cc] dark:bg-[#0a84ff] active:scale-95 transition-[transform,background-color] duration-150 ease-spring shrink-0"
                  title="Mở trên ứng dụng Google Maps ngoài"
                >
                  <SFLocationFill size={12} />
                  <span>Mở Google Maps</span>
                </a>
              </div>
            </div>

            {/* Desktop (sm+) Header */}
            <div className="hidden sm:flex items-center justify-between gap-4">
              <div className="flex items-center gap-3.5 min-w-0">
                <div aria-hidden="true" className="w-10 h-10 rounded-2xl bg-[#0071e3] dark:bg-[#0a84ff] flex items-center justify-center text-white shrink-0">
                  <SFMappinAndEllipse size={20} />
                </div>

                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h3 className="text-[17px] font-bold text-[#1d1d1f] dark:text-[#f5f5f7] tracking-tight">
                      {currentStore.storeCode}
                    </h3>
                    {currentStore.type && (
                      <span className="px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-black/[0.04] dark:bg-white/[0.08] text-[#555558] dark:text-[#a1a1a6] border border-black/[0.05] dark:border-white/10">
                        {currentStore.type}
                      </span>
                    )}
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10.5px] font-semibold bg-[#0071e3]/10 text-[#0066cc] dark:bg-[#2997ff]/15 dark:text-[#2997ff]">
                      <span className="w-1.5 h-1.5 rounded-full bg-[#0071e3] dark:bg-[#2997ff]" />
                      Bản đồ trực tiếp
                    </span>
                  </div>
                  <p className="text-[12.5px] text-[#76767b] dark:text-[#a1a1a6] truncate max-w-lg">
                    {currentStore.address || 'Chưa cập nhật địa chỉ chi tiết'}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                {currentStore.address && (
                  <button
                    type="button"
                    onClick={handleCopyAddress}
                    aria-label="Sao chép địa chỉ cửa hàng"
                    className="liquid-lens-pill px-3 py-1.5 flex items-center gap-1.5 text-[12px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] active:scale-95 transition-[transform,background-color,color] duration-micro ease-spring cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-[#0071e3]/50 dark:focus-visible:ring-[#2997ff]/60"
                    title="Sao chép địa chỉ cửa hàng"
                  >
                    {copied ? (
                      <>
                        <SFCheckmark size={14} className="text-emerald-600 dark:text-emerald-400 stroke-[2.5]" />
                        <span className="text-emerald-600 dark:text-emerald-400">Đã chép</span>
                      </>
                    ) : (
                      <>
                        <SFSquareOnSquare size={14} className="text-[#76767b]" />
                        <span>Sao chép</span>
                      </>
                    )}
                  </button>
                )}

                <a
                  href={externalUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-[12px] font-semibold text-white bg-[#0071e3] hover:bg-[#0062cc] dark:bg-[#0a84ff] dark:hover:bg-[#0071e3] active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0071e3]/50 focus-visible:ring-offset-2 transition-[transform,opacity,background-color,color] cursor-pointer"
                  title="Mở trên ứng dụng Google Maps ngoài"
                >
                  <SFLocationFill size={14} />
                  <span>Mở Google Maps</span>
                  <SFArrowUpRightSquare size={12} className="opacity-80" />
                </a>

                <CloseButton
                  onClick={onClose}
                  size="md"
                  title="Đóng cửa sổ"
                />
              </div>
            </div>
          </div>

        {/* Map Viewport Area */}
        <div className="relative w-full h-[360px] sm:h-[490px] md:h-[540px] flex-1 min-h-[260px] bg-[#eef0f3] dark:bg-[#121216] overflow-hidden">
          {/* Missing Location Warning Banner */}
          {hasNoAddress ? (
            <div className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-3 p-6 text-center bg-white dark:bg-black/70">
              <div className="w-12 h-12 rounded-full bg-amber-500/15 flex items-center justify-center text-amber-600 dark:text-amber-400">
                <SFExclamationmarkCircle size={24} />
              </div>
              <h4 className="text-base font-bold text-[#1d1d1f] dark:text-white">
                Chưa có địa chỉ hoặc tọa độ cho {currentStore.storeCode}
              </h4>
              <p className="text-xs text-[#76767b] dark:text-[#a1a1a6] max-w-md">
                Cửa hàng này hiện chưa được nhập địa chỉ chi tiết hoặc link Google Maps. Bạn có thể mở ngoài để tìm kiếm hoặc chỉnh sửa lại thông tin cửa hàng.
              </p>
              <a
                href={externalUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="mt-2 inline-flex items-center gap-2 px-4 py-2 rounded-full bg-[#0071e3] hover:bg-[#0077ed] text-white text-xs font-semibold shadow-md active:scale-95 transition-[transform,opacity,background-color,border-color,color]"
              >
                <span>Tìm kiếm "{currentStore.storeCode}" trên Google Maps</span>
                <SFArrowUpRightSquare size={14} />
              </a>
            </div>
          ) : (
            <>
              {/* Apple Loading Skeleton with Smooth Cross-Fade (Solid Dark Surface prevents white iframe flash) */}
              <div
                aria-hidden={!iframeLoading}
                className={`absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 bg-[#f2f2f7] dark:bg-[#121216] transition-opacity duration-200 ${
                  iframeLoading ? 'opacity-100' : 'opacity-0 pointer-events-none'
                }`}
              >
                <div className="w-9 h-9 rounded-full border-2 border-[#0071e3]/20 border-t-[#0071e3] animate-spin" />
                <p className="text-[12.5px] font-semibold text-[#555558] dark:text-[#a1a1a6]">
                  Đang nạp định vị Google Maps...
                </p>
              </div>

              {/* Google Maps Interactive Iframe */}
              {mapData && (
                <iframe
                  title={`Google Maps ${currentStore.storeCode}`}
                  src={mapData.url}
                  width="100%"
                  height="100%"
                  style={{ border: 0 }}
                  allowFullScreen
                  loading="lazy"
                  sandbox="allow-scripts allow-same-origin allow-popups"
                  referrerPolicy="no-referrer"
                  onLoad={() => setIframeLoading(false)}
                  className={`w-full h-full transition-opacity duration-200 ease-out ${
                    iframeLoading ? 'opacity-0' : 'opacity-100'
                  }`}
                />
              )}
            </>
          )}
        </div>

        {/* Apple Liquid Glass Footer */}
        <div className="px-5 sm:px-6 py-3.5 border-t border-black/[0.06] dark:border-white/10 flex items-center justify-between text-xs text-[#76767b] dark:text-[#a1a1a6] bg-[#fbfbfd]/80 dark:bg-white/[0.03]">
          <div className="flex items-center gap-2 min-w-0">
            <span className="w-2 h-2 rounded-full bg-[#34c759] shadow-[0_0_6px_rgba(52,199,89,0.7)] shrink-0" />
            <span className="truncate font-medium text-[#1d1d1f] dark:text-[#f5f5f7]">
              {currentStore.address || mapData?.queryUsed || 'Vị trí đã định vị'}
            </span>
          </div>

          <div className="hidden sm:flex items-center gap-3 shrink-0 text-[11px] font-medium opacity-80">
            <span>Cuộn chuột để thu phóng</span>
            <span>•</span>
            <span>Kéo giữ để di chuyển bản đồ</span>
          </div>
        </div>
        </>
      )}
    </AppleLiquidDialog>
  );
};
