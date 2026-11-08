"""Report photos: checked, turned upright, and saved again without any metadata.

Phones write where and when a photo was taken (EXIF GPS) into the file; that could identify the
reporter, so every photo is re-encoded from its pixels alone before it is stored (spec: report
intake, photos).
"""

import io
from dataclasses import dataclass

from PIL import Image, ImageOps, UnidentifiedImageError

MAX_PHOTOS = 3
MAX_BYTES = 8 * 1024 * 1024
FORMATS = {"JPEG": "image/jpeg", "PNG": "image/png"}


class PhotoError(ValueError):
    """A photo that can't be accepted; the message is shown to the reporter."""


@dataclass(frozen=True)
class CleanPhoto:
    data: bytes
    content_type: str
    extension: str


def clean(data: bytes) -> CleanPhoto:
    if len(data) > MAX_BYTES:
        raise PhotoError("Each photo must be 8 MB or smaller.")
    try:
        with Image.open(io.BytesIO(data)) as image:
            kind = image.format
            if kind not in FORMATS:
                raise PhotoError("Photos must be JPEG or PNG.")
            upright = ImageOps.exif_transpose(image)  # keep the orientation the phone recorded
            pixels = Image.new(upright.mode, upright.size)
            pixels.putdata(list(upright.getdata()))  # pixels only: no EXIF, no GPS, no comments
    except (UnidentifiedImageError, OSError) as error:
        raise PhotoError("A photo couldn't be read as an image.") from error
    out = io.BytesIO()
    if kind == "JPEG":
        pixels.convert("RGB").save(out, "JPEG", quality=90)
        return CleanPhoto(out.getvalue(), "image/jpeg", "jpg")
    pixels.save(out, "PNG")
    return CleanPhoto(out.getvalue(), "image/png", "png")
