# Diary implementation QA — 2026-12-08

## Verification scope and current status

- The local implementation and browser checks below passed on 2026-12-08. They used desktop and mobile-sized browser viewports, not physical-device interaction.
- The feature was subsequently released to production through [Deploy run 33](https://github.com/hujinrun-github/self/actions/runs/48060943012) at commit `44a23c479ebf2bc43dc230b07de953b19b6c6a6c`. That pipeline passed the Go tests, deployment contracts, 390 frontend tests and the production build; the release receipt and live health check matched the deployed commit.
- Production acceptance verified password-only reading, image/audio/video GET/HEAD/Range authorization, lock/password-change revocation, and uploads from a mobile-sized browser. The disposable release-acceptance records and attachments were removed after verification.
- Physical-device acceptance is **pending**. An iPhone 17 Pro was connected through iPhone Mirroring, but the control tool could not click or type in the device window. A user-operated upload, refresh/playback and lock test has been prepared; this is not a physical-device pass.
- Screenshot paths and filenames below refer to local development artifacts, which are not included in this repository.

## Visual target and evidence

- Selected visual truth: `/Users/tylerhu/.codex/generated_images/01a25561-72db-7471-b25b-f9d490861d58/exec-817c39da-8664-422e-acef-a3f58675af6c.png` (the first displayed design, 1983 × 793 pixels).
- Browser: Codex in-app browser, real local React/Go application backed by the separate local PostgreSQL database `self_diary_20261208_test`. No production data was used.
- Evidence directory: `/Users/tylerhu/.codex/visualizations/2026/12/08/01a25561-72db-7471-b25b-f9d490861d58/diary/`.
- Desktop: 1440 × 1024 CSS pixels. Mobile: 390 × 844. Additional narrow layout check: 320 × 740, with document scroll width equal to viewport width for both owner and visitor pages.
- Captures use the browser's CDP screenshot capability with explicit CSS clips. Temporary viewport overrides were cleared after verification.
- `comparison-desktop-before.jpg` and `comparison-desktop-after.jpg` place the selected desktop frame and actual application together in the same image. The design-board crop is 1081 × 710 pixels; both views are fitted to 720 pixels wide without distorting their aspect ratios. The board is a multi-frame concept, not a pixel-perfect 1440-pixel screenshot.
- `comparison-mobile.jpg` compares the selected 375 × 711 mobile frame against the real 390 × 844 editor. Its existing 72-pixel admin header is excluded from the comparison, and both app-owned regions are fitted without stretching. The original screenshots retain that header.
- Focused comparison: the mobile comparison exposes the writing hierarchy, privacy/save indicator, photograph, audio control and bottom media toolbar at readable size. The desktop comparison exposes the timeline structure, selected navigation, week strip, typography and spacing.

## Comparison history and findings

1. **P2, timeline density — fixed.** The first implementation allowed a 680-pixel-wide photograph and all three media previews to dominate the first viewport. See `admin-desktop-before.jpg` and `comparison-desktop-before.jpg`. The feed now caps content at 560 pixels, image previews at 220 pixels tall and video previews at 260 × 160, collapses paragraph whitespace in excerpts, and shows two attachments with a working “查看全部” entry. Full entries retain every attachment. `admin-desktop.jpg` and `comparison-desktop-after.jpg` show the corrected density and the following date group.
2. **Post-fix comparison — passed.** No actionable P0/P1/P2 visual findings remain. The paper/green visual system, date-grouped timeline, calendar switch, optional-title writer, password gate and mobile attachment toolbar retain the selected direction.

Intentional adaptations to the established application:

- Existing administrator and public portfolio navigation remain present. A notebook selector and settings are needed for the real per-notebook access model.
- Native accessible audio/video controls replace the concept's decorative waveform player. Playback, seeking and protected byte ranges work with actual files. Audio metadata is deferred until playback, so duration can initially be unknown.
- The photograph is disposable local test content derived from the accepted reference. The test video is a generated test pattern. Production pages have no seeded diary content or stock-image placeholders.

## Required fidelity surfaces

| Surface | Result |
| --- | --- |
| Typography | Chinese serif headings, readable sans-serif body, 16–17 px mobile fields and clear date/title/body hierarchy. Existing application font fallbacks are retained. |
| Spacing/layout | Timeline rows, lightweight separators, desktop week strip, single-column mobile, fixed safe-area-aware attachment bar. Large feed previews were corrected as above. |
| Color/tokens | Warm `#fffefb` paper, `#305f56` actions, `#253a42` ink and muted sage; established navy/pale-blue application navigation. |
| Imagery/assets | Actual private uploaded images render at their source aspect ratios; audio/video use real files and browser controls. Lucide icons follow the existing application library. |
| Copy/content | Optional title, private/password-reading status, distinct text/attachment saving states, Chinese password/type/size failure messages. No public publish action on the diary writer. |

## Browser interaction verification

- Admin navigation → diary → select private notebook → new mobile entry → type title/body → automatic create and later updates.
- Upload two PNGs together, then M4A audio and MP4 video through actual file choosers. The resulting saved entry contains four attachments. Uploads queue successfully instead of competing with the server's bounded upload slot.
- Play actual private audio and video; browser media state reports duration 2 seconds, no media error, and playing state after the controls are used.
- Upload an invalid audio file → clear failure and retry action → retry → cancel failed item → save/Complete succeeds.
- Complete returns to the same non-first notebook through `?notebook=4`.
- Make an unsaved edit → choose logout → save/continue/discard dialog appears before session revocation → continue recording → save succeeds.
- Visitor password page → wrong-password Chinese error → successful unlock → timeline → month calendar → select another day → single entry → manual lock. Locked DOM contains no image, audio or video elements.
- Public page has no upload inputs or editor controls. Desktop and 390-pixel mobile screenshots include locked, timeline, month and reading states.
- Page identity, meaningful content, absence of framework error overlay, and browser console health checked. No application console errors or warnings were recorded. Invalid file/password responses were deliberate negative tests.

## Automated and HTTP verification

- PostgreSQL-backed `go test ./... -count=1`: passed.
- `go test -race ./internal/journal -count=1`: passed.
- Frontend: 33 test files, **389 tests passed**, including 17 diary tests and shared CSRF concurrency tests.
- TypeScript and Vite production build: passed. The existing large-bundle warning remains.
- ESLint for all changed feature/integration TypeScript files: passed, zero warnings.
- Full-repository ESLint is not green because unchanged `WritingImportDialog.tsx:57` already violates `react-hooks/set-state-in-effect`; unchanged `public/head.ts` also has an exhaustive-deps warning. The former was verified in `HEAD` before this work.
- Nine real HTTP acceptance groups passed: default-private public directory; real PNG/M4A/MP4 persistence; locked GET/HEAD/Range denial for every type; authorized Range and HEAD; cross-notebook read/injection denial; manual lock revocation; password-change revocation; disabled-display revocation; and old grants remaining invalid after re-enabling.
- Backend tests additionally cover actual compressed media signatures, canvas/diary isolation, optimistic versions, deleted/unreferenced media, idle/absolute expiry, cleanup and private caching headers, including range errors.

## Remaining practical limits

- The local checks below did not use physical iOS/Android interaction or actual microphone hardware. Recorder permission/failure/dismissal/expiry cleanup and size limits are covered with media-device test doubles; the recording sheet and file-upload fallback were exercised in the browser. The later physical-device acceptance remains pending as recorded above.
- Playback codecs remain subject to the device browser. Private original files are preserved; this change does not add transcoding, end-to-end encryption or persistent offline drafts.
- The local implementation and preview checks were completed before the production release. Production verification and the remaining physical-device gap are recorded in the status section above.

## Implementation checklist

- [x] First design integrated into the existing application.
- [x] Timeflow/calendar, real persistence and mobile recording/upload flow.
- [x] Entry and all media share revocable notebook access.
- [x] Relevant automated tests, real HTTP checks and browser QA passed.
- [x] Visitor preview retained in the browser for review.
