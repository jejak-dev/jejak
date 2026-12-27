import { useEffect, useRef, useState } from "preact/hooks";
import type { ApiClient } from "../lib/api";
import {
  fileUriToPath,
  filesFromTransfer,
  hasFiles,
  pastedName,
  rejectReason,
  splitTransfer,
  type Attachment,
} from "../lib/attachments";

/** Folder yang diseret; `path` terisi bila jalur absolut dapat diketahui. */
export interface DroppedFolder {
  name: string;
  path?: string;
}

function readBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error(`Gagal membaca ${file.name}.`));
    reader.onload = () => {
      const result = String(reader.result ?? "");
      resolve(result.slice(result.indexOf(",") + 1));
    };
    reader.readAsDataURL(file);
  });
}

/** Lampiran terunggah yang belum dikirim, per kunci, selama halaman terbuka. */
const kept = new Map<string, Attachment[]>();
const keptListeners = new Set<(key: string) => void>();

function setKept(key: string, items: Attachment[]): void {
  if (items.length === 0) kept.delete(key);
  else kept.set(key, items);
  for (const listener of keptListeners) listener(key);
}

/** Buang lampiran tersimpan (mis. sesinya dihapus). */
export function dropAttachments(key: string): void {
  setKept(key, []);
}

/** Lampiran pesan: tambah (paste, drop, pilih berkas), hapus, dan status seret. */
export function useAttachments(
  api: ApiClient,
  onFolders?: (folders: DroppedFolder[]) => void,
  /** Bila diisi (id sesi), lampiran bertahan saat komponen dilepas lalu dipasang lagi. */
  keepKey?: string,
) {
  const initial = (): Attachment[] => (keepKey === undefined ? [] : (kept.get(keepKey) ?? []));
  const [items, setItems] = useState<Attachment[]>(initial);
  const [pending, setPending] = useState(0);
  const [error, setError] = useState<string | undefined>(undefined);
  const [dragging, setDragging] = useState(false);
  const itemsRef = useRef(items);
  itemsRef.current = items;
  const uploadingRef = useRef(0);
  const depthRef = useRef(0);

  const update = (change: (current: Attachment[]) => Attachment[]): void => {
    itemsRef.current = change(keepKey === undefined ? itemsRef.current : initial());
    if (keepKey === undefined) setItems(itemsRef.current);
    else setKept(keepKey, itemsRef.current);
  };

  useEffect(() => {
    if (keepKey === undefined) return;
    const sync = (key: string): void => {
      if (key === keepKey) setItems(initial());
    };
    keptListeners.add(sync);
    sync(keepKey);
    return () => {
      keptListeners.delete(sync);
    };
  }, [keepKey]);

  const add = async (files: File[]): Promise<void> => {
    if (files.length === 0) return;
    setError(undefined);
    for (const file of files) {
      const name = pastedName(file, new Date());
      const reason = rejectReason({ name, size: file.size }, itemsRef.current.length + uploadingRef.current);
      if (reason !== undefined) {
        setError(reason);
        continue;
      }
      uploadingRef.current += 1;
      setPending((value) => value + 1);
      try {
        const saved = await api.uploadAttachment({ name, data: await readBase64(file) });
        update((current) => [...current, saved]);
      } catch (caught) {
        setError(caught instanceof Error ? caught.message : `Gagal mengunggah ${name}.`);
      } finally {
        uploadingRef.current -= 1;
        setPending((value) => value - 1);
      }
    }
  };

  const remove = (id: string): void => {
    update((current) => current.filter((item) => item.id !== id));
    setError(undefined);
  };

  const clear = (): void => {
    update(() => []);
    setError(undefined);
  };

  /** Buang hanya lampiran yang sudah terkirim; yang baru ditambah tetap ada. */
  const discard = (sent: readonly Attachment[]): void => {
    const ids = new Set(sent.map((item) => item.id));
    update((current) => current.filter((item) => !ids.has(item.id)));
    setError(undefined);
  };

  /** Pasang di `<textarea onPaste>`: mengambil berkas (mis. gambar) dari clipboard. */
  const onPaste = (event: ClipboardEvent): void => {
    const files = filesFromTransfer(event.clipboardData);
    if (files.length === 0) return;
    event.preventDefault();
    void add(files);
  };

  /** Pasang di elemen yang menerima seretan berkas. */
  const dropProps = {
    onDragEnter: (event: DragEvent): void => {
      if (!hasFiles(event.dataTransfer)) return;
      event.preventDefault();
      depthRef.current += 1;
      setDragging(true);
    },
    onDragOver: (event: DragEvent): void => {
      if (!hasFiles(event.dataTransfer)) return;
      event.preventDefault();
    },
    onDragLeave: (event: DragEvent): void => {
      if (!hasFiles(event.dataTransfer)) return;
      depthRef.current = Math.max(0, depthRef.current - 1);
      if (depthRef.current === 0) setDragging(false);
    },
    onDrop: (event: DragEvent): void => {
      if (!hasFiles(event.dataTransfer)) return;
      event.preventDefault();
      depthRef.current = 0;
      setDragging(false);
      const { files, folders } = splitTransfer(event.dataTransfer);
      void add(files);
      if (folders.length > 0) {
        onFolders?.(
          folders.map((folder) => {
            const path = folder.uri === undefined ? undefined : fileUriToPath(folder.uri);
            return path === undefined ? { name: folder.name } : { name: folder.name, path };
          }),
        );
      }
    },
  };

  return { items, pending, error, dragging, add, remove, clear, discard, onPaste, dropProps, setError };
}
