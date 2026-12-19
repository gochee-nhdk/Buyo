import React from 'react'
import ReactDOM from 'react-dom/client'
import { applyBrowserCompatGuards } from './lib/browserCompat'
import App from './app/App'
import './index.css'
import { initVault } from './services/localSecretVault'
import { autoBackupManager } from './services/autoBackupManager'

// Kích hoạt lớp tương thích trình duyệt/OS cũ trước khi khởi chạy React
applyBrowserCompatGuards();

// Khởi tạo kho bí mật AES-GCM-256 cục bộ (tự động nâng cấp fmv1 -> fmv2 nếu không khóa PIN)
// sau đó kích hoạt hệ thống tự động sao lưu dự phòng ngầm
initVault()
  .catch(console.warn)
  .finally(() => {
    autoBackupManager.init().catch(console.warn);
  });

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
