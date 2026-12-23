import React from 'react'
import ReactDOM from 'react-dom/client'
import { applyBrowserCompatGuards } from './lib/browserCompat'
import App from './app/App'
import './index.css'
import { initVault } from './services/localSecretVault'
import { autoBackupManager } from './services/autoBackupManager'
import { useSecurityStore } from './stores/security-store'

// Kích hoạt lớp tương thích trình duyệt/OS cũ trước khi khởi chạy React
applyBrowserCompatGuards();

// Tự động phục hồi khi người dùng bấm mở tab lazy ngay sau đợt deploy bản mới (tránh màn hình lỗi chunk cũ)
if (typeof window !== 'undefined') {
  window.addEventListener('vite:preloadError', (event) => {
    const RELOAD_GUARD_KEY = 'buyo_chunk_reload_at';
    try {
      const last = Number(window.sessionStorage.getItem(RELOAD_GUARD_KEY) || '0');
      if (Date.now() - last > 15_000) {
        event.preventDefault();
        window.sessionStorage.setItem(RELOAD_GUARD_KEY, String(Date.now()));
        window.location.reload();
      }
    } catch {
      // Bỏ qua nếu trình duyệt chặn sessionStorage
    }
  });
}

// Khởi tạo kho bí mật AES-GCM-256 cục bộ (tự động nâng cấp fmv1 -> fmv2 nếu không khóa PIN)
// sau đó kích hoạt hệ thống tự động sao lưu dự phòng ngầm (chỉ chạy khi màn hình không khóa)
initVault()
  .catch(console.warn)
  .finally(() => {
    if (!useSecurityStore.getState().isLocked) {
      autoBackupManager.init().catch(console.warn);
    }
  });

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
