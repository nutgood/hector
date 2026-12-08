# T3 shell inventory (T-00)

Reference material for P7 (`docs/design/15-t3-shell.md`, D68–D72). Source: T3 Code (MIT) at commit `75d7608`
(2026-12-08), `https://github.com/pingdotgg/t3code`. Paths are in the T3 repo unless a column or line says Hector.

## Reference screenshots

`/tmp/hector-ui/t3ref-<screen>-<light|dark>-<desktop|phone>.png`: desktop is 1440×900 @2x, phone is 430×932 @3x
(mobile emulation). Captured from T3's own web app (`apps/web` dev server + `apps/server`) on loopback, with an
isolated home directory and every provider disabled except T3's built-in offline "Replay (dev)" agent.

| Screen | What it shows |
|---|---|
| `shell-new-thread` | Sidebar + empty draft ("What should we build in …?" hero, composer, footer chips) |
| `sidebar` (phone only) | Sidebar opened as a sheet |
| `thread`, `thread-top` | Finished turn: user bubble, "Worked for…" fold, markdown, code block, table, message actions |
| `thread-approval` | Running turn waiting on a command approval (Decline / Approve inline), sidebar "Approval" pill |
| `composer-focused` | Composer with text |
| `command-palette`, `command-palette-search` | ⌘K palette, default and filtered |
| `empty-search` | Palette with no results |
| `menu-thread-context` | Sidebar thread context menu (submenus, destructive item) |
| `popover-model-picker` | Model picker popover (favourites rail, search, list, effort column) |
| `popover-permissions` | Permissions popover (segmented icon toggle) |
| `dialog-delete-thread` | Confirm dialog (destructive) |
| `toast` | Stacked toasts (success + error) |
| `settings-general`, `-appearance`, `-providers`, `-chat`, `-about` | Settings layout: left nav, breadcrumb, grouped rows |
| `empty-archived`, `empty-scheduled-tasks` | Settings empty states |
| `welcome` | First-run page |
| `signin-pairing` | Unauthenticated pairing page (closest T3 analogue of a sign-in page) |

Caveats for reviewers:

- The blue starfield band behind "T3 Code" at the top of the sidebar is T3's **dev-stage** backdrop
  (`apps/web/src/components/SidebarStageBackdrop.tsx`, shown because this is a dev build). It is not production
  chrome and is brand dress; ignore it when judging fidelity.
- "server" (project), "giantmac" (machine), "Showcase"/"Write approval" (replay models) are artefacts of running
  T3 offline. The toast screenshot uses T3's real `toastManager` called from the page, because no offline action
  raises a toast.
- iOS: not captured. T3's iOS app has no prebuilt simulator client. It needs `expo prebuild` + CocoaPods + a full
  `xcodebuild` of RN 0.88 with 12 local Swift/Nitro modules (`apps/mobile/modules/*`) and two forked native deps
  (`apps/mobile/deps/*.tgz`). Its install helper (`scripts/mobile-native-client.ts`) defaults to a shared remote
  cache and GitHub workflow dispatch, and the screenshot harness (`scripts/mobile-showcase.ts`) also needs AXe.
  That is beyond a modest effort. iOS work should read T3's mobile source directly (paths below).

## Screen map

Web = T3 `apps/web/src/components/` unless the path starts with `routes/`, `lib/`, `hooks/` or `components/`
(then `apps/web/src/`). iOS = T3 `apps/mobile/src/`, where `ui/X` is `components/ui/X`. Hector paths are under
`apps/mobile/app/` and `apps/mobile/src/`. "Reference" means read it for markup and classes; don't copy it whole.

### Shell, navigation, auth

