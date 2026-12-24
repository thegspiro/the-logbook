"""Security regression tests for the shared image optimizer."""

from io import BytesIO

import pytest
from PIL import Image, UnidentifiedImageError

from app.utils.image_processing import MAX_INPUT_PIXELS, optimize_image


def test_optimizer_reencodes_and_bounds_dimensions():
    source = BytesIO()
    Image.new("RGB", (100, 50), color="red").save(source, format="PNG")

    result = optimize_image(source.getvalue(), max_size=(20, 20))

    output = Image.open(BytesIO(result))
    assert output.format == "WEBP"
    assert output.size == (20, 10)


def test_optimizer_rejects_invalid_image_instead_of_returning_original():
    malicious = b"\x89PNG\r\n\x1a\nnot-an-image"

    with pytest.raises(UnidentifiedImageError):
        optimize_image(malicious)


def test_optimizer_rejects_images_over_pixel_budget(monkeypatch):
    source = BytesIO()
    Image.new("RGB", (10, 10)).save(source, format="PNG")
    monkeypatch.setattr("app.utils.image_processing.MAX_INPUT_PIXELS", 99)

    with pytest.raises(Image.DecompressionBombError):
        optimize_image(source.getvalue())

    assert MAX_INPUT_PIXELS > 99


def test_a_phone_portrait_is_stored_upright():
    """A portrait phone photo is stored with its pixels sideways and EXIF
    Orientation 6 ("rotate 90"). The output drops EXIF, so the turn must be
    applied to the pixels or the stored photo lies on its side (app review
    B24, CI2-4)."""
    sideways = Image.new("RGB", (400, 200), "white")
    exif = Image.Exif()
    exif[0x0112] = 6
    source = BytesIO()
    sideways.save(source, format="JPEG", exif=exif.tobytes())

    stored = Image.open(BytesIO(optimize_image(source.getvalue())))

    assert stored.size == (200, 400)
    assert stored.getexif().get(0x0112) is None


@pytest.mark.parametrize("mode", ["RGBA", "LA", "P"])
def test_clear_areas_become_white_not_black(mode):
    """Dropping the alpha channel reveals whatever colour lies under it, which
    in most exports is black: a gear photo cut out of its background was
    stored on a black square."""
    picture = Image.new("RGBA", (20, 20), (0, 0, 0, 0))
    picture.paste((200, 0, 0, 255), (0, 0, 10, 20))
    source = BytesIO()
    if mode == "P":
        indexed = Image.new("P", (20, 20), 0)
        indexed.putpalette([0, 0, 0, 200, 0, 0])
        indexed.paste(1, (0, 0, 10, 20))
        indexed.save(source, format="PNG", transparency=0)
    else:
        picture.convert(mode).save(source, format="PNG")

    stored = Image.open(BytesIO(optimize_image(source.getvalue(), quality=100)))

    assert min(stored.convert("RGB").getpixel((16, 10))) > 240
    assert stored.convert("RGB").getpixel((3, 10))[1] < 120
