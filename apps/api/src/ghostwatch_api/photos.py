"""Report photos: checked, turned upright, shrunk, and saved again without any metadata.

Phones write where and when a photo was taken (EXIF GPS) into the file; that could identify the
reporter, so every photo is re-encoded from its pixels alone before it is stored (spec: report
intake, photos). Each is also shrunk to LONG_SIDE pixels at most and saved as a JPEG, about
0.3-0.5 MB, so storage holds thousands of them; the form shrinks them the same way before sending.
"""

import io
from dataclasses import dataclass

from PIL import Image, ImageOps, UnidentifiedImageError

MAX_BYTES = 8 * 1024 * 1024  # one photo as sent
# All of one report's photos as sent: no count limit, only this, so one upload can't exhaust the
# server's memory or the storage.
MAX_TOTAL_BYTES = 50 * 1024 * 1024
LONG_SIDE = 1600  # pixels: cracks and damage still clear to a reviewer
QUALITY = 82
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
            upright.thumbnail((LONG_SIDE, LONG_SIDE))  # only ever smaller, keeping its proportions
            # A fresh image gets the pixels only: no EXIF, no GPS, no comments. A PNG's transparent
            # parts become white, as a JPEG has no transparency.
            painted = upright.convert("RGBA")
            pixels = Image.new("RGB", painted.size, "white")
            pixels.paste(painted, mask=painted.getchannel("A"))
    except (UnidentifiedImageError, OSError) as error:
        raise PhotoError("A photo couldn't be read as an image.") from error
    out = io.BytesIO()
    pixels.save(out, "JPEG", quality=QUALITY)
    return CleanPhoto(out.getvalue(), "image/jpeg", "jpg")
