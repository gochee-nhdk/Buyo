# Workspace Rules & Instructions

## Mandatory Real-Time Docs & Legal Sync Rule (NON-NEGOTIABLE)

Every feature addition, feature removal, tech-stack upgrade, API endpoint change, IndexedDB schema change, backup/security change, or browser/hardware permission change in **Buyo** MUST be synchronized in real time within the **SAME commit/release** across ALL 5 targets (Zero Drift Rule):

1. `README.md`: Live tech stack versions (matching `package.json`), active feature list, architecture diagram, and quick-start guide (remove obsolete/deleted features immediately).
2. `HUONG_DAN_SU_DUNG.md`: End-to-end Vietnamese user guide matching live UI labels, navigation, and workflows.
3. `SECURITY.md`: Exact live backend/serverless paths (`api/`, `server/src/`), active IndexedDB object stores (`po_folders`, etc.), stateless AI/SMTP disclosures, and hardware permission privacy disclosures (Camera, Microphone).
4. `CONTRIBUTING.md`: Verified repo layout, prerequisites, QA commands (`npm run lint`, `npm test`, `npm run build:all`), and the Real-Time Release Sync Checklist.
5. `client/src/features/settings/components/ShieldTab.tsx`: In-app **Chính sách bảo mật** (Privacy Policy) and **Điều khoản sử dụng** (Terms of Service), including updating the effective date whenever legal or privacy disclosures change.

Before committing any release or feature change, every agent/developer MUST run the full verification gate (`npm run lint`, `npm test` including `releaseQa.test.ts` and `docsAndLegalSync.spec.ts`, and `npm run build:all`) and explicitly confirm real-time sync status in the completion report.

## Auto Commit & Push to GitHub (MANDATORY)

Sau mỗi phiên làm việc, hoàn thành tác vụ, sửa lỗi (bug fixes), tái cấu trúc (refactoring) hoặc tối ưu hóa (optimizations):
1. **Stage đúng các tệp thay đổi hợp lệ** (ưu tiên `git add <files>` rõ ràng để tránh đưa tệp rác vào commit).
2. **Luôn tự động chạy `git commit`** với thông điệp rõ ràng, tuân thủ định dạng Conventional Commits (ví dụ: `feat(...)`, `fix(...)`, `docs(...)`, `perf(...)`, `refactor(...)`).
3. **Đồng bộ lên kho lưu trữ GitHub từ xa** bằng `git push origin <branch>` (mặc định là `main`), hoặc cung cấp lệnh PowerShell `Set-Location D:\Buyo; git push origin main` nếu môi trường không có quyền xác thực push tự động.
4. **Tuyệt đối không đợi người dùng phải nhắc** "commit" hay "push".