| Hector screen | Web (T3) | iOS (T3) | Hector content |
|---|---|---|---|
| `app/_layout.tsx`, `app/(app)/_layout.tsx`, `chat-ui/phone-nav.tsx` | `routes/__root.tsx`, `routes/_chat.tsx`, `components/AppSidebarLayout.tsx`, `components/ui/sidebar.tsx` (sheet on narrow) | `App.tsx`, `Stack.tsx`, `features/layout/AdaptiveWorkspaceLayout.tsx`, `features/layout/workspace/WorkspaceRootScreen.tsx`, `WorkspaceThreadSidebar.tsx`, `WorkspaceSidebarColumn.tsx` | Hector logo mark + name instead of `SidebarChrome` brand; destinations Inbox, Pursuits, Memory as sidebar entries (D71) |
| `chat-ui/sidebar.tsx`, `chat-ui/thread-index.tsx`, `chat-ui/thread-list-screen.tsx`, `app/(app)/threads/index.tsx` | `components/Sidebar.tsx` (4.4k lines, reference only), `components/sidebar/SidebarThreadRow.tsx`, `SidebarThreadGroup.tsx`, `SidebarThreadHeader.tsx`, `SidebarChrome.tsx`, `SidebarListMarkers.tsx`, `ThreadStatusIndicators.tsx`, `RelativeTime.tsx` | `features/home/HomeScreen.tsx`, `features/threads/thread-list-v2-items.tsx`, `thread-row-layout.ts`, `thread-search-match.tsx`, `ui/SearchField.tsx` | Threads grouped by recency, search, new-chat button; drop projects, environments, drag-sort, snooze, settle |
| `chat-ui/approvals-badge.tsx` | `components/ThreadStatusIndicators.tsx` ("Approval" pill in sidebar row) | `components/StatusPill.tsx` | Pending-approval count per thread |
| ⌘K (new, D71) | `components/CommandPalette.tsx` (3.6k lines, reference), `CommandPaletteContent.tsx`, `CommandPaletteResults.tsx`, `CommandPaletteThreadItems.tsx`, `CommandPaletteSettingsItems.tsx`, `ui/command.tsx`, `commandPaletteStore.ts` | `features/keyboard/CommandPalette.tsx`, `commandPaletteItems.ts` | New chat, jump to thread, open inbox item, switch model/runner, settings pages |
| `app/sign-in.tsx`, `invite.tsx`, `recover.tsx`, `auth-ui/auth-layout.tsx` | `components/ui/standalone-page.tsx` (minus `T3Wordmark`), `components/auth/PairingRouteSurface.tsx` (layout only), `ui/input.tsx`, `ui/button.tsx`, `ui/label.tsx` | `features/connection/ConnectionsNewRouteScreen.tsx`, `ConnectionFormField.tsx`, `ui/FormSection.tsx`, `ui/SecretTextInput.tsx` | Passkey/password/TOTP sign-in, invite accept, recovery (D5–D7 unchanged) |
| `app/desktop-signin.tsx`, `native-signin.tsx` | `standalone-page.tsx` + `ui/spinner.tsx` | `components/LoadingScreen.tsx` (minus brand mark) | Desktop/native hand-off status pages |
| `app/index.tsx` | `routes/_chat.index.tsx` | `features/home/HomeRouteScreen.tsx` | Redirect to last thread or new chat |
| `app/gallery.tsx` | none (drop; T3 has no web gallery) | `features/development/ComponentCatalogScreen.tsx` | Dev-only component catalogue, optional |
| `app/+html.tsx` | `apps/web/index.html` | n/a | Hector title, favicon, theme-boot script |

### Chat

