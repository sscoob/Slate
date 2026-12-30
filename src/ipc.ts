import { invoke } from '@tauri-apps/api/core';
import type {
  BoardBackupMeta,
  BoardMeta,
  CleanupResult,
  InstalledAppInfo,
  LocalPathInfo,
  SavedAsset,
  SearchHit,
  StorageStats,
} from './types';

export const ipc = {
  getStorageDir: () => invoke<string>('get_storage_dir'),
  listBoards: () => invoke<BoardMeta[]>('list_boards'),
  createBoard: (name: string) => invoke<BoardMeta>('create_board', { name }),
  loadBoard: (boardId: string) => invoke<string>('load_board', { boardId }),
  saveBoard: (boardId: string, jsonContent: string) =>
    invoke<void>('save_board', { boardId, jsonContent }),
  renameBoard: (oldId: string, newName: string) =>
    invoke<BoardMeta>('rename_board', { oldId, newName }),
  deleteBoard: (boardId: string) => invoke<void>('delete_board', { boardId }),
  loadSettings: () => invoke<string>('load_settings'),
  saveSettings: (jsonContent: string) =>
    invoke<void>('save_settings', { jsonContent }),
  searchBoards: (query: string) => invoke<SearchHit[]>('search_boards', { query }),
  saveImageAsset: (base64Data: string, ext: string) =>
    invoke<SavedAsset>('save_image_asset', { base64Data, ext }),
  importImageFile: (sourcePath: string) =>
    invoke<SavedAsset>('import_image_file', { sourcePath }),
  resolveAssetPath: (relativePath: string) =>
    invoke<string>('resolve_asset_path', { relativePath }),
  readImageDataUrl: (relativePath: string) =>
    invoke<string>('read_image_data_url', { relativePath }),
  readImageBytes: (relativePath: string) =>
    invoke<ArrayBuffer>('read_image_bytes', { relativePath }),
  inspectLocalPath: (path: string) =>
    invoke<LocalPathInfo>('inspect_local_path', { path }),
  pickLocalFiles: () => invoke<LocalPathInfo[]>('pick_local_files'),
  pickLocalFolder: () => invoke<LocalPathInfo | null>('pick_local_folder'),
  pickImageFiles: () => invoke<SavedAsset[]>('pick_image_files'),
  saveExportFile: (
    defaultName: string,
    extension: 'png' | 'svg' | 'md',
    data: string,
    isBase64: boolean,
  ) =>
    invoke<string | null>('save_export_file', {
      defaultName,
      extension,
      data,
      isBase64,
    }),
  openLocalPath: (path: string) => invoke<void>('open_local_path', { path }),
  revealInExplorer: (path: string) => invoke<void>('reveal_in_explorer', { path }),
  openUrl: (url: string) => invoke<void>('open_url', { url }),
  listInstalledApps: () => invoke<InstalledAppInfo[]>('list_installed_apps'),
  pickAppFile: () => invoke<LocalPathInfo | null>('pick_app_file'),
  extractAppIcon: (path: string) => invoke<SavedAsset | null>('extract_app_icon', { path }),
  launchApp: (path: string) => invoke<void>('launch_app', { path }),
  restoreTrashedBoard: (boardId: string) => invoke<BoardMeta>('restore_trashed_board', { boardId }),
  listBoardBackups: (boardId: string) => invoke<BoardBackupMeta[]>('list_board_backups', { boardId }),
  restoreBoardBackup: (boardId: string, fileName: string) =>
    invoke<string>('restore_board_backup', { boardId, fileName }),
  listTrashedBoards: () => invoke<BoardMeta[]>('list_trashed_boards'),
  emptyTrash: () => invoke<CleanupResult>('empty_trash'),
  duplicateBoard: (boardId: string) => invoke<BoardMeta>('duplicate_board', { boardId }),
  readClipboardFilePaths: () => invoke<string[]>('read_clipboard_file_paths'),
  checkPathsExist: (paths: string[]) => invoke<string[]>('check_paths_exist', { paths }),
  getStorageStats: () => invoke<StorageStats>('get_storage_stats'),
  cleanUnusedAssets: (livePaths: string[]) => invoke<CleanupResult>('clean_unused_assets', { livePaths }),
  revealMainWindow: () => invoke<void>('reveal_main_window'),
};
