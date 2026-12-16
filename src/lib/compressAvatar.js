const maximumAvatarUploadSize = 1.5 * 1024 * 1024;
const maximumAvatarDimension = 512;
const avatarQualities = [0.82, 0.68, 0.54, 0.4];

function canvasToWebp(canvas, quality) {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) {
        resolve(blob);
      } else {
        reject(new Error("บีบอัดรูปโปรไฟล์ไม่สำเร็จ กรุณาลองเลือกรูปอื่น"));
      }
    }, "image/webp", quality);
  });
}

function fileFromBlob(blob, originalFile) {
  const extension =
    blob.type === "image/webp"
      ? "webp"
      : blob.type === "image/jpeg"
        ? "jpg"
        : "png";
  const baseName = originalFile.name.replace(/\.[^.]+$/, "") || "profile-image";

  return new File([blob], `${baseName}.${extension}`, {
    type: blob.type,
    lastModified: originalFile.lastModified,
  });
}

export async function compressAvatar(file) {
  const bitmap = await createImageBitmap(file);

  try {
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d");
    if (!context) {
      throw new Error("บีบอัดรูปโปรไฟล์ไม่สำเร็จ กรุณาลองเลือกรูปอื่น");
    }

    const cropSize = Math.min(bitmap.width, bitmap.height);
    const cropX = (bitmap.width - cropSize) / 2;
    const cropY = (bitmap.height - cropSize) / 2;
    let outputSize = Math.min(maximumAvatarDimension, cropSize);

    while (true) {
      canvas.width = Math.max(1, Math.round(outputSize));
      canvas.height = canvas.width;
      context.drawImage(
        bitmap,
        cropX,
        cropY,
        cropSize,
        cropSize,
        0,
        0,
        canvas.width,
        canvas.height
      );

      for (const quality of avatarQualities) {
        const blob = await canvasToWebp(canvas, quality);
        if (blob.size <= maximumAvatarUploadSize) {
          return fileFromBlob(blob, file);
        }
      }

      if (canvas.width <= 64) {
        break;
      }
      outputSize *= 0.75;
    }

    throw new Error("ลดขนาดรูปให้ไม่เกิน 1.5 MB ไม่สำเร็จ กรุณาเลือกรูปอื่น");
  } finally {
    bitmap.close();
  }
}
