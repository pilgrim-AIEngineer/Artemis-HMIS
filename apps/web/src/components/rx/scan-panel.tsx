'use client';

import { Button } from '@hmis/ui/components/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@hmis/ui/components/dialog';
import { useMutation } from '@tanstack/react-query';
import { Camera, FileImage, ImageUp, RotateCw, ZoomIn, ZoomOut } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { blobToBase64, compressImage } from '@/lib/compress-image';
import { useErrorText } from '@/lib/use-error-text';
import { useTRPC } from '@/trpc/client';

/**
 * Paper image panel (OPD-02, docs/11 §2.2): the photo of the doctor's handwritten Rx, which stays
 * the original (docs/11 §2.7). "Take photo" uses the webcam / document camera; "Choose picture"
 * takes a file (on a tablet or phone this opens the camera too). Every image is compressed in the
 * browser to ≤ 1600 px, JPEG 0.8 (docs/01 §2) before upload. Zoom and rotate are view-only.
 */
export function ScanPanel({
  encounterId,
  documentId,
  disabled,
  onAttached,
}: {
  encounterId: string;
  documentId: string | null;
  disabled?: boolean;
  onAttached: (documentId: string) => void;
}) {
  const t = useTranslations('rx.scan');
  const errorText = useErrorText();
  const trpc = useTRPC();
  const fileInput = useRef<HTMLInputElement>(null);
  const [zoom, setZoom] = useState(1);
  const [turn, setTurn] = useState(0);
  const [camera, setCamera] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const attach = useMutation(trpc.rx.attachScan.mutationOptions());
  const upload = async (source: Blob | HTMLVideoElement) => {
    setBusy(true);
    setError(null);
    try {
      const jpeg = await compressImage(source);
      const r = await attach.mutateAsync({
        encounterId,
        dataBase64: await blobToBase64(jpeg),
        replacesDocumentId: documentId,
      });
      setZoom(1);
      setTurn(0);
      onAttached(r.documentId);
    } catch (e) {
      setError(
        e instanceof Error && e.message === 'jpeg encoding failed' ? t('failed') : errorText(e),
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <section
      aria-labelledby="rx-paper"
      className="space-y-3 rounded-2xl border bg-card p-4 shadow-card"
    >
      <div className="space-y-3">
        <h2 id="rx-paper" className="eyebrow">
          {t('title')}
        </h2>
        <div className="grid grid-cols-2 gap-2">
          <Button
            type="button"
            variant="outline"
            disabled={disabled || busy}
            onClick={() => setCamera(true)}
          >
            <Camera aria-hidden />
            {t('takePhoto')}
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={disabled || busy}
            onClick={() => fileInput.current?.click()}
          >
            <ImageUp aria-hidden />
            {documentId ? t('replace') : t('choose')}
          </Button>
          <input
            ref={fileInput}
            type="file"
            accept="image/*"
            capture="environment"
            className="sr-only"
            aria-label={t('choose')}
            data-testid="rx-scan-file"
            tabIndex={-1}
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (f) void upload(f);
            }}
          />
        </div>
      </div>

      {busy && (
        <p role="status" className="text-lg">
          {t('uploading')}
        </p>
      )}
      {error && (
        <p
          role="alert"
          className="rounded-xl border border-destructive p-3 font-medium text-destructive"
        >
          {error}
        </p>
      )}

      {documentId ? (
        <div className="space-y-2">
          <div className="flex justify-end gap-1">
            <Button
              type="button"
              size="icon"
              variant="ghost"
              aria-label={t('zoomOut')}
              onClick={() => setZoom((z) => Math.max(0.5, z - 0.25))}
            >
              <ZoomOut aria-hidden />
            </Button>
            <Button
              type="button"
              size="icon"
              variant="ghost"
              aria-label={t('zoomIn')}
              onClick={() => setZoom((z) => Math.min(4, z + 0.25))}
            >
              <ZoomIn aria-hidden />
            </Button>
            <Button
              type="button"
              size="icon"
              variant="ghost"
              aria-label={t('rotate')}
              onClick={() => setTurn((r) => (r + 90) % 360)}
            >
              <RotateCw aria-hidden />
            </Button>
          </div>
          <div
            className="h-[55vh] overflow-auto rounded-xl bg-muted ring-1 ring-border ring-inset"
            data-testid="rx-scan-view"
          >
            {/* eslint-disable-next-line @next/next/no-img-element -- session-checked API image, not optimisable */}
            <img
              src={`/api/documents/rx-scan/${documentId}`}
              alt={t('alt')}
              className="origin-top-left transition-transform"
              style={{
                transform: `scale(${zoom}) rotate(${turn}deg)`,
                maxWidth: zoom === 1 && turn === 0 ? '100%' : 'none',
              }}
            />
          </div>
        </div>
      ) : (
        <button
          type="button"
          disabled={disabled || busy}
          onClick={() => fileInput.current?.click()}
          className="flex w-full pressable flex-col items-center gap-2 rounded-xl border border-dashed border-border-strong bg-muted/50 px-4 py-8 text-center text-[0.9375rem] text-muted-foreground outline-none hover:border-primary/50 hover:bg-accent/50 focus-visible:ring-4 focus-visible:ring-ring/25 disabled:opacity-60"
          data-testid="rx-scan-empty"
        >
          <span className="grid size-11 place-items-center rounded-full bg-card text-primary shadow-xs ring-1 ring-border">
            <FileImage aria-hidden className="size-5" />
          </span>
          {t('none')}
        </button>
      )}

      {camera && (
        <CameraDialog
          onClose={() => setCamera(false)}
          onCapture={(video) => {
            void upload(video).then(() => setCamera(false));
          }}
        />
      )}
    </section>
  );
}

/** Live camera preview; "Capture" grabs the frame. The stream stops when the dialog closes. */
function CameraDialog({
  onClose,
  onCapture,
}: {
  onClose: () => void;
  onCapture: (video: HTMLVideoElement) => void;
}) {
  const t = useTranslations('rx.scan');
  const video = useRef<HTMLVideoElement>(null);
  const [failed, setFailed] = useState(() => !navigator.mediaDevices);

  useEffect(() => {
    let stream: MediaStream | null = null;
    let stopped = false;
    navigator.mediaDevices
      ?.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1920 } }, audio: false })
      .then((s) => {
        if (stopped) {
          s.getTracks().forEach((tr) => tr.stop());
          return;
        }
        stream = s;
        if (video.current) {
          video.current.srcObject = s;
          void video.current.play();
        }
      })
      .catch(() => setFailed(true));
    return () => {
      stopped = true;
      stream?.getTracks().forEach((tr) => tr.stop());
    };
  }, []);

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-3xl" closeLabel={t('cancel')}>
        <DialogTitle>{t('cameraTitle')}</DialogTitle>
        <DialogDescription>{failed ? t('cameraFailed') : t('cameraHint')}</DialogDescription>
        {!failed && <video ref={video} playsInline muted className="w-full rounded-lg bg-black" />}
        <div className="flex flex-wrap justify-end gap-3">
          <Button type="button" variant="outline" onClick={onClose}>
            {t('cancel')}
          </Button>
          <Button
            type="button"
            disabled={failed}
            onClick={() => video.current && onCapture(video.current)}
          >
            <Camera aria-hidden />
            {t('capture')}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
