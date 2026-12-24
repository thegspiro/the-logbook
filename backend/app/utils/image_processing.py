"""Image optimization utilities for uploaded images (#21)."""

from io import BytesIO

from loguru import logger
from PIL import Image, ImageOps

# Maximum dimensions for different image types
IMAGE_SIZE_LIMITS = {
    "avatar": (400, 400),
    "logo": (800, 800),
    "photo": (1920, 1080),
    "thumbnail": (200, 200),
}
MAX_INPUT_PIXELS = 25_000_000


def optimize_image(
    file_bytes: bytes,
    max_size: tuple[int, int] = (1920, 1080),
    quality: int = 85,
    output_format: str = "WEBP",
) -> bytes:
    """
    Resize and compress an uploaded image.

    - Strips EXIF metadata (privacy)
    - Converts to WebP for smaller file sizes
    - Resizes to fit within max_size while preserving aspect ratio
    - Rejects the upload if processing fails
    """
    probe = Image.open(BytesIO(file_bytes))
    if probe.width * probe.height > MAX_INPUT_PIXELS:
        raise Image.DecompressionBombError(
            f"Image contains {probe.width * probe.height} pixels; "
            f"limit is {MAX_INPUT_PIXELS}"
        )
    probe.verify()
    # verify() leaves the file object unusable, so decode from a fresh open.
    opened = Image.open(BytesIO(file_bytes))
    opened.load()
    # A phone stores a portrait photo's pixels sideways and records the turn in
    # EXIF Orientation. The output carries no EXIF, so the turn is applied to
    # the pixels first; without it every such photo was stored on its side.
    # Rotation keeps the pixel count, so the cap above still holds.
    img: Image.Image = ImageOps.exif_transpose(opened)

    # The stored picture has no alpha channel. Clear areas are laid over white
    # first: dropping the channel shows the colour under them, usually black.
    if img.has_transparency_data:
        layered = img.convert("RGBA")
        img = Image.new("RGB", layered.size, "white")
        img.paste(layered, mask=layered.getchannel("A"))
    elif img.mode != "RGB":
        img = img.convert("RGB")

    # Resize if larger than max dimensions (preserve aspect ratio)
    img.thumbnail(max_size, Image.Resampling.LANCZOS)

    # Save optimized
    output = BytesIO()
    img.save(output, format=output_format, quality=quality, optimize=True)
    optimized = output.getvalue()

    saved_pct = (1 - len(optimized) / len(file_bytes)) * 100 if file_bytes else 0
    logger.debug(
        f"Image optimized: {len(file_bytes)} -> {len(optimized)} bytes ({saved_pct:.0f}% reduction)"
    )

    return optimized


def optimize_image_within(
    file_bytes: bytes, max_size: tuple[int, int], max_bytes: int
) -> bytes:
    """:func:`optimize_image` as WebP, no larger than *max_bytes*.

    For an image kept in a column of fixed size. Quality falls first, then the
    dimensions halve, so an ordinary photo is stored exactly as before and
    only a very detailed one loses anything. ValueError if nothing fits.
    """
    width, height = max_size
    while min(width, height) >= 50:
        for quality in (85, 70, 55, 40):
            optimized = optimize_image(
                file_bytes, max_size=(width, height), quality=quality
            )
            if len(optimized) <= max_bytes:
                return optimized
        width, height = width // 2, height // 2
    raise ValueError("This photo could not be made small enough to store")
