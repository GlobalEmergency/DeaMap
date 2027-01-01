"use client";

import { useState, useRef, useCallback } from "react";

/** Image types accepted for AED photos */
type AedImageType = "FRONT" | "LOCATION" | "ACCESS" | "CONTEXT";

interface DeaImage {
  file: File;
  preview: string;
  url?: string;
  type: AedImageType;
  uploading: boolean;
  error?: string;
}

/** Serialised image ready for the API payload */
interface UploadedImagePayload {
  original_url: string;
  type: AedImageType;
  order: number;
}

const MAX_IMAGES = 5;
const MAX_DIMENSION = 2048;
const JPEG_QUALITY = 0.82;

/**
 * Re-encode an image as JPEG using the Canvas API, at most MAX_DIMENSION on the
 * longest side.
 *
 * The original file is never uploaded: re-encoding is what drops its metadata
 * (EXIF, including the GPS position). If it cannot be done, the photo is
 * rejected. It also keeps typical mobile photos well under the size limits.
 */
function compressImage(file: File): Promise<File> {
  return new Promise((resolve, reject) => {
    const fail = () => reject(new Error("No se pudo preparar la imagen"));
    if (!file.type.startsWith("image/")) {
      fail();
      return;
    }

    const img = new Image();
    const url = URL.createObjectURL(file);

    img.onload = () => {
      URL.revokeObjectURL(url);

      const ratio = Math.min(1, MAX_DIMENSION / img.width, MAX_DIMENSION / img.height);
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(img.width * ratio);
      canvas.height = Math.round(img.height * ratio);
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        fail();
        return;
      }
      // JPEG has no transparency: without this it would turn black
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

      canvas.toBlob(
        (blob) => {
          if (!blob || blob.type !== "image/jpeg") {
            fail();
            return;
          }
          const name = file.name.replace(/\.[^.]+$/, "") + ".jpg";
          resolve(new File([blob], name, { type: "image/jpeg" }));
        },
        "image/jpeg",
        JPEG_QUALITY
      );
    };

    img.onerror = () => {
      URL.revokeObjectURL(url);
      fail();
    };

    img.src = url;
  });
}

class SessionExpiredError extends Error {}

/**
 * Upload a single file to S3 using a presigned URL.
 *
 * 1. GET presigned URL from our backend (small JSON, auth-gated).
 * 2. PUT the file directly to S3 (no body-size limit from Vercel).
 * 3. Return the public URL.
 *
 * Both endpoints need a session.
 * Falls back to the legacy /api/upload endpoint if presigning or the direct
 * upload fails.
 */
async function uploadFileToS3(file: File): Promise<string> {
  // 1. Request presigned URL
  const presignRes = await fetch("/api/upload/presign", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      contentType: file.type,
      size: file.size,
    }),
  });

  if (presignRes.status === 401) throw new SessionExpiredError();

  if (!presignRes.ok) {
    // Fallback: legacy server-side upload (may 413 for large files)
    return uploadFileLegacy(file);
  }

  const { uploadUrl, publicUrl } = await presignRes.json();

  // 2. PUT directly to S3
  // The browser rejects it when the storage does not admit uploads from this site
  const stored = await fetch(uploadUrl, {
    method: "PUT",
    headers: { "Content-Type": file.type },
    body: file,
  }).then(
    (res) => res.ok,
    () => false
  );

  return stored ? publicUrl : uploadFileLegacy(file);
}

/** Legacy upload through the server (for backward compatibility) */
async function uploadFileLegacy(file: File): Promise<string> {
  const body = new FormData();
  body.append("file", file);
  body.append("prefix", "dea-community");

  const res = await fetch("/api/upload", { method: "POST", body });
  if (res.status === 401) throw new SessionExpiredError();
  if (!res.ok) throw new Error("Error al subir imagen");

  const data = await res.json();
  if (!data.url) throw new Error("Error al subir imagen");
  return data.url;
}

