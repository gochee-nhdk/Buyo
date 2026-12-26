# Feature Inventory (`D:\Buyo`)

**Audit Date:** 2026-12-26  
**Methodology:** Static source inspection (`client/src/`, `server/src/`, `api/`) + automated unit/integration test execution.

| ID | Domain | Feature | Primary Implementation Files | Verification Status |
| :--- | :--- | :--- | :--- | :--- |
| F-01 | Navigation & Shell | 3-item Apple 2027 Segmented Navigation + Keep-Alive Panes + Mobile Drawer | `client/src/components/layout/AppShell.tsx`, `client/src/components/ui/SegmentedNavigation.tsx` | `VERIFIED` |
| F-02 | Navigation & Shell | Global Inline Search & Command Palette (`Ctrl+K`) | `client/src/components/ui/GlobalInlineSearch.tsx`, `client/src/components/ui/command-palette.tsx` | `VERIFIED` |
| F-03 | Motion Engine | Always-On 120 FPS Fluid Spring Motion + Two-Frame Cold-Start Enter + Manual Low-Power Mode | `client/src/index.css`, `client/src/lib/motion.ts`, `client/src/hooks/useAnimatedPresence.ts`, `client/src/services/motionGuardian.ts` | `VERIFIED` |
| F-04 | Workspace Hub | Links, Accounts (with masked passwords), Stores CRUD + Drag-and-Drop Reordering + Today Focus Strip | `client/src/features/workspace/UnifiedWorkspacePage.tsx`, `client/src/features/workspace/components/TodayFocusStrip.tsx` | `VERIFIED` |
| F-05 | Workspace Hub | Excel Import & Apple-styled Excel Export (`.xlsx`) | `client/src/services/excelParser.ts`, `client/src/services/excelService.ts`, `client/src/components/ui/ExcelImportModal.tsx` | `VERIFIED` |
| F-06 | Workspace Hub | Quick Paste Multi-Entity Importer | `client/src/components/ui/QuickPasteModal.tsx` | `VERIFIED` |
| F-07 | Procurement (PO) | SAP/VN PO PDF & Text Parser + +/-1 VND Mathematical Reconciliation Gate | `client/src/services/poParser.ts`, `client/src/services/poDateUtils.ts`, `client/src/services/poService.ts` | `VERIFIED` |
| F-08 | Procurement (PO) | PO Project Folders (`po_folders`) + Drag-and-Drop Organization + Column Filters | `client/src/features/po/PurchaseOrdersPage.tsx`, `client/src/features/po/poFolderDrag.ts`, `client/src/features/po/POColumnFilterPopover.tsx` | `VERIFIED` |
| F-09 | Procurement (PO) | PO Detail Drawer (Desktop Table + Mobile Responsive Cards) + Original File Preview | `client/src/features/po/PODetailDrawer.tsx`, `client/src/components/notes/quick-note/FilePreviewLightbox.tsx` | `VERIFIED` |
| F-10 | Procurement (PO) | PO Delivery Reminders & Apple Mail HTML SMTP Relay | `client/src/features/po/POReminderSettingsModal.tsx`, `server/src/routes/notifications.js` | `VERIFIED` (unit/security), `BLOCKED` (live SMTP send without credentials) |
| F-11 | Quick Note | Floating/Dockable Rich Text Quick Note + Checklists + Templates + Backgrounds + PIN Lock | `client/src/components/notes/QuickNoteWindow.tsx`, `client/src/components/notes/quick-note/*` | `VERIFIED` |
| F-12 | Quick Note | Vietnamese Talk-to-Text Voice Dictation (`useVoiceDictation` + `/api/ai/transcribe-audio`) | `client/src/hooks/useVoiceDictation.ts`, `client/src/components/notes/quick-note/QuickNoteVoiceBar.tsx` | `VERIFIED` (unit/mock), `BLOCKED` (live mic hardware in headless CLI) |
| F-13 | Quick Note | Live Text & Self-Hosted ONNX Neural OCR + Tesseract Fallback + Side Inspector | `client/src/services/liveTextService.ts`, `client/src/components/notes/LiveTextOverlay.tsx`, `client/src/components/notes/OcrSideInspector.tsx` | `VERIFIED` (unit/benchmark), `NOT TESTED` (live browser WebGPU/WASM execution) |
| F-14 | Quick Note | AI Writing Tools Draft Panel (Proofread, Rewrite, Summarize, Tone) | `client/src/services/writingToolsService.ts`, `client/src/components/notes/quick-note/WritingToolDraftPanel.tsx` | `VERIFIED` (unit), `BLOCKED` (live LLM call without user API key) |
| F-15 | Quick Note | Built-in Image Editor (Crop, Annotate, Rotate, Color Spectrum) + Camera Capture | `client/src/components/notes/ImageEditorModal.tsx`, `client/src/components/notes/quick-note/QuickNoteCameraModal.tsx` | `VERIFIED` (build/unit), `NOT TESTED` (interactive canvas pointer drag) |
| F-16 | Office Preview | In-App Preview for PDF, DOCX, XLSX, Images | `client/src/services/officePreview/officePreviewEngine.ts` | `VERIFIED` |
| F-17 | AI & Settings | Universal Multi-Provider AI API Key Pool + Auto-Discovery + Advanced Custom Endpoint Panel | `client/src/features/settings/components/AiKeysTab.tsx`, `client/src/services/aiResource/*`, `server/src/routes/ai.js` | `VERIFIED` (unit/parity), `BLOCKED` (live third-party API calls) |
| F-18 | Security & Backup | Local Lock Screen + AES-GCM-256 Secret Vault + `.buyobackup` v1.3 Export/Restore + Auto-Snapshots | `client/src/components/security/LocalLockScreen.tsx`, `client/src/services/localSecretVault.ts`, `client/src/services/backupService.ts` | `VERIFIED` |
| F-19 | Storage Migration | Zero-Data-Loss `FM_*` to `BUYO_*` IndexedDB v10 Migration + Legacy Cleanup | `client/src/services/storage/dbMigration.ts`, `client/src/services/storage/indexedDb.ts` | `VERIFIED` |
| F-20 | Legal & Compliance | In-App Privacy Policy & Terms of Service (`ShieldTab.tsx`) + Real-Time Docs Sync Gate | `client/src/features/settings/components/ShieldTab.tsx`, `client/src/services/docsAndLegalSync.spec.ts` | `VERIFIED` |

**Summary:** 20 features inventoried; 20 verified via static/unit/build evidence; 4 features have live-external-credential or hardware-dependent paths explicitly marked `BLOCKED` or `NOT TESTED`.
