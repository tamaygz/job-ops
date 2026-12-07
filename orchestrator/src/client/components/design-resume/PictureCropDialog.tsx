import { Loader2, RotateCw } from "lucide-react";
import { useEffect, useId, useState } from "react";
import Cropper, { type Area, type Point } from "react-easy-crop";
import { showErrorToast } from "@/client/lib/error-toast";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { cropImageToFile } from "./crop-image";

export type PictureCropRequest = {
  src: string;
  fileName: string;
  mimeType: string;
};

type PictureCropDialogProps = {
  request: PictureCropRequest | null;
  aspect: number;
  onCancel: () => void;
  onConfirm: (file: File) => void | Promise<void>;
};

export function PictureCropDialog({
  request,
  aspect,
  onCancel,
  onConfirm,
}: PictureCropDialogProps) {
  const [crop, setCrop] = useState<Point>({ x: 0, y: 0 });
  const [zoom, setZoom] = useState(1);
  const [rotation, setRotation] = useState(0);
  const [area, setArea] = useState<Area | null>(null);
  const [saving, setSaving] = useState(false);
  const zoomId = useId();
  const rotationId = useId();

  // Start every image centred and unzoomed.
  useEffect(() => {
    if (!request) return;
    setCrop({ x: 0, y: 0 });
    setZoom(1);
    setRotation(0);
    setArea(null);
  }, [request]);

  const handleConfirm = async () => {
    if (!request || !area) return;
    setSaving(true);
    try {
      // PNG keeps transparency; everything else becomes a compact JPEG.
      const mimeType =
        request.mimeType === "image/png" ? "image/png" : "image/jpeg";
      const baseName = request.fileName.replace(/\.[^.]+$/, "") || "picture";
      const file = await cropImageToFile({
        src: request.src,
        area,
        rotation,
        fileName: `${baseName}.${mimeType === "image/png" ? "png" : "jpg"}`,
        mimeType,
      });
      await onConfirm(file);
    } catch (error) {
      showErrorToast(error, "Failed to crop picture.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog
      open={request !== null}
      onOpenChange={(open) => {
        if (!open && !saving) onCancel();
      }}
    >
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Adjust picture</DialogTitle>
          <DialogDescription>
            Drag to move, scroll or use the slider to zoom.
          </DialogDescription>
        </DialogHeader>

        <div className="relative h-72 w-full overflow-hidden rounded-lg bg-muted">
          {request ? (
            <Cropper
              image={request.src}
              crop={crop}
              zoom={zoom}
              rotation={rotation}
              aspect={aspect}
              minZoom={1}
              maxZoom={4}
              showGrid={false}
              onCropChange={setCrop}
              onZoomChange={setZoom}
              onRotationChange={setRotation}
              onCropComplete={(_, pixels) => setArea(pixels)}
            />
          ) : null}
        </div>

        <div className="grid gap-3">
          <label className="grid gap-1 text-sm" htmlFor={zoomId}>
            <span className="text-muted-foreground">Zoom</span>
            <input
              id={zoomId}
              type="range"
              min={1}
              max={4}
              step={0.01}
              value={zoom}
              onChange={(event) => setZoom(Number(event.currentTarget.value))}
              className="accent-primary"
            />
          </label>
          <div className="flex items-end gap-3">
            <label className="grid flex-1 gap-1 text-sm" htmlFor={rotationId}>
              <span className="text-muted-foreground">Rotation</span>
              <input
                id={rotationId}
                type="range"
                min={-180}
                max={180}
                step={1}
                value={rotation}
                onChange={(event) =>
                  setRotation(Number(event.currentTarget.value))
                }
                className="accent-primary"
              />
            </label>
            <Button
              type="button"
              variant="outline"
              size="sm"
              aria-label="Rotate 90 degrees"
              onClick={() =>
                setRotation((current) => ((current + 90 + 180) % 360) - 180)
              }
            >
              <RotateCw className="h-4 w-4" />
            </Button>
          </div>
        </div>

        <DialogFooter>
          <Button
            type="button"
            variant="ghost"
            onClick={onCancel}
            disabled={saving}
          >
            Cancel
          </Button>
          <Button
            type="button"
            onClick={() => void handleConfirm()}
            disabled={saving || !area}
          >
            {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
            Save picture
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