| Hector | Web (T3) | iOS (T3) | Hector content |
|---|---|---|---|
| `app/(app)/threads/[id].tsx`, `chat-ui/chat-view.tsx` | `components/ChatView.tsx` (reference), `routes/_chat.$environmentId.$threadId.tsx`, `components/chat/ChatHeader.tsx`, `chat/ChatCanvas.tsx`, `WorkspaceBreadcrumb.tsx` | `features/threads/ThreadDetailScreen.tsx`, `ThreadRouteScreen.tsx`, `ThreadHeader.tsx` | Thread title breadcrumb; no project/branch/right-panel controls |
| `chat-ui/new-chat.tsx` | `components/chat/DraftHeroHeadline.tsx`, `routes/_chat.new.tsx`, `routes/_chat.draft.$draftId.tsx` | `features/threads/NewTaskDraftScreen.tsx`, `DraftThreadHeader.tsx` | Hero line (Hector wording), composer |
| `chat-ui/message-block.tsx`, `transcript-tools.tsx` | `chat/MessagesTimeline.tsx`, `TimelineUserMessageRow.tsx`, `TimelineAssistantRows.tsx`, `TimelineRowParts.tsx`, `MessageCopyButton.tsx`, `AgentElapsed.tsx` ("Worked for…") | `features/threads/ThreadFeed.tsx`, `CollapsibleUserMessageBody.tsx`, `CopyTextButton.tsx`, `thread-work-log.tsx` | User bubble, assistant markdown, copy; Hector segments |
| `chat-ui/markdown.tsx` | `components/ChatMarkdown.tsx`, `chat/MarkdownCodeBlock.tsx`, `MarkdownTable.tsx`, `MarkdownExternalLink.tsx`, `HighlightedCodeLines.tsx`, `markdownRenderer.ts` | `react-native-enriched-markdown` (T3 fork) via `features/threads/*Markdown*`; Hector may keep its renderer | Same markdown subset |
| `chat-ui/tool-row.tsx`, `call-block.tsx`, `live-tools.ts`, `tool-parts.ts` | `chat/TimelineWorkEntryRow.tsx`, `TimelineWorkGroupRows.tsx`, `WorkLog.tsx`, `TimelineToolActivityIcon.tsx`, `CommandBlock.tsx`, `ShellCommandBlock.tsx` | `features/threads/thread-work-log.tsx`, `work-log-layout.tsx`, `thread-command-output.tsx` | Hector tool names/labels; `shell_run`, web tools |
| `chat-ui/terminal-panel.tsx` | `chat/CommandOutputPanel.tsx` | `features/threads/thread-command-output.tsx` | Runner shell output (no xterm) |
| `chat-ui/approval-card.tsx` | `chat/TimelinePendingApprovalRow.tsx`, `ComposerPendingApprovalActions.tsx`, `ApprovalText.tsx` (see `thread-approval` shot) | `features/threads/PendingApprovalCard.tsx` | Approve/deny tool call |
| `chat-ui/secure-card.tsx` | `chat/SecretRequestCard.tsx` | `features/threads/SecretRequestCard.tsx` | Vault secret/OAuth request |
| `chat-ui/install-card.tsx` | `chat/McpSignInCard.tsx`, `LinkRequestCard.tsx` (request-card pattern) | `features/threads/LinkRequestCard.tsx`, `McpSignInSheet.tsx` | Integration install/update with permission list |
| `chat-ui/takeover-card.tsx` | `chat/HandoffRequestCard.tsx`, `ThreadHandoffBanner.tsx` | `features/threads/HandoffRequestCard.tsx`, `ThreadHandoffCard.tsx` | Browser takeover request |
| `chat-ui/composer.tsx` | `chat/ComposerSurface.tsx`, `ComposerPrimaryActions.tsx`, `ComposerFooterControls.tsx`, `ComposerControlsBar.tsx`, `ComposerAttachmentStrip.tsx`, `ComposerImageThumbnail.tsx`; editor: `ui/textarea.tsx` (T3 uses Tiptap in `ComposerPromptEditorTiptap.tsx`; Hector's prompt is plain text) | `components/ComposerSurface.tsx`, `ComposerToolbar.tsx`, `ComposerAttachmentStrip.tsx`, `features/threads/ThreadComposer.tsx` | Send/stop, attachments, model + runner chips |
| `chat-ui/model-sheet.tsx` | `chat/ProviderModelPicker.tsx`, `ModelPickerContent.tsx`, `ModelListRow.tsx`, `ModelPickerSidebar.tsx` | `components/ComposerModelControl.tsx`, `ui/Sheet.tsx` | Hector provider/model chain |
| `chat-ui/runner-sheet.tsx` | `BranchToolbarEnvironmentSelector.tsx`, `EnvironmentMachineIcon.tsx` (environment picker = runner picker) | `features/threads/DraftEnvironmentControl.tsx`, `components/EnvironmentMachineSymbol.tsx` | Runner list with status dots |
| `chat-ui/web-sources.tsx` | `chat/AssistantCitationChip.tsx`, `MarkdownExternalLink.tsx` | `components/AssistantCitationSheet.tsx` | Source rows |
| `chat-ui/browser-live-view.tsx`, `browser-thumbnail.tsx`, `use-browser-live.ts` | `components/preview/PreviewPanelShell.tsx`, `PreviewChromeRow.tsx`, `ThreadPreviewMiniPlayer.tsx`, `PreviewEmptyState.tsx`, `RightPanelSheet.tsx` | `features/browser/BrowserBar.tsx`, `ThreadBrowserFloat.tsx` | Live view frame + takeover controls |
| `chat-ui/open-attachment.ts` | `chat/ExpandedImageDialog.tsx`, `ZoomableImage.tsx` | `components/ui/FilePreviewModal.tsx` | Attachment preview |

### Inbox, Pursuits, memory, jobs

| Hector | Web (T3) | iOS (T3) | Hector content |
|---|---|---|---|
| `inbox/index.tsx`, `inbox-ui/inbox-screen.tsx`, `unread-mark.tsx` | `components/workflows/WorkflowInbox.tsx` (inbox list), `WorkspacePageContainer.tsx`, `WorkspacePageHeader.tsx`, `issue/IssueRow.tsx` (row density), `ui/empty.tsx` | `features/workflows/WorkflowsScreen.tsx`, `ui/ListSection.tsx`, `ui/ListRow.tsx`, `ui/EmptyState.tsx` | Inbox items, unread dot, digest |
| `inbox/[id].tsx`, `inbox-ui/inbox-item-screen.tsx` | `issue/IssueDetailPanel.tsx` (detail layout), `chat/FeedbackRequestCard.tsx` | `features/issues/IssueRouteScreen.tsx` | Item body, actions, feedback |
| `pursuits/index.tsx`, `pursuits-ui/pursuits-screen.tsx`, `pursuit-row.tsx`, `pursuit-marks.tsx` | `workflows/WorkflowsPage.tsx`, `WorkflowRunProgress.tsx`, `WorkflowsEmpty.tsx` | `features/workflows/WorkflowsScreen.tsx` | Pursuit list with status |
| `pursuits/[id].tsx`, `pursuit-screen.tsx`, `use-stop-pursuit.tsx` | `workflows/WorkflowRunFeed.tsx`, `WorkflowThreadPane.tsx` | `features/workflows/WorkflowRunRouteScreen.tsx`, `WorkflowTimeline.tsx`, `WorkflowStepCard.tsx` | Run timeline, stop (confirm dialog) |
| `memory/index.tsx`, `memory-ui/memory-index-screen.tsx` | `files/FileBrowserPanel.tsx`, `FileBreadcrumbs.tsx` (tree/list), `WorkspacePageContainer.tsx` | `features/files/FileTreeBrowser.tsx` | Memory scopes and files |
| `memory/[scope]/[...path].tsx`, `memory-file-screen.tsx`, `memory-editor.tsx`, `history-sheet.tsx` | `files/FileMarkdownPreview.tsx`, `ui/textarea.tsx`, `ui/sheet.tsx` (history) | `features/files/FileMarkdownPreview.tsx`, `ui/Sheet.tsx` | Markdown view/edit, version history, restore |
| `settings/jobs.tsx`, `jobs-ui/jobs-screen.tsx`, `new-job-sheet.tsx`, `choice-row.tsx` | `settings/ScheduledTasksSettings.tsx` (closest match), `ScheduledRelativeLabel.tsx`, `ui/dialog.tsx`, `ui/select.tsx` | `features/settings/SettingsScheduledTasksRouteScreen.tsx`, `scheduled-task-editor.tsx`, `ScheduledTaskPickerScreens.tsx` | Jobs list, schedule editor |

### Settings and admin

| Hector | Web (T3) | iOS (T3) | Hector content |
|---|---|---|---|
| `settings/index.tsx`, `settings-ui/settings-page.tsx` | `routes/_chat.settings.tsx`, `settings/settingsLayout.tsx`, `SettingsSidebarNav.tsx`, `SettingsBreadcrumb.tsx`, `SettingsGroup.tsx`, `itemRows.ts` | `features/settings/SettingsRouteScreen.tsx`, `components/SettingsScreen.tsx`, `SettingsSection.tsx`, `SettingsRow.tsx`, `SettingsSwitchRow.tsx`, `ui/NavigationRow.tsx` | Hector sections |
| `settings/providers.tsx`, `settings-ui/model-chain.tsx` | `settings/ProviderSettingsPanel.tsx`, `ProviderInstanceCard.tsx`, `ProviderModelsSection.tsx` (layout), `SecretInput.tsx` | `features/settings/components/SettingsProviderRow.tsx`, `SettingsProviderAccountsRouteScreen.tsx` | Provider keys, ordered model chain (≤5) |
| `settings/runners.tsx`, `settings-ui/runner-sheets.tsx`, `runner-format.ts` | `settings/ConnectionsSettings.tsx`, `EnvironmentRow.tsx`, `SavedEnvironmentRows.tsx`, `AddEnvironmentDialog.tsx`, `ui/qr-code.tsx` | `features/settings/SettingsEnvironmentsRouteScreen.tsx`, `features/connection/ConnectionEnvironmentRow.tsx` | Runner list, pairing, revoke |
| `settings/notifications.tsx`, `notifications/notifications-screen.tsx`, `stepper.tsx` | `settings/NotificationSettings.tsx`, `ui/number-field.tsx`, `ui/switch.tsx` | `features/settings/SettingsNotificationsRouteScreen.tsx`, `ui/NumberField.tsx`, `ui/ListToggleRow.tsx` | Push/email prefs, quiet hours |
| `settings/secrets.tsx`, `settings-ui/secret-sheet.tsx` | `settings/SecretsSettings.tsx`, `SecretInput.tsx`, `RedactedSensitiveText.tsx` | `ui/SecretTextInput.tsx`, `ui/SecretRevealButton.tsx` | Vault secrets, rotate/revoke |
| `settings/integrations/index.tsx`, `[name].tsx`, `integrations-ui/*` (`diff-view.tsx`, `permission-list.tsx`) | `settings/IntegrationsSettings.tsx`, `McpServerDialog.tsx`, `DiffPanelShell.tsx` (diff chrome only) | `features/settings/SettingsSourceControlDetailRouteScreens.tsx` (detail pattern) | Catalog, install, versions, rollback, diff |
| `settings/pursuits.tsx`, `pursuits-admin.tsx`, `pursuits-ui/pursuit-settings-screen.tsx`, `pursuits-admin-screen.tsx` | `settings/SettingsPanels.tsx` row patterns, `ui/switch.tsx`, `ui/select.tsx` | `features/settings/components/SettingsRow.tsx` | Pursuit defaults, household admin |
| Admin (users, invites, audit) | `settings/AuthorizedClientsSettings.tsx`, `ConnectDeviceApprovalSettings.tsx`, `ui/table.tsx` | n/a (D69: no admin on iOS) | Users, invites, audit log |
| About / licenses | `routes/_chat.settings.about.tsx`, `settings/AboutVersionTitle.tsx`, `OpenSourceLicenses.tsx` | `features/settings/SettingsAboutRouteScreen.tsx`, `SettingsOpenSourceLicensesRouteScreen.tsx` | "Includes code from T3 Code (MIT)" |
| Appearance (light/dark/system) | `settings/AppearanceSettingsPanel.tsx` (colour-scheme part only) | `features/settings/SettingsAppearanceRouteScreen.tsx` | Scheme only, no theme editor |

Shared across screens (web): `ConfirmDialogHost.tsx` + `confirmDialog.ts` (confirm dialogs), `ui/toast.tsx`
(toasts), `ui/menu.tsx` (context/overflow menus), `ui/empty.tsx`. iOS: `ui/Dialog.tsx`, `ui/Toast.tsx`, `ui/Menu.tsx`,
`ui/MenuPopup.tsx`, `ui/EmptyState.tsx`, `ui/Sheet.tsx`, `ui/FitSheet.tsx`.

## Copy wholesale

### Web UI kit (`apps/web/src/components/ui/`)

Copy as-is, fixing only the `~/lib/utils` import (`cn`) and `gt-react` strings:
`alert-dialog`, `alert`, `autocomplete`, `badge`, `button`, `checkbox`, `closing-positioner`,
`collapsible-section-header`, `collapsible`, `combobox`, `command`, `dialog-styles`, `dialog`, `draft-input`, `empty`,
`group`, `input-group`, `input`, `kbd`, `label`, `menu`, `middle-truncate`, `number-field`, `open-popups`, `popover`,
`preview-card`, `radio-group`, `scroll-area`, `select`, `separator`, `shared-tooltip`, `sheet`, `skeleton`,
`spinner`, `switch`, `table`, `textarea`, `toggle-group`, `toggle`, `tooltip`.

Small T3 helpers they pull in (copy too): `lib/windowControlsOverlay.ts` (command, dialog, tooltip),
`lib/safePolygon.ts` (shared-tooltip), `lib/observeResize.ts` (middle-truncate), `lib/visibleAnimation.ts` (spinner),
`hooks/useCommitOnBlur.ts` (draft-input), `hooks/useMediaQuery.ts`, `hooks/useResizeDrag.ts`, `hooks/useLocalStorage.ts`,
`lib/accessibilityAnnouncements.ts` (sidebar), and `cn` from `lib/utils.ts` (`cx` + `extendTailwindMerge`; drop the rest
of that file, which imports contracts/effect).

Copy with edits:

- `sidebar.tsx`, `sidebarState.ts`: replace `useClientSettings` (`~/hooks/useSettings`) with a zustand store and
  `effect/Schema` storage decoding with a plain number/boolean parse.
- `toast.tsx`, `toast.logic.ts`, `toastHelpers.ts`, `anchoredCopyToast.ts`: drop the thread-scoped parts
  (`ScopedThreadRef`/`ThreadId` from contracts, `useComposerDraftStore`, `useThreadRouteTarget`); keep `toastManager`,
  `anchoredToastManager`, `stackedThreadToast`.
- `standalone-page.tsx`: remove `T3Wordmark`, put Hector's mark.
- `calendar.tsx` only if a date picker is needed (adds `@daypicker/react`; replace `I18nProvider` locale).
- Skip: `color-picker`, `qr-code` (needs `@t3tools/shared/qrCode`; only if runner pairing shows a QR), `wizard`,
  `discovery-list`, `picker-row-content`, `panel-tab-close-button`, `refresh-icon`.

Shell pieces to copy and pare down (not wholesale): `AppSidebarLayout.tsx`, `ConfirmDialogHost.tsx`,
`WorkspacePageContainer.tsx`, `WorkspacePageHeader.tsx`, `chat/ComposerSurface.tsx`, `settings/SettingsGroup.tsx`,
`CommandPaletteContent.tsx`, `CommandPaletteResults.tsx`, `RelativeTime.tsx`, `AnimatedHeight.tsx`.
`Sidebar.tsx` (4.4k lines), `ChatView.tsx`, `chat/ChatComposer.tsx` (4.8k), `CommandPalette.tsx` (3.6k),
`chat/MessagesTimeline.tsx` (2.3k), `ChatMarkdown.tsx` (2.4k) and `settings/SettingsPanels.tsx` (2.6k) are
reference for markup and class names; rewrite them small against Hector data.

### iOS UI kit (`apps/mobile/src/components/ui/`)

iOS-only, so skip every `*.android.tsx` and `@expo/ui/jetpack-compose` path. Candidates: `AppText`, `AppSymbol`
(Tabler map), `Button`, `IconButton`, `Chip`, `ControlPill`, `Dialog`, `EmptyState`, `ErrorBanner`, `FitSheet`,
`FormSection`, `GlassSurface`, `GlassBackdrop`, `KeyboardSheetBody`, `ListActionRow`, `ListChoiceRow`, `ListRow`,
`ListRowLayout`, `ListSection`, `ListToggleRow`, `LoadingStrip`, `Menu`, `MenuPopup`, `NavigationRow`,
`NativeSwitch`, `Notice`, `NumberField`, `OverlayPortal`, `RadioIndicator`, `RefreshControl`, `RowPressable`,
`ScreenContent`, `ScreenHeaderButton`, `ScreenScrollView`, `SearchField`, `SecretRevealButton`, `SecretTextInput`,
`SegmentedControl`, `SelectionRow`, `Sheet`, `SheetHeader`, `SheetPane`, `SheetScrollView`, `SliderRow`,
`SplitButton`, `ThemedSwitch`, `Toast`, `Toolbar`, plus their `*.types.ts`, `listMetrics.ts`, `useBarInset.ts`,
`useControlTheme.ts`, `useToolbarLayout.ts`, `menuActionItems.ts`, `nativeHeaderMenu.ios.tsx`.
They import `../../lib/cn`, `lib/designTokens.ts`, `lib/mobileTheme.ts`, `lib/typography.ts`,
`features/settings/appearance/AppearancePreferencesProvider` and `useScaledTextRole` (replace with a fixed scale),
`native/StackHeader` and `i18n/messages` (replace).

## Theme tokens, fonts, icons

- Web tokens: `apps/web/src/index.css` (2,859 lines). Take the `@custom-variant` block (lines 12–24), `@theme`
  fonts (185–190), `@theme inline` colour and text-size mapping (192–403), the `:root` light/dark token block
  (1215–1338) and the `[data-app-sidebar]` block (1343–1387); skip runtime theme plumbing (`--app-theme-*`, 1391+ themes, diffs,
  terminal, read-aloud, chat-width). It defines a custom `--color-zinc-25`. Runtime theme code
  (`themeCss.ts`, `themePalette.ts`, `appearanceFonts.ts`, `themeBoot`) is not needed.
- Replace T3's accent: `--primary: oklch(0.488 0.217 264)` light / `oklch(0.571 0.21 264)` dark (blue; also feeds
  `--ring`, `--message-action`, `--update`) with Hector amber `#9a6a1e` light / `#d9a863` dark. Check
  `--primary-foreground` contrast on amber (white on `#d9a863` is too low; use near-black).