/**
 * Hook that manages multi-image selection, preview, and batch upload to S3.
 *
 * SRP: Only responsible for image lifecycle (select → compress → preview → upload → remove).
 * Does NOT know about forms or AED creation.
 *
 * Upload strategy:
 * 1. Images are re-encoded client-side (max 2048px, JPEG 82%, no metadata)
 * 2. Uploaded directly to S3 via presigned URLs (bypasses Vercel 4.5 MB limit)
 * 3. Falls back to /api/upload if presigning is unavailable
 */
export function useDeaImages() {
  const [images, setImages] = useState<DeaImage[]>([]);
  const [preparing, setPreparing] = useState(0);
  const [rejected, setRejected] = useState(0);
  const fileInputRef = useRef<HTMLInputElement>(null);

  /** Open the native file picker */
  const openFilePicker = useCallback(() => {
    fileInputRef.current?.click();
  }, []);

  /** Handle files selected from the file input */
  const handleFileSelect = useCallback(async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files) return;

    // Until the photos are ready the form must not be sent, or it would go without them
    setPreparing((n) => n + 1);
    const results = await Promise.allSettled((Array.from(files) as File[]).map(compressImage));
    const compressed = results.flatMap((r) => (r.status === "fulfilled" ? [r.value] : []));
    setRejected(results.length - compressed.length);

    const newImages: DeaImage[] = compressed.map((file) => ({
      file,
      preview: URL.createObjectURL(file),
      type: "CONTEXT" as AedImageType,
      uploading: false,
    }));

    setImages((prev) => {
      const combined = [...prev, ...newImages];
      // First image is always FRONT
      if (combined.length > 0 && combined[0].type !== "FRONT") {
        combined[0] = { ...combined[0], type: "FRONT" };
      }
      return combined.slice(0, MAX_IMAGES);
    });
    setPreparing((n) => n - 1);

    // Reset input so the same file can be re-selected
    if (fileInputRef.current) fileInputRef.current.value = "";
  }, []);

  /** Remove an image by index and revoke its blob URL */
  const removeImage = useCallback((index: number) => {
    setImages((prev) => {
      const updated = [...prev];
      URL.revokeObjectURL(updated[index].preview);
      updated.splice(index, 1);
      // Promote the new first image to FRONT if needed
      if (updated.length > 0 && updated[0].type !== "FRONT") {
        updated[0] = { ...updated[0], type: "FRONT" };
      }
      return updated;
    });
  }, []);

  /**
   * Upload all pending images to S3 via presigned URLs.
   * Returns the list of successfully uploaded images and a count of failures.
   * Already-uploaded images (with url) are included without re-uploading.
   */
  const uploadAll = useCallback(async (): Promise<{
    uploaded: UploadedImagePayload[];
    failedCount: number;
    sessionExpired: boolean;
  }> => {
    const results: UploadedImagePayload[] = [];
    let failedCount = 0;

    for (let i = 0; i < images.length; i++) {
      const img = images[i];

      // Skip already-uploaded
      if (img.url) {
        results.push({
          original_url: img.url,
          type: img.type,
          order: results.length + 1,
        });
        continue;
      }

      // Mark uploading
      setImages((prev) =>
        prev.map((item, idx) => (idx === i ? { ...item, uploading: true } : item))
      );

      try {
        const url = await uploadFileToS3(img.file);
        results.push({
          original_url: url,
          type: img.type,
          order: results.length + 1,
        });

        setImages((prev) =>
          prev.map((item, idx) => (idx === i ? { ...item, uploading: false, url } : item))
        );
      } catch (error) {
        if (error instanceof SessionExpiredError) {
          setImages((prev) => prev.map((item) => ({ ...item, uploading: false })));
          return { uploaded: results, failedCount, sessionExpired: true };
        }
        failedCount++;
        setImages((prev) =>
          prev.map((item, idx) =>
            idx === i ? { ...item, uploading: false, error: "Error al subir" } : item
          )
        );
      }
    }

    return { uploaded: results, failedCount, sessionExpired: false };
  }, [images]);

  return {
    images,
    preparing: preparing > 0,
    rejected,
    fileInputRef,
    canAddMore: images.length < MAX_IMAGES,
    openFilePicker,
    handleFileSelect,
    removeImage,
    uploadAll,
  };
}

export type { DeaImage, UploadedImagePayload };
