import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PictureCropDialog } from "./PictureCropDialog";

const mocks = vi.hoisted(() => ({
  cropImageToFile: vi.fn(),
}));

vi.mock("./crop-image", () => ({
  cropImageToFile: mocks.cropImageToFile,
}));

// The real cropper needs layout measurements jsdom can't provide; report a crop immediately.
vi.mock("react-easy-crop", () => ({
  default: ({
    aspect,
    onCropComplete,
  }: {
    aspect: number;
    onCropComplete: (area: unknown, pixels: unknown) => void;
  }) => (
    <button
      type="button"
      data-testid="cropper"
      data-aspect={aspect}
      onClick={() =>
        onCropComplete(
          { x: 0, y: 0, width: 100, height: 100 },
          { x: 10, y: 20, width: 300, height: 300 },
        )
      }
    />
  ),
}));

describe("PictureCropDialog", () => {
  beforeEach(() => {
    mocks.cropImageToFile.mockReset();
  });

  it("crops with the chosen area and hands the file to onConfirm", async () => {
    const file = new File(["x"], "me.png", { type: "image/png" });
    mocks.cropImageToFile.mockResolvedValue(file);
    const onConfirm = vi.fn();

    render(
      <PictureCropDialog
        request={{ src: "blob:me", fileName: "me.png", mimeType: "image/png" }}
        aspect={1}
        onCancel={vi.fn()}
        onConfirm={onConfirm}
      />,
    );

    const save = screen.getByRole("button", { name: /save picture/i });
    expect(save).toHaveProperty("disabled", true);

    fireEvent.click(screen.getByTestId("cropper"));
    fireEvent.click(save);

    await waitFor(() => expect(onConfirm).toHaveBeenCalledWith(file));
    expect(mocks.cropImageToFile).toHaveBeenCalledWith({
      src: "blob:me",
      area: { x: 10, y: 20, width: 300, height: 300 },
      rotation: 0,
      fileName: "me.png",
      mimeType: "image/png",
    });
  });

  it("saves non-PNG images as JPEG and uses the given aspect ratio", async () => {
    mocks.cropImageToFile.mockResolvedValue(new File(["x"], "photo.jpg"));

    render(
      <PictureCropDialog
        request={{
          src: "blob:photo",
          fileName: "photo.webp",
          mimeType: "image/webp",
        }}
        aspect={0.75}
        onCancel={vi.fn()}
        onConfirm={vi.fn()}
      />,
    );

    expect(screen.getByTestId("cropper").dataset.aspect).toBe("0.75");
    fireEvent.click(screen.getByTestId("cropper"));
    fireEvent.click(screen.getByRole("button", { name: /rotate 90 degrees/i }));
    fireEvent.click(screen.getByRole("button", { name: /save picture/i }));

    await waitFor(() =>
      expect(mocks.cropImageToFile).toHaveBeenCalledWith(
        expect.objectContaining({
          fileName: "photo.jpg",
          mimeType: "image/jpeg",
          rotation: 90,
        }),
      ),
    );
  });

  it("calls onCancel from the cancel button", () => {
    const onCancel = vi.fn();
    render(
      <PictureCropDialog
        request={{ src: "blob:x", fileName: "x.png", mimeType: "image/png" }}
        aspect={1}
        onCancel={onCancel}
        onConfirm={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /^cancel$/i }));
    expect(onCancel).toHaveBeenCalled();
  });
});