- Web font: `@fontsource-variable/inter` imported in `main.tsx`; stack
  `-apple-system, BlinkMacSystemFont, "Inter Variable", "Segoe UI", system-ui, sans-serif`; mono
  `ui-monospace, "SF Mono", …`. Base radius `--radius: 0.5rem`.
- iOS tokens: `apps/mobile/global.css` (uniwind + Tailwind 4: font and text scale), `generated-uniwind-themes.css`,
  `generated-uniwind-default-theme-variables.json`, `src/lib/designTokens.ts`, `mobileTheme.ts`,
  `mobileThemeVariables.ts`, `typography.ts`, `fontFamilies.ts`, `nativeTheme.ts`, `useMobileNavigationTheme.ts`.
  Font: DM Sans via `@expo-google-fonts/dm-sans` (`DMSans-Regular/Medium/Bold`).
- Icons: web `lucide-react`; iOS `@tabler/icons-react-native` (per-icon deep imports, mapped in `ui/AppSymbol.tsx`)
  and `expo-symbols` (SF Symbols). T3's custom `components/Icons.tsx` holds third-party brand marks (editors, OS);
  don't copy.

## Exact versions (from T3 `pnpm-lock.yaml`)

Web (`apps/web` importer):

| Package | Version | | Package | Version |
|---|---|---|---|---|
| react, react-dom | 19.3.0 | | @types/react, @types/react-dom | 19.3.0 |
| @base-ui/react | 1.9.0 | | @tanstack/react-router | 1.170.10 |
| @tanstack/router-plugin | 1.168.13 | | zustand | 5.0.14 |
| lucide-react | 0.564.0 | | class-variance-authority | 0.7.1 |
| tailwind-merge | 3.6.0 | | tailwindcss, @tailwindcss/vite | 4.3.3 |
| @fontsource-variable/inter | 5.3.0 | | @vitejs/plugin-react | 6.3.0 |
| use-sync-external-store | 1.7.0 | | @legendapp/list | 3.9.0 |
| hast-util-to-html | 9.0.7 | | hast-util-to-jsx-runtime | 2.3.6 |
| html-url-attributes | 3.0.1 | | property-information | 7.2.0 |
| dompurify | 3.4.17 | | @daypicker/react (optional) | 10.0.1 |
| @dnd-kit/core / sortable / utilities / modifiers (not needed) | 6.3.1 / 10.0.0 / 3.2.2 / 9.0.0 | | @tiptap/* (not needed) | 3.31.3 |

`vite` resolves to `@voidzero-dev/vite-plus-core@8.4.0` (T3's vite-plus alias); Hector uses plain Vite, so pick the
upstream Vite 8.x release vite-plus 1.9.0 tracks. Markdown: T3 renders hast itself (`markdownRenderer.ts`,
`markdownHast.logic.ts`); if Hector keeps a remark pipeline, mobile's `remark-parse` 11.0.0 / `remark-gfm` 4.0.1 /
`unified` 11.0.5 are the T3-resolved versions.

iOS (`apps/mobile` importer):

| Package | Version | | Package | Version |
|---|---|---|---|---|
| expo | 58.0.26 (Hector has 58.1.1) | | react-native | 0.88.1 |
| react | 19.3.0 | | @expo/ui | 58.0.29 |
| @react-navigation/native | 7.5.1 | | @react-navigation/native-stack | 7.21.0 |
| @react-navigation/elements | 2.9.45 | | @tabler/icons-react-native | 3.44.0 |
| @expo-google-fonts/dm-sans | 0.4.2 | | expo-font | 58.0.12 |
| expo-symbols | 58.0.5 | | expo-glass-effect | 58.0.5 |
| expo-blur | 58.0.6 | | expo-haptics | 58.0.8 |
| expo-secure-store | 58.0.3 | | expo-notifications | 58.1.9 |
| expo-web-browser | 58.1.0 | | expo-linking | 58.0.17 |
| expo-clipboard | 58.0.4 | | expo-image | 58.0.18 |
| expo-splash-screen | 58.0.14 | | expo-constants | 58.0.16 |
| uniwind | 1.13.2 | | tailwindcss | 4.3.3 |
| tailwind-merge | 3.6.0 | | clsx | 2.1.1 |
| react-native-reanimated | 4.8.0 | | react-native-worklets | 0.14.0 |
| react-native-gesture-handler | 3.5.0 | | react-native-safe-area-context | 5.11.1 |
| react-native-keyboard-controller | 1.23.0 | | react-native-svg | 15.16.1 |
| react-native-webview | 14.0.1 | | @react-native-menu/menu | 2.0.0 |
| @legendapp/list | 3.9.0 | | expo-dev-client | 58.0.21 |

`react-native-screens` and `react-native-enriched-markdown` resolve to T3-forked tarballs
(`apps/mobile/deps/react-native-screens-5.0.0-t3.63.tgz`, `react-native-enriched-markdown-1.2.0-t3.21-cc403e25.tgz`);
Hector should use upstream releases instead, or vendor the tarball with its notice. Hector's current navigation is
`expo-router` 58.0.34; D69 moves to `@react-navigation/native-stack` as T3 does.

## T3 internals to replace

| T3 import | Where | Replace with |
|---|---|---|
| `@effect/atom-react`, `effect` (atoms, `Schema`, `Effect`) | Sidebar, palette, timeline, settings, `ui/sidebar.tsx`, mobile state | zustand stores + `packages/client` (D70); zod for decoding |
| `@t3tools/client-runtime` | everything data-bound | `packages/client` API client over `@hector/protocol` |
| `@t3tools/contracts` (`ThreadId`, `ScopedThreadRef`, `ProviderInstanceId`, …) | toast, timeline, pickers | `@hector/protocol` types |
| `@t3tools/shared` (`keybindings`, `qrCode`, `devHome`, …) | palette, settings nav, `lib/utils` | small local helpers (`isMacPlatform`, key labels) |
| `@clerk/*`, `components/clerk/*`, `features/cloud/*` | auth, T3 Connect | Hector cookie auth (web, D5–D7) and token hand-off (iOS) |
| `gt-react`, `gt-react-native`, `~/i18n/*`, `msg`/`useGT`/`<T>` | almost every component | plain English strings (Hector has no i18n) |
| `~/hooks/useSettings` (`useClientSettings`) | `ui/sidebar.tsx`, settings | zustand + `localStorage` |
| `~/composerDraftStore`, `~/hooks/useThreadRouteTarget` | `ui/toast.tsx` | drop thread-scoped toast features |
| `@legendapp/list` | palette results, timeline, model picker | keep (pin 3.9.0) or plain lists for short data |
| `@pierre/*`, `@tiptap/*`, `katex`, ghostty terminal, `@dnd-kit/*` | diffs, composer editor, math, terminals, drag-sort | not needed; Hector diff view stays its own |
| `features/settings/appearance/*`, `lib/mobileTheme*` runtime themes | iOS UI kit | one fixed Hector theme (light/dark) |
| `native/StackHeader`, `modules/t3-*` native modules | iOS | `@react-navigation/native-stack` headers; no custom native modules |

## Do not copy (T3 trademark / trade dress)

- Names "T3 Code", "T3 Connect", "T3 Tools", "T3", "T3 Chat" anywhere in UI, metadata, bundle IDs, URL schemes
  (`t3code://`), user agents or theme names (Appearance lists themes named "T3 Code" and "T3 Chat").
- `assets/` (repo root: `dev/`, `nightly/`, `prod/` app icons, `logo.svg`, favicons), `apps/web/public/*`
  (favicons, `manifest.webmanifest`, touch icons), `apps/mobile/assets/` app/notification icons and `widget/`.
- Components: `components/T3Wordmark.tsx`, `T3AppIcon.tsx`, `SidebarStageBackdrop.tsx` (dev/nightly starfield),
  the brand area of `sidebar/SidebarChrome.tsx`, `InstallT3Commands.tsx`, `GitHubStarPrompt.tsx`,
  `onboarding/*` copy; mobile `components/BrandMark.tsx`, `T3Wordmark.tsx`, `CompactBrandTitle.tsx`,
  `brandAssets.ts`, `features/layout/workspace/WorkspaceBrandTitle.tsx`, `brand-header-options.tsx`.
- Brand colour: T3's blue `--primary` (`oklch(0.488 0.217 264)` / `oklch(0.571 0.21 264)`), used for primary
  buttons, focus rings, send button, selected states. Hector uses its amber.
- Sounds in `apps/web/src/assets/*.mp3`; `apps/mobile/assets/fonts/MesloLGS-NF-*` has its own notice (not needed).
- Licence: ship T3's MIT notice in `third-party-licenses/t3code.txt`; About says "includes code from T3 Code (MIT)".
